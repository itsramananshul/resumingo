import { assertTemplateHeader } from '../resume/template'
import { diffWordsWithSpace } from 'diff'
import { isDeepStrictEqual } from 'node:util'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { PageFitRound, Rewrite, RunMatch, RunState, StrategyPlan, RunStepId } from '../../shared/run'
import type { JobDescription, ResumeBody, ResumeStrictness, Settings } from '../../shared/types'
import { compareReports, evaluateAts, resumeSections, scoreResume } from '../ats'
import { scoreJobMatch } from '../ats/match'
import { lintWorkspace, type LintViolation } from '../lint'
import { materialQuotes, readTailoringMaterial } from '../lint/material'
import { bodyBullets } from '../resume/body-paths'
import { renderBody } from '../resume/render'
import { ModelCallError, type ModelRunOptions, type ModelService, type PromptId, type Role } from '../models'
import { extractPdf } from '../pdf'
import { checkLayout } from '../pdf/layout'
import { buildPromptContext } from '../prompts'
import type { Workspace } from '../workspace'
import { writeAtomic, writeJsonAtomic } from '../workspace/storage'
import { bulletAt, diffBodies, loadBaseline, withPins } from './body'
import { compileBody, fitKnobs, json, now, serious, transcript } from './support'
import { invalidateRunOutputs } from './outputs'
import { applyRequirementAnswers, prefillGraduationOverride, prepareRequirements } from './graduation'

export interface Execution {
  id: string
  cwd: string
  signal: AbortSignal
  finishDebateSignal: AbortSignal
  resumeGeneration(): number
  workspace: Workspace
  models: ModelService
  read(): Promise<RunState>
  update(change: (state: RunState) => void | Promise<void>): Promise<RunState>
  setBody(state: RunState, body: ResumeBody, lint: LintViolation[]): Promise<void>
  wait(): Promise<void>
  progress(step: RunStepId, message: string, completed?: number, total?: number): void
  onLog: NonNullable<ModelRunOptions['onLog']>
}

type Compiled = Awaited<ReturnType<typeof compileBody>>
type DebateScore = { body: ResumeBody; tex: string; gaps: string; match: RunMatch; compiled: Compiled }
type DebateResult = { cached?: DebateScore }
type ModelState = { state: RunState; options: ModelRunOptions & { appendix?: string } }

function rejectedRewrite(body: ResumeBody): Rewrite {
  return { body, verdict: 'changes', note: 'Model output was rejected after retry. Kept the previous resume body.' }
}

async function rewriteModel<T extends Rewrite>(run: Execution, role: Role, prompt: PromptId,
  vars: Record<string, string>, options: ModelState['options'], fallback: T, current = fallback.body) {
  const countBullets = (body: ResumeBody) => bodyBullets(body).filter(({ text }) => text.trim()).length
  const minimum = Math.max(countBullets(current), countBullets(fallback.body)) / 2
  const validateOutput = (output: unknown): string | undefined => {
    const { body } = output as Rewrite
    const education = body.education
    const restore = 'Return the full resume body. '
    if ((current.experience.length || fallback.body.experience.length) && !body.experience.length) {
      return restore + 'Keep experience entries.'
    }
    if (!education.school.trim() && !education.degree_line.trim() && !education.bullets.some(({ text }) => text.trim())) {
      return restore + 'Keep the education entry.'
    }
    if (countBullets(body) < minimum) return restore + 'Keep at least half of the previous bullets.'
  }
  try {
    const { json, adapter } = await run.models.runRole<T>(role, prompt, vars, { ...options, validateOutput })
    return { json, adapter, rejected: false }
  } catch (error) {
    run.signal.throwIfAborted()
    if (!(error instanceof ModelCallError) || error.kind !== 'invalid_output') throw error
    return { json: fallback, adapter: run.models.adapterFor(role).name, rejected: true }
  }
}

async function modelState(run: Execution, label: string, appendix?: string, includeGraduation = true): Promise<ModelState> {
  await run.wait()
  const logDir = join(run.cwd, 'logs')
  const files = new Set(await readdir(logDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  }))
  let available = label
  for (let attempt = 2; files.has(available + '.prompt.md'); attempt += 1) available = label + '_' + attempt
  const options: ModelState['options'] = {
    cwd: run.cwd, signal: run.signal, onLog: run.onLog, logDir, label: available
  }
  const take = (state: RunState): void => {
    const lines = appendix ? [appendix] : []
    const pinned = (label === 'strategy_research' ? [] : state.pinned).flatMap((path) => {
      const bullet = state.body && bulletAt(state.body, path)
      return bullet ? [path + ' = ' + json(bullet)] : []
    })
    if (pinned.length) lines.push('Keep these pinned bullets at their exact paths and preserve their text and facts.\n' + pinned.join('\n'))
    if (includeGraduation && state.graduationOverride) {
      lines.push('The user approved a graduation date override for this run. Copy ' + json(state.graduationOverride.value) +
        ' exactly into education.date. This override takes precedence over the identity graduation date.')
    }
    if (state.pendingDirective && label === 'strategy') lines.push('User directive\n' + state.pendingDirective)
    if (state.pendingDirective && !['baseline_ats', 'final_ats', 'extract_job', 'strategy_research', 'strategy'].includes(label)) {
      lines.push('User directive (outranks both models)\n' + state.pendingDirective)
      const round = state.rounds.at(-1)
      if (round && !round.endedAt) round.directive = [round.directive, state.pendingDirective].filter(Boolean).join('\n')
      state.pendingDirective = undefined
    }
    if (lines.length) options.appendix = lines.join('\n\n')
  }
  let state = await run.read()
  if (state.pendingDirective) state = await run.update(take)
  else take(state)
  return { state, options }
}

async function model<T>(run: Execution, role: Role, prompt: PromptId, label: string,
  getVars: (state: RunState) => Record<string, string> | Promise<Record<string, string>>, appendix?: string): Promise<T> {
  const { state, options } = await modelState(run, label, appendix, role !== 'job_extractor')
  const vars = await getVars(state)
  run.onLog('Calling ' + role.replaceAll('_', ' ') + '.', 'status')
  return (await run.models.runRole<T>(role, prompt, vars, options)).json
}

async function step(run: Execution, id: RunStepId, message: string): Promise<void> {
  await run.wait()
  await run.update((state) => { state.steps[id] = { status: 'running', message, startedAt: now() } })
  run.progress(id, message)
}

function done(state: RunState, id: RunStepId, message?: string): void {
  state.steps[id] = { ...state.steps[id], status: 'done', endedAt: now(), ...(message ? { message } : {}) }
}

async function write<T>(run: Execution, state: RunState, file: string, data: T): Promise<void> {
  if (typeof data === 'string' || data instanceof Uint8Array) await writeAtomic(join(run.cwd, file), data)
  else await writeJsonAtomic(join(run.cwd, file), data)
  if (!state.files.includes(file)) state.files.push(file)
}

async function preferences(run: Execution, state: RunState): Promise<Settings> {
  const settings = await run.workspace.read('settings.json')
  return { ...settings, resume: {
    ...settings.resume, strictness: state.options.strictness ?? settings.resume.strictness ?? 'own_facts',
    job_title_rule: state.options.jobTitleRule, projects_to_show: state.options.projectsToShow
  } }
}

const strictnessRule: Record<ResumeStrictness, string> = {
  own_facts: 'Use anything from my material. Reword, combine, and reorder freely. Use only employers, job titles, degrees, schools, and numbers backed by my material.',
  loose: 'Use my material and reasonable inferences, including implied skills, rounded figures, and totals. Use only employers, job titles, degrees, and schools backed by my material.',
  none: 'I will check the facts myself. Focus on making the resume persuasive.',
  strict: 'Use only approved facts and verified or comfortable skills. Cite approved fact IDs for every bullet and follow the profile identity and any per-run answers.'
}

async function promptVars(run: Execution, state: RunState, body = state.body ?? state.baselineBody) {
  const [vars, settings, evidence, rules, profile] = await Promise.all([
    buildPromptContext(run.workspace), preferences(run, state), readTailoringMaterial(run.workspace),
    run.workspace.read('rules/my_rules.json'), run.workspace.read('profile/profile.json')
  ])
  const strictness = settings.resume.strictness ?? 'own_facts'
  const material = [vars.IDENTITY_JSON, vars.SKILLS_INVENTORY, vars.PROFILE_FACTS]
  const myRules = { ...rules }
  if (strictness !== 'strict') {
    delete myRules.max_keyword_repeats
    delete myRules.max_bullets_per_opening_verb
  }
  if (strictness !== 'strict') {
    material.push(...profile.facts.flatMap(({ id, text, sources, status }) => [
      ...(status === 'active' ? [] : [id + ': ' + text]), ...materialQuotes(sources)
    ]), ...evidence.texts)
  }
  const answers = (state.requirements ?? []).flatMap(({ kind, answer }) => answer
    ? [kind + ': ' + (answer.value || '(keep blank)')] : [])
  return { STRICTNESS_RULE: strictnessRule[strictness] + ' This setting takes precedence over evidence instructions in My Rules.',
    MY_RULES: vars.MY_RULES + '\n' + json(myRules),
    JOB_JSON: json(state.job), DRAFT_BODY_JSON: json(body ?? null),
    TAILORING_MATERIAL: material.join('\n\n') + (body !== state.baselineBody ? '\n\nBase resume\n' + json(state.baselineBody) : ''),
    RUN_PREFERENCES: [
      'Projects to show: ' + settings.resume.projects_to_show + '.',
      settings.resume.job_title_rule === 'summary_line' ? 'Use the job title in a summary line when it fits.' : '',
      ...answers,
      ...(state.strategy?.conflicts.flatMap(({ question, answer }) => answer ? [question + ' Answer: ' + answer] : []) ?? []),
      state.gapChoices?.length ? 'The user requested these capabilities for this run: ' + state.gapChoices.join(', ') +
        '. Work these terms into skills or relevant bullets naturally. Keep the rest of the evidence rules in force.' : '',
      state.rounds.at(-2)?.directive ? 'User directive for this rewrite: ' + state.rounds.at(-2)!.directive : ''
    ].filter(Boolean).join('\n'),
    ATS_FEEDBACK: state.match ? json(state.match) : '',
    DRAFT_PLAN: state.strategy?.plan ?? '',
    EARLIER_BODY_JSON: json(state.rounds.filter((entry) => entry.rewrite).at(-1)?.draft ?? state.baselineBody ?? null),
    PREVIOUS_NOTE: state.rounds.filter((round) => round.rewrite).at(-1)?.rewrite?.note ?? '',
    LINT_JSON: json(state.lint)
  }
}

async function build(run: Execution, body: ResumeBody, state: RunState, knobs = state.knobs, atsSafe = false) {
  const [settings, template] = await Promise.all([
    preferences(run, state), run.workspace.readText('template/resume_template.tex')
  ])
  assertTemplateHeader(template, (await run.workspace.read('profile/identity.json')).name)
  return compileBody(body, template, settings, knobs, run.cwd, run.signal, atsSafe)
}

async function matchCompiled(run: Execution, state: RunState, body: ResumeBody, compiled: Compiled): Promise<RunMatch> {
  const [settings, identity, skills, profile, checks] = await Promise.all([
    preferences(run, state), run.workspace.read('profile/identity.json'), run.workspace.read('profile/skills.json'),
    run.workspace.read('profile/profile.json'), run.workspace.read('rules/ats_checks.json')
  ])
  const strictness = settings.resume.strictness ?? 'own_facts'
  const usesMaterial = strictness === 'own_facts' || strictness === 'loose'
  const raw = usesMaterial ? await readTailoringMaterial(run.workspace) : undefined
  const material = [
    ...profile.facts.filter(({ status }) => usesMaterial || status === 'active').flatMap(({ text, sources }) =>
      usesMaterial ? [text, ...materialQuotes(sources)] : [text]),
    ...skills.verified.map(({ skill }) => skill), ...skills.comfortable.map(({ skill }) => skill),
    ...(raw?.texts ?? []),
    ...((usesMaterial && state.baselineBody) ? resumeSections(state.baselineBody, '').map(({ text }) => text) : []),
    ...((usesMaterial && !state.baselineBody) ? [compiled.pdf.text] : [])
  ].join('\n')
  const deterministic = scoreResume({ settings, identity, skills, checks, body,
    job: state.job!, pdf: compiled.pdf, layout: compiled.layout, knobs: state.knobs,
    graduationOverride: state.graduationOverride, requirements: state.requirements })
  const weak = deterministic.checks.filter(({ status }) => status === 'needs_work' || status === 'almost')
    .map(({ label, reason }) => label + '. ' + reason)
  const configured = settings.resume.ats_target ?? 85
  const target = Number.isFinite(configured) ? Math.max(0, Math.min(100, configured)) : 85
  return scoreJobMatch({ job: state.job!, identity, body, resumeText: compiled.pdf.text, material, strictness,
    target, allowed: state.gapChoices, weak })
}

async function score(run: Execution, body: ResumeBody, pdf: Compiled['pdf'], layout: Compiled['layout'], label: 'baseline_ats' | 'final_ats') {
  const { state, options } = await modelState(run, label, 'Resume scoring stage: ' + label)
  const [settings, identity, skills, checks, lintResult, context] = await Promise.all([
    preferences(run, state), run.workspace.read('profile/identity.json'), run.workspace.read('profile/skills.json'),
    run.workspace.read('rules/ats_checks.json'), lintWorkspace(body, run.workspace, {
      job: state.job, options: state.options, baselineBody: label === 'baseline_ats' ? body : state.baselineBody,
      graduationOverride: state.graduationOverride, requirements: label === 'final_ats' ? state.requirements : undefined,
      gapChoices: label === 'final_ats' ? state.gapChoices : undefined
    }),
    buildPromptContext(run.workspace)
  ])
  if (!state.job) throw new Error('Extract the job requirements before scoring.')
  const input = { settings, identity, skills, checks, lintResult, body, pdf, layout, job: state.job,
    knobs: label === 'final_ats' ? state.knobs : undefined, graduationOverride: state.graduationOverride,
    requirements: state.requirements }
  const deterministic = scoreResume(input).checks
  run.onLog('Calling ATS evaluator.', 'status')
  return evaluateAts({ ...input, ...options, modelService: run.models, deterministic, resumeText: pdf.text, context: {
    atsRulesText: context.ATS_RULES_TEXT, profileFacts: context.PROFILE_FACTS,
    identityJson: context.IDENTITY_JSON, myRules: context.MY_RULES, skillsInventory: context.SKILLS_INVENTORY
  } })
}

export async function analyze(run: Execution): Promise<void> {
  const current = await run.read()
  if (current.steps.extract.status !== 'done' || !current.job) {
    await step(run, 'extract', 'Extracting job requirements.')
    const job = await model<JobDescription>(run, 'job_extractor', '01_extract_job', 'extract_job', (state) => ({
      JOB_DESCRIPTION: state.jobDescription, APPLY_URL: state.applyUrl ?? ''
    }))
    await run.update(async (state) => {
      state.job = job
      state.company = job.company
      state.title = job.job_title
      await write(run, state, 'job.json', job)
      const [identity, settings] = await Promise.all([
        run.workspace.read('profile/identity.json'), run.workspace.read('settings.json')
      ])
      const profile = identity.education.graduation
      const previous = state.graduationOverride?.value ?? state.baselineBody?.education.date ?? profile
      prefillGraduationOverride(state, profile, settings.resume.graduation_override)
      const date = state.graduationOverride?.value ?? profile
      if (state.body && previous !== date) {
        const body = { ...state.body, education: { ...state.body.education, date } }
        await run.setBody(state, body, await lintWorkspace(body, run.workspace, state))
      }
      done(state, 'extract')
    })
  }
  await step(run, 'baseline_ats', 'Compiling and scoring the base resume.')
  const warnings: string[] = []
  const options = await preferences(run, await run.read())
  const body = await loadBaseline(run.workspace, warnings, options.resume.strictness === 'strict')
  const state = await run.update((state) => { prepareRequirements(state, body) })
  if (state.graduationOverride) body.education.date = state.graduationOverride.value
  for (const warning of warnings) run.onLog(warning, 'status')
  const compiled = await build(run, body, state, {})
  const match = await matchCompiled(run, state, body, compiled)
  const report = await score(run, body, compiled.pdf, compiled.layout, 'baseline_ats')
  report.employer_views.match_rate_percent = match.rate
  await run.wait()
  await run.update(async (state) => {
    state.baselineBody = body
    state.match = match
    state.baselineWarnings = warnings
    state.baselineAts = report
    state.scoreBefore = report.blocked ? 'Blocked' : report.score
    await write(run, state, 'baseline_ats.json', report)
    done(state, 'baseline_ats', warnings.length ? warnings.join(' ') : undefined)
    state.status = 'analyzed'
  })
}

function sameBody(before: ResumeBody, after: ResumeBody): boolean {
  return isDeepStrictEqual({ ...before, notes: '' }, { ...after, notes: '' })
}

function textChange(before: ResumeBody, after: ResumeBody): number {
  const left = renderBody(before)
  const right = renderBody(after)
  if (left === right) return 0
  const changed = diffWordsWithSpace(left, right).reduce((count, part) =>
    count + (part.added || part.removed ? part.value.length : 0), 0)
  return changed / Math.max(left.length + right.length, 1)
}

async function planStrategy(run: Execution): Promise<boolean> {
  const current = await run.read()
  if (current.strategy) return current.strategy.conflicts.every(({ answer }) => !!answer)
  if (current.steps.draft.status === 'done' && current.body) return true
  await step(run, 'draft', 'Planning what to emphasize for this job.')
  const settings = await preferences(run, current)
  let research = ''
  if (settings.models.research_online !== false && await run.models.canResearch?.('drafter')) {
    try {
      const { state, options } = await modelState(run, 'strategy_research', undefined, false)
      const { company, job_title, location, hard_skills } = state.job!
      const result = await run.models.runRole<{ notes: string; sources: string[] }>('drafter', '12_job_research', {
        JOB_JSON: json({ company, job_title, location, hard_skills: hard_skills.map(({ term }) => term) })
      }, { ...options, researchOnline: true, timeoutMs: 90_000 })
      if (result.json.sources.some((source) => /^https?:\/\//i.test(source))) {
        research = result.json.notes + '\n' + result.json.sources.join('\n')
        run.onLog('Online research returned sources during strategy.', 'status')
      }
    } catch (error) {
      run.signal.throwIfAborted()
      run.onLog('Online research was unavailable. Planning with the posting.', 'status')
    }
  }
  const { state, options } = await modelState(run, 'strategy', undefined, false)
  const { json: plan, adapter } = await run.models.runRole<StrategyPlan>('drafter', '11_tailoring_strategy', {
    ...await promptVars(run, state, state.baselineBody), RESEARCH_NOTES: research
  }, options)
  await run.wait()
  await run.update((state) => {
    state.strategy = { ...plan, adapter }
    if (plan.conflicts.length) {
      state.status = 'deadlock'
      state.steps.draft = { status: 'waiting', message: 'Confirm which values to use before drafting.', endedAt: now() }
    }
  })
  return plan.conflicts.length === 0
}

function matchMessage(match: RunMatch): string {
  if (match.rate >= match.target) return 'ATS match reached ' + match.rate + '%.'
  if (match.rate >= match.best) {
    return 'Best achievable with your choices is ' + match.best + '%.' +
      (match.gaps.length ? ' The remaining job keywords are ' + match.gaps.map(({ term }) => term).join(', ') + '.' : '')
  }
  return 'ATS match reached ' + match.rate + '%. The models found no further suitable gains with the current draft.'
}

export async function debate(run: Execution, restart = false): Promise<DebateResult | undefined> {
  const signal = AbortSignal.any([run.signal, run.finishDebateSignal])
  const debateRun: Execution = {
    ...run, signal,
    wait: async () => { signal.throwIfAborted(); await run.wait(); signal.throwIfAborted() },
    update: (change) => run.update((state) => { signal.throwIfAborted(); return change(state) })
  }
  const best: { score?: DebateScore } = {}
  try {
    return await reviewDebate(debateRun, restart, best)
  } catch (error) {
    if (!run.finishDebateSignal.aborted || run.signal.aborted) throw error
    return finishDebate(run, best.score, 'Finished at your request')
  }
}

async function finishDebate(run: Execution, best: DebateScore | undefined, reason: string): Promise<DebateResult> {
  let cached: DebateScore | undefined
  const result = await run.update(async (state) => {
    const current = state.body ?? state.baselineBody!
    const body = best ? withPins(best.body, state) : current
    await run.setBody(state, body, await lintWorkspace(body, run.workspace, state))
    if (best && sameBody(best.body, body) && best.gaps === json(state.gapChoices ?? [])) {
      state.match = { ...best.match, note: matchMessage(best.match) }
      cached = best
    } else delete state.match
    const message = reason + (cached ? '; kept the best version (' + cached.match.rate + '%).' :
      best ? '. Kept the best version with your latest changes.' : '. Kept the current version.')
    const last = state.rounds.at(-1)
    if (last && !last.endedAt) last.endedAt = now()
    if (state.steps.draft.status !== 'done') done(state, 'draft')
    done(state, 'review_rounds', message)
    done(state, 'agreement', message)
  })
  run.onLog(result.steps.agreement.message!, 'status')
  return { cached }
}

async function reviewDebate(run: Execution, restart: boolean, best: { score?: DebateScore }): Promise<DebateResult | undefined> {
  if (!await planStrategy(run)) return
  const settings = await preferences(run, await run.read())
  let scored: DebateScore | undefined
  let publishedMatch: RunMatch | undefined
  let rewriteRounds = 0
  let withoutGain = 0
  let stalled = 0
  let generation = run.resumeGeneration()
  let approval = restart ? undefined : (await run.read()).rounds.at(-1)?.rewrite
  await run.update((state) => { state.steps.agreement = { status: 'pending' } })
  for (;;) {
    await run.wait()
    const open = await run.update((state) => {
      const last = state.rounds.at(-1)
      if (last && !last.endedAt) last.endedAt = now()
      state.rounds.push({ round: (last?.round ?? 0) + 1, lint: [], startedAt: now() })
    })
    const round = open.rounds.at(-1)!.round
    const drafting = open.steps.draft.status !== 'done' || !open.body
    const previous = open.rounds.slice(0, -1).filter((entry) => entry.rewrite).at(-1)?.rewrite
    const role = drafting || previous?.role === 'reviewer' ? 'drafter' : 'reviewer'
    const prompt = drafting ? '03_claude_draft' : role === 'reviewer' ? '04_codex_review' : '05_claude_revise'
    const stepId = drafting ? 'draft' : 'review_rounds'
    await step(run, stepId, (drafting ? 'Drafting the resume.' : 'Rewrite round ' + round + '.'))
    run.progress(stepId, 'Rewrite round ' + round + '.', round)
    const { state: input, options } = await modelState(run, drafting ? 'draft_' + round : 'round' + round + '_' + role)
    const current = input.body ?? input.baselineBody!
    run.onLog('Calling ' + role + '.', 'status')
    const { json: rewrite, adapter, rejected } = await rewriteModel(run, role, prompt, {
      ...await promptVars(run, input, current), ROUND: String(round)
    }, options, rejectedRewrite(current))
    await run.wait()
    const next = await run.update(async (state) => {
      const body = rejected ? state.body ?? current : withPins(rewrite.body, state, input.body)
      const lint = await lintWorkspace(body, run.workspace, state)
      run.signal.throwIfAborted()
      const unchanged = sameBody(current, body)
      const ratio = textChange(current, body)
      await run.setBody(state, body, lint)
      const entry = state.rounds.at(-1)!
      entry.draft = current
      entry.lint = lint
      const preserved = rejected || sameBody(rewrite.body, body)
      entry.rewrite = { ...rewrite, body, adapter, role, unchanged, changeRatio: ratio,
        verdict: preserved ? rewrite.verdict : 'changes',
        note: preserved ? rewrite.note : rewrite.note + ' Pinned text or run answers were reapplied.' }
      entry.endedAt = now()
      if (drafting) done(state, 'draft')
    })
    const turn = next.rounds.at(-1)!.rewrite!
    const name = modelName(adapter)
    run.onLog(name + (rejected ? ': ' + turn.note :
      turn.verdict === 'approve' && turn.unchanged ? ' approved.' : ' rewrote: ' + turn.note), 'status')
    const tex = renderBody(turn.body)
    const gapKey = json(next.gapChoices ?? [])
    if (!scored || scored.tex !== tex || scored.gaps !== gapKey) {
      const compiled = await build(run, turn.body, next, {})
      scored = { body: turn.body, tex, gaps: gapKey, compiled, match: await matchCompiled(run, next, turn.body, compiled) }
    } else scored = { ...scored, body: turn.body }
    const match = scored.match
    await run.wait()
    const latest = await run.read()
    if (!latest.body || !sameBody(latest.body, turn.body) || json(latest.gapChoices ?? []) !== gapKey) {
      approval = undefined
      stalled = 0
      continue
    }
    const directive = input.rounds.at(-1)?.directive
    if (generation !== run.resumeGeneration() || directive) {
      generation = run.resumeGeneration()
      rewriteRounds = 0
      withoutGain = 0
    }
    if (!drafting) rewriteRounds += 1
    const previousBest = best.score?.gaps === gapKey ? best.score.match.rate : -1
    if (match.rate > previousBest) withoutGain = 0
    else if (!drafting) withoutGain += 1
    if (match.rate >= previousBest) best.score = scored
    if (match !== publishedMatch) {
      await run.update((state) => { state.match = match })
      publishedMatch = match
    }
    stalled = turn.changeRatio < 0.02 ? stalled + 1 : 0
    const agrees = approval?.verdict === 'approve' && turn.verdict === 'approve' && turn.unchanged &&
      approval.role !== turn.role && sameBody(approval.body, turn.body) && !directive
    if (agrees && !serious(next.lint)) {
      const result = await run.update(async (state) => {
        if (json(state.gapChoices ?? []) !== gapKey) return
        done(state, 'review_rounds')
        if (match.best < match.target && match.gaps.length && state.gapChoices === undefined) {
          await publishCompile(run, state, scored!.compiled)
          state.waitingForGaps = true
          state.status = 'deadlock'
          state.steps.agreement = { status: 'waiting', message: 'Choose whether to include job keywords absent from your material.' }
          return
        }
        const note = matchMessage(match)
        state.match = { ...match, note }
        done(state, 'agreement', 'Both models approved the same body and lint passed. ' + note)
      })
      if (result.waitingForGaps) return
      if (result.steps.agreement.status === 'done') return {}
    }
    const limit = settings.debate.max_rounds
    if (!latest.pendingDirective && limit > 0 && rewriteRounds >= limit) {
      return finishDebate(run, best.score, 'Reached the ' + limit + '-round limit')
    }
    approval = turn
    if (settings.debate.pause_on_stall === false || stalled < 3) {
      if (!latest.pendingDirective && withoutGain >= 4) return finishDebate(run, best.score, 'Stopped after 4 rounds without ATS gains')
      continue
    }
    await run.update((state) => {
      const lintIssues = state.lint.filter(({ severity }) => severity !== 'minor').map(({ where, rule, detail, severity }, index) => ({
        id: 'lint-' + (index + 1), location: where, problem: rule + ': ' + detail, severity,
        status: 'open' as const, firstRound: round, lastRound: round
      }))
      state.deadlock = { versions: state.rounds.slice(-2).flatMap(({ rewrite }) => rewrite
        ? [{ label: modelName(rewrite.adapter) + ' (' + rewrite.role + ')', body: rewrite.body, note: rewrite.note }] : []),
        openIssues: lintIssues }
      done(state, 'review_rounds')
      state.steps.agreement = { status: 'waiting', message: 'Three rounds changed almost nothing. Continue, choose a version, or send a directive.' }
      state.status = 'deadlock'
    })
    return
  }
}

function modelName(adapter: RewriteTurnAdapter): string {
  return { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' }[adapter]
}
type RewriteTurnAdapter = Awaited<ReturnType<ModelService['runRole']>>['adapter']

async function publishCompile(run: Execution, state: RunState, compiled: Compiled): Promise<void> {
  await write(run, state, 'resume.tex', compiled.tex)
  await write(run, state, 'resume.pdf', await readFile(compiled.pdfPath))
  await write(run, state, 'extracted_text.txt', compiled.pdf.text)
  state.pages = compiled.pdf.pageCount
  state.layout = compiled.layout
}

function assertBuildInputs(expected: RunState, actual: RunState, step: RunStepId): void {
  if (actual.steps[step].status !== 'running' || json(expected.body) !== json(actual.body) ||
      json(expected.knobs) !== json(actual.knobs)) throw new Error('The resume changed during the rebuild. Run Export again.')
}

type Fit = Pick<PageFitRound, 'changes' | 'knob_changes'> & Rewrite

const fitStrategies = [
  'Fix wraps and tighten the layout with small changes.',
  'Bring content up by using the allowed minimum margins, line spacing and gaps where needed. Combine related bullets.',
  'Make a stronger cut. Remove the weakest detail and shorten the longest bullets while keeping the strongest engineering evidence.',
  'Restructure the resume around the most relevant work. Cut the least relevant project or section content if needed.'
]

function fitChanges(before: ResumeBody, after: ResumeBody, reported: Fit['changes']): Fit['changes'] {
  const surviving = new Set([...after.experience, ...after.projects, after.education]
    .flatMap(({ bullets }) => bullets.flatMap(({ facts }) => facts)).concat(after.summary?.facts ?? []))
  const headlineFields = (body: ResumeBody) => new Map<string, string>([
    ['education', [body.education.school, body.education.degree_line, body.education.location, body.education.date].join(' | ')],
    ...body.experience.map(({ org, title, location, dates }, index): [string, string] =>
      ['experience[' + index + ']', [org, title, location, dates].join(' | ')]),
    ...body.projects.map(({ name, subtitle, date }, index): [string, string] =>
      ['projects[' + index + ']', [name, subtitle, date].join(' | ')]),
    ...body.skills.map(({ label, items }, index): [string, string] => ['skills[' + index + ']', label + ': ' + items]),
    ...body.awards.map(({ label, text }, index): [string, string] => ['awards[' + index + ']', label + ': ' + text])
  ])
  const oldHeadings = headlineFields(before)
  const newHeadings = headlineFields(after)
  const changed = (location: string, before = '', after = '', removed_facts: string[] = []): Fit['changes'][number] => ({
    location, before, after, removed_facts,
    lines_saved_estimate: reported.find((change) => change.location === location)?.lines_saved_estimate ?? 0
  })
  const headings = [...new Set([...oldHeadings.keys(), ...newHeadings.keys()])]
    .filter((path) => oldHeadings.get(path) !== newHeadings.get(path))
    .map((path) => changed(path, oldHeadings.get(path), newHeadings.get(path)))
  const bullets = diffBodies(before, after).filter(({ status }) => status !== 'unchanged')
    .map(({ path, status, before: old, after: next, facts }) => changed(status === 'moved' ? path + ' (moved)' : path,
      old, next, (old ? bulletAt(before, path)?.facts ?? facts : []).filter((id) => !surviving.has(id))))
  return [...headings, ...bullets]
}

async function layout(run: Execution, initial: Compiled, continueFitting: boolean): Promise<Compiled | undefined> {
  let compiled = initial
  let stalled = 0
  const settings = await preferences(run, await run.read())
  const safeFit = async (version: Compiled, state: RunState, body: ResumeBody, knobs: RunState['knobs']) => {
    if (!settings.exports.make_ats_safe_variant || version.pdf.pageCount !== 1) return version
    const safe = await build(run, body, state, knobs, true)
    return safe.pdf.pageCount > 1 ? safe : version
  }
  const initialState = await run.read()
  let strategy = continueFitting ? Math.max(0, fitStrategies.indexOf(initialState.pageFit.at(-1)?.strategy ?? '')) : 0
  let target = await safeFit(compiled, initialState, initialState.body!, initialState.knobs)
  if (initialState.acceptedLayoutPages === target.pdf.pageCount && target.pdf.pageCount > 1) return compiled
  if (initialState.acceptedLayoutPages) await run.update((state) => { delete state.acceptedLayoutPages })
  let needsApproval = false
  let reviewedOnePage = false
  while (!reviewedOnePage || needsApproval || target.pdf.pageCount > 1 || target.layout.orphans.length) {
    await run.wait()
    const state = await run.read()
    const original = state.body!
    const onePage = target.pdf.pageCount === 1
    const number = (state.pageFit.at(-1)?.round ?? 0) + 1
    const problems = [
      'Pages: ' + target.pdf.pageCount + ', overflow lines: ' + target.layout.overflowLines +
        (target !== compiled ? ' (ATS safe variant)' : ''),
      ...target.layout.orphans.map(({ path, words }) => path + ' ends in an orphan line with ' + words + ' word(s).'),
      ...target.layout.freeLinesAtBottom.map(({ page, lines }) => 'Page ' + page + ' has ' + lines + ' free lines at the bottom.')
    ]
    const limits = settings.layout_knobs
    const strategyText = onePage ? 'Review the actual one-page layout and make only changes that improve readability or restore strong evidence.' : fitStrategies[strategy]
    const appendix = strategyText + '\nCurrent layout overrides:\n' + json(state.knobs) +
      '\nRendered bullet lines and page density:\n' + json({ bulletLines: target.layout.bulletLines, pages: target.layout.density }) +
      '\nPrevious layout passes:\n' + json(state.pageFit.slice(-2))
    const vars = { ROUND: String(number), LAYOUT_PROBLEMS_JSON: json(problems), KNOB_LIMITS_JSON: json(limits) }
    run.progress('layout', 'Page fit round ' + number + '.', number)
    const [fitter, verifier] = number % 2 === 1
      ? ['page_fitter', 'page_fit_verifier'] as const : ['page_fit_verifier', 'page_fitter'] as const
    const propose = await modelState(run, 'page_fit_' + number, appendix)
    const fallback: Fit = { ...rejectedRewrite(original), changes: [], knob_changes: [] }
    const first = await rewriteModel(run, fitter, '06_page_fit',
      { ...await promptVars(run, propose.state, original), ...vars }, propose.options, fallback)
    const proposal = withPins(first.json.body, await run.read(), original)
    const proposedKnobs = fitKnobs(state.knobs, first.json.knob_changes, limits)
    const review = await modelState(run, 'page_fit_' + number + '_verify', appendix +
      '\nOriginal body:\n' + json(original) + '\nProposed layout overrides:\n' + json(proposedKnobs.knobs) +
      '\nProposer note:\n' + first.json.note + '\nKeep proposed overrides unless you return an adjustment.')
    const second = await rewriteModel(run, verifier, '10_page_fit_verifier', {
      ...await promptVars(run, review.state, proposal), ...vars, LINT_JSON: json(await lintWorkspace(proposal, run.workspace, state))
    }, review.options, fallback, proposal)

    const latest = await run.read()
    assertBuildInputs(state, latest, 'layout')
    const body = withPins(second.json.body, latest, original)
    const lint = await lintWorkspace(body, run.workspace, latest)
    const { knobs, applied } = fitKnobs(state.knobs, second.rejected
      ? [] : [...first.json.knob_changes, ...second.json.knob_changes], limits)
    const record: PageFitRound = {
      round: number, problems, strategy: strategyText, kind: onePage ? 'readability' : 'fit', changes: fitChanges(original, body, second.json.changes),
      knob_changes: applied, attempts: [
        { label: modelName(first.adapter), note: first.json.note, verdict: first.json.verdict,
          changes: fitChanges(original, proposal, first.json.changes), knob_changes: proposedKnobs.applied },
        { label: modelName(second.adapter), note: second.json.note, verdict: second.json.verdict,
          changes: second.rejected ? [] : fitChanges(proposal, body, second.json.changes),
          knob_changes: fitKnobs(proposedKnobs.knobs, second.json.knob_changes, limits).applied }
      ]
    }
    let accepted: { compiled: Compiled; target: Compiled; match: RunMatch } | undefined
    const oldTarget = target
    const agrees = first.json.verdict === 'approve' && second.json.verdict === 'approve' &&
      sameBody(first.json.body, proposal) && sameBody(second.json.body, body) &&
      sameBody(proposal, body) && isDeepStrictEqual(proposedKnobs.knobs, knobs)
    if (!second.rejected && !serious(lint)) {
      const result = sameBody(body, original) && isDeepStrictEqual(knobs, state.knobs) ? compiled :
        await build(run, body, latest, knobs)
      const candidate = result === compiled ? target : await safeFit(result, latest, body, knobs)
      record.pagesAfter = candidate.pdf.pageCount
      record.match = result === compiled && latest.match ? latest.match :
        await matchCompiled(run, { ...latest, knobs }, body, result)
      const noWorse = candidate.pdf.pageCount <= target.pdf.pageCount
      const cheaperWrap = candidate.layout.orphans.length < target.layout.orphans.length
      const preservesProof = !latest.match || record.match.rate >= Math.min(latest.match.rate, latest.match.target)
      if (noWorse && (!onePage || (preservesProof && (cheaperWrap ||
          candidate.layout.orphans.length === target.layout.orphans.length && (agrees || !reviewedOnePage))))) {
        accepted = { compiled: result, target: candidate, match: record.match }
      }
    }
    await run.wait()
    await run.update(async (state) => {
      assertBuildInputs(latest, state, 'layout')
      // A newly pinned bullet can invalidate an in-flight candidate.
      const canApply = accepted && sameBody(withPins(body, state, original), body)
      if (canApply && accepted) {
        const layoutStep = state.steps.layout
        if (json(state.knobs) !== json(knobs)) invalidateRunOutputs(state)
        await run.setBody(state, body, lint)
        state.knobs = knobs
        state.match = accepted.match
        await publishCompile(run, state, accepted.compiled)
        done(state, 'compile', 'Compiled to ' + accepted.compiled.pdf.pageCount + ' page(s).')
        state.steps.layout = layoutStep
        compiled = accepted.compiled
        target = accepted.target
      } else {
        accepted = undefined
      }
      record.stalled = target.pdf.pageCount === oldTarget.pdf.pageCount &&
        (!accepted || renderBody(original) === renderBody(body))
      state.pageFit.push(record)
    })
    if (onePage) reviewedOnePage = true
    const match = accepted?.match ?? latest.match
    const roomToImprove = !!match && match.rate < Math.min(match.best, match.target)
    if (onePage && target.pdf.pageCount === 1 && accepted && agrees && !roomToImprove) return compiled
    stalled = record.stalled ? stalled + 1 : 0
    if (target.pdf.pageCount === 1 && (roomToImprove || !onePage || (accepted && (!record.stalled || applied.length)))) {
      needsApproval = true
    }
    if (stalled < 3) continue
    if (target.pdf.pageCount === 1) return compiled
    if (strategy < fitStrategies.length - 1) {
      strategy += 1
      stalled = 0
      run.onLog('Page fit stalled. ' + fitStrategies[strategy], 'status')
      continue
    }
    await run.update((state) => {
      state.layoutPause = { pages: target.pdf.pageCount }
      state.steps.layout = { status: 'waiting', message: 'Page fit stalled after three strategy switches.', endedAt: now() }
      state.status = 'deadlock'
    })
    return undefined
  }
  return compiled
}

export async function finishResume(run: Execution, from: 'compile' | 'layout' | 'final_ats' | 'export' = 'compile',
  continueFitting = false, cached?: DebateScore): Promise<void> {
  let state = await run.read()
  if (!state.body || !state.baselineBody) throw new Error('A draft and baseline resume are required.')
  let pdf: Compiled['pdf'] | undefined
  const needsCompile = from === 'compile' || state.steps.compile.status !== 'done' || !state.files.includes('resume.pdf')
  const needsLayout = needsCompile || from === 'layout' || state.steps.layout.status !== 'done'
  if (needsLayout) {
    const stepId = needsCompile ? 'compile' : 'layout'
    await step(run, stepId, 'Rendering and compiling the resume.')
    const current = await run.read()
    const lint = await lintWorkspace(current.body!, run.workspace, current)
    if (serious(lint)) throw new Error('Fix blocking and major lint violations before compiling the tailored resume.')
    const reuse = cached && sameBody(cached.body, current.body!) && cached.gaps === json(current.gapChoices ?? []) &&
      Object.keys(current.knobs).length === 0 ? cached : undefined
    const compiled = reuse?.compiled ?? await build(run, current.body!, current)
    const match = reuse ? { ...reuse.match, note: matchMessage(reuse.match) } : await matchCompiled(run, current, current.body!, compiled)
    await run.update(async (state) => {
      assertBuildInputs(current, state, stepId)
      state.match = match
      await publishCompile(run, state, compiled)
      done(state, 'compile', 'Compiled to ' + compiled.pdf.pageCount + (compiled.pdf.pageCount === 1 ? ' page.' : ' pages.'))
      state.steps.layout = { status: 'running', message: 'Checking page count and orphan lines.', startedAt: now() }
    })
    run.progress('layout', 'Checking page count and orphan lines.')
    const fitted = await layout(run, compiled, continueFitting)
    if (!fitted) return
    pdf = fitted.pdf
    state = await run.update((state) => {
      if (state.steps.compile.status !== 'done' || state.steps.layout.status !== 'running') {
        throw new Error('The resume changed during the rebuild. Run Export again.')
      }
      const warnings = (state.layout?.orphans.length ?? 0) + (state.layout?.freeLinesAtBottom.filter(({ lines }) => lines > 0).length ?? 0)
      done(state, 'layout', state.acceptedLayoutPages ? 'Page count accepted by you.' :
        warnings ? 'One page with layout warnings.' : 'Fits on one page.')
    })
  }
  if (needsLayout || from !== 'export' || state.steps.final_ats.status !== 'done' || !state.finalAts) {
    await step(run, 'final_ats', 'Scoring the tailored resume.')
    state = await run.read()
    if (state.steps.compile.status !== 'done' || state.steps.layout.status !== 'done') {
      throw new Error('The resume changed during the rebuild. Run Export again.')
    }
    pdf ??= await extractPdf(join(run.cwd, 'resume.pdf'))
    const layout = checkLayout(pdf, state.body!)
    if (!layout.ok && !state.acceptedLayoutPages) throw new Error('Run layout before exporting this PDF.')
    const report = await score(run, state.body!, pdf, layout, 'final_ats')
    if (state.match) report.employer_views.match_rate_percent = state.match.rate
    if (state.gapChoices?.length) report.addedAtRequest = state.gapChoices
    const scored = state
    await run.update(async (state) => {
      assertBuildInputs(scored, state, 'final_ats')
      await write(run, state, 'final_ats.json', report)
      if (state.baselineAts) await write(run, state, 'ats_comparison.json', compareReports(state.baselineAts, report))
      state.finalAts = report
      if (state.match) state.match.note = matchMessage(state.match)
      state.scoreAfter = report.blocked ? 'Blocked' : report.score
      done(state, 'final_ats')
    })
  }
  await step(run, 'export', 'Writing the export files.')
  state = await run.read()
  if ((!state.layout?.ok && !state.acceptedLayoutPages) || !state.finalAts) throw new Error('Check the layout and score the resume before exporting.')
  const settings = await preferences(run, state)
  const safe = settings.exports.make_ats_safe_variant ? await build(run, state.body!, state, state.knobs, true) : undefined
  const exporting = state
  await run.wait()
  await run.update(async (state) => {
    assertBuildInputs(exporting, state, 'export')
    if (safe) {
      await write(run, state, 'resume_ats_safe.pdf', await readFile(safe.pdfPath))
    }
    await write(run, state, 'transcript.md', transcript(state))
    const changes = diffBodies(state.baselineBody!, state.body!)
    const override = state.graduationOverride
    await write(run, state, 'diff.json', override ? [{
      path: 'education.date', status: 'edited', before: override.profile, after: override.value,
      facts: [], graduationOverride: override
    }, ...changes] : changes)
    done(state, 'export')
    state.status = 'completed'
  })
}
