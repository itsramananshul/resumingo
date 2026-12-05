import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { DebateRound, PageFitRound, Review, Revision, RunState, RunStepId } from '../../shared/run'
import type { JobDescription, ResumeBody, Settings } from '../../shared/types'
import { compareReports, evaluateAts, scoreResume } from '../ats'
import { lintWorkspace, type LintViolation } from '../lint'
import type { ModelRunOptions, ModelService, PromptId, Role } from '../models'
import { extractPdf } from '../pdf'
import { checkLayout } from '../pdf/layout'
import { buildPromptContext } from '../prompts'
import type { Workspace } from '../workspace'
import { writeAtomic, writeJsonAtomic } from '../workspace/storage'
import { bulletAt, diffBodies, loadBaseline, preserveUnreportedFacts, withPins } from './body'
import { compileBody, fitKnobs, json, now, recordReview, serious, transcript } from './support'
import { invalidateRunOutputs } from './outputs'

export interface Execution {
  id: string
  cwd: string
  signal: AbortSignal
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
type ModelState = { state: RunState; options: ModelRunOptions & { appendix?: string } }

async function modelState(run: Execution, label: string, appendix?: string): Promise<ModelState> {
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
    const pinned = state.pinned.flatMap((path) => {
      const bullet = state.body && bulletAt(state.body, path)
      return bullet ? [path + ' = ' + json(bullet)] : []
    })
    if (pinned.length) lines.push('Keep these pinned bullets at their exact paths and preserve their text and facts.\n' + pinned.join('\n'))
    if (state.pendingDirective) {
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
  const { state, options } = await modelState(run, label, appendix)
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
  return { ...settings, debate: { ...settings.debate, max_rounds: state.options.maxRounds }, resume: {
    ...settings.resume, job_title_rule: state.options.jobTitleRule, projects_to_show: state.options.projectsToShow
  } }
}

async function promptVars(run: Execution, state: RunState) {
  const [vars, settings] = await Promise.all([buildPromptContext(run.workspace), preferences(run, state)])
  return { ...vars, SETTINGS_JSON: json(settings), BULLET_BUDGET: String(settings.resume.bullet_budget),
    JOB_JSON: json(state.job), BASELINE_ATS_JSON: json(state.baselineAts ?? null), BASELINE_BODY_JSON: json(state.baselineBody ?? null) }
}

async function build(run: Execution, body: ResumeBody, state: RunState, knobs = state.knobs, atsSafe = false) {
  const [settings, template] = await Promise.all([
    preferences(run, state), run.workspace.readText('template/resume_template.tex')
  ])
  return compileBody(body, template, settings, knobs, run.cwd, run.signal, atsSafe)
}

async function score(run: Execution, body: ResumeBody, pdf: Compiled['pdf'], layout: Compiled['layout'], label: 'baseline_ats' | 'final_ats') {
  const { state, options } = await modelState(run, label, 'Resume scoring stage: ' + label)
  const [settings, identity, skills, checks, lintResult, context] = await Promise.all([
    preferences(run, state), run.workspace.read('profile/identity.json'), run.workspace.read('profile/skills.json'),
    run.workspace.read('rules/ats_checks.json'), lintWorkspace(body, run.workspace, {
      job: state.job, baselineBody: label === 'baseline_ats' ? body : state.baselineBody
    }),
    buildPromptContext(run.workspace)
  ])
  if (!state.job) throw new Error('Extract the job requirements before scoring.')
  const input = { settings, identity, skills, checks, lintResult, body, pdf, layout, job: state.job,
    knobs: label === 'final_ats' ? state.knobs : undefined }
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
      done(state, 'extract')
    })
  }
  await step(run, 'baseline_ats', 'Compiling and scoring the base resume.')
  const warnings: string[] = []
  const body = await loadBaseline(run.workspace, warnings)
  for (const warning of warnings) run.onLog(warning, 'status')
  const compiled = await build(run, body, await run.read(), {})
  const report = await score(run, body, compiled.pdf, compiled.layout, 'baseline_ats')
  await run.wait()
  await run.update(async (state) => {
    state.baselineBody = body
    state.baselineWarnings = warnings
    state.baselineAts = report
    state.scoreBefore = report.blocked ? 'Blocked' : report.score
    await write(run, state, 'baseline_ats.json', report)
    done(state, 'baseline_ats', warnings.length ? warnings.join(' ') : undefined)
    state.status = 'analyzed'
  })
}

function reviewVars(run: Execution, state: RunState, round: number, prior?: DebateRound, body = state.body, lint = state.lint) {
  const tracked = new Set(state.issues.filter(({ status }) => status === 'open' || status === 'rejected_by_claude').map(({ id }) => id))
  const previous = new Map<string, Review['issues'][number]>()
  for (const entry of state.rounds) {
    if (entry.round >= round) break
    for (const issue of entry.review?.issues ?? []) if (tracked.has(issue.id) || entry.round === prior?.round) previous.set(issue.id, issue)
  }
  return promptVars(run, state).then((vars) => ({ ...vars, ROUND: String(round),
    PREVIOUS_ISSUES_JSON: json([...previous.values()]), CLAUDE_RESPONSES_JSON: json(prior?.revision?.responses ?? []),
    DRAFT_BODY_JSON: json(body ?? null), LINT_JSON: json(lint)
  }))
}

async function draft(run: Execution): Promise<void> {
  await step(run, 'draft', 'Drafting a tailored resume.')
  await run.update((state) => {
    if (state.rounds.at(-1)?.endedAt === undefined && state.rounds.length) state.rounds.at(-1)!.endedAt = now()
    state.rounds.push({ round: (state.rounds.at(-1)?.round ?? 0) + 1, lint: [], startedAt: now() })
  })
  const body = await model<ResumeBody>(run, 'drafter', '03_claude_draft', 'draft_' + (await run.read()).rounds.at(-1)!.round,
    (state) => promptVars(run, state))
  await run.update(async (state) => {
    const pinned = withPins(body, state)
    const lint = await lintWorkspace(pinned, run.workspace, state)
    await run.setBody(state, pinned, lint)
    Object.assign(state.rounds.at(-1)!, { draft: pinned, lint })
    done(state, 'draft')
  })
}

function approved(review: Review): boolean {
  return review.verdict === 'approve' && !review.issues.some(({ severity }) => severity !== 'minor')
}

function fitApproved(review: Review, state: RunState, before: ResumeBody, after: ResumeBody): boolean {
  if (approved(review)) return true
  if (state.steps.agreement.message !== 'Version selected by the user.' || !review.issues.length) return false
  // A user selection settles a known fit disagreement for that version. The verifier can
  // still reject new issues, and any blocking or honesty issue always stops the candidate.
  return review.issues.every((issue) => issue.severity === 'minor' ||
    (issue.severity === 'major' && ['ats', 'fit'].includes(issue.category) &&
      state.issues.some(({ problem, location }) => problem === issue.problem && location === issue.location) &&
      (issue.location === 'summary' || bulletAt(before, issue.location) !== undefined) &&
      json(bulletAt(before, issue.location) ?? null) === json(bulletAt(after, issue.location) ?? null)))
}

export async function debate(run: Execution, restart = false): Promise<boolean> {
  const initial = await run.read()
  const drafting = initial.steps.draft.status !== 'done' || !initial.body
  if (drafting) await draft(run)
  await step(run, 'review_rounds', 'Reviewing and revising the draft.')
  const state = await run.read()
  const last = state.rounds.at(-1)
  const start = drafting ? last!.round : restart || last?.endedAt ? (last?.round ?? 0) + 1 : last?.round ?? 1
  const end = restart ? start + state.options.maxRounds - 1 : Math.max(start, state.options.maxRounds)
  for (let number = start; number <= end; number += 1) {
    await run.wait()
    const open = await run.update((state) => {
      state.steps.agreement = { status: 'pending' }
      if (state.rounds.at(-1)?.round !== number) {
        state.rounds.push({ round: number, draft: state.body, lint: state.lint, startedAt: now() })
      }
    })
    run.progress('review_rounds', 'Review round ' + number + '.', number - start + 1, end - start + 1)
    const prior = open.rounds.at(-2)
    let reviewedBody = open.rounds.at(-1)?.review ? open.rounds.at(-1)?.draft : open.body
    const review = open.rounds.at(-1)?.review ?? await model<Review>(run, 'reviewer', '04_codex_review',
      'round' + number + '_review', (state) => {
        reviewedBody = state.body
        return reviewVars(run, state, number, prior)
      })
    const reviewed = await run.update(async (state) => {
      const lint = await lintWorkspace(state.body!, run.workspace, state)
      Object.assign(state.rounds.at(-1)!, { draft: reviewedBody, lint, review })
      state.lint = lint
      recordReview(state.issues, review, number)
    })
    const openMajor = reviewed.issues.some(({ status, severity }) =>
      (status === 'open' || status === 'rejected_by_claude') && severity !== 'minor')
    if (approved(review) && !openMajor && (!prior?.revision || prior.revision.verdict === 'approve') &&
      !serious(reviewed.lint) && json(reviewed.body) === json(reviewedBody)) {
      await run.wait()
      await run.update((state) => {
        state.rounds.at(-1)!.endedAt = now()
        done(state, 'review_rounds')
        done(state, 'agreement', 'Both models approved and lint passed.')
      })
      return true
    }
    let beforeRevision: ResumeBody | undefined
    const revision = await model<Revision>(run, 'drafter', '05_claude_revise', 'round' + number + '_revision', async (state) => {
      beforeRevision = state.body
      return { ...await reviewVars(run, state, number, prior), REVIEW_JSON: json(review) }
    })
    await run.update(async (state) => {
      const body = withPins(revision.body, state, beforeRevision)
      await run.setBody(state, body, await lintWorkspace(body, run.workspace, state))
      const round = state.rounds.at(-1)!
      round.revision = { ...revision, body }
      round.endedAt = now()
      for (const response of revision.responses) {
        const issue = state.issues.find(({ id }) => id === response.issue_id)
        if (issue && (issue.status === 'open' || issue.status === 'rejected_by_claude')) {
          issue.status = response.decision === 'rejected' ? 'rejected_by_claude' : 'open'
          issue.lastRound = number
        }
      }
    })
  }
  await run.wait()
  await run.update((state) => {
    const round = state.rounds.at(-1)!
    const lintIssues = state.lint.filter(({ severity }) => severity !== 'minor').map(({ where, rule, detail, severity }, index) => ({
      id: 'lint-' + (index + 1), location: where, problem: rule + ': ' + detail, severity,
      status: 'open' as const, firstRound: round.round, lastRound: round.round
    }))
    state.deadlock = { versions: [{ label: 'Reviewed draft', body: round.draft! }, { label: 'Latest revision', body: state.body! }],
      openIssues: [...state.issues.filter(({ status }) => status === 'open' || status === 'rejected_by_claude'), ...lintIssues] }
    done(state, 'review_rounds')
    state.steps.agreement = { status: 'waiting', message: 'Choose a version or send a directive.' }
    state.status = 'deadlock'
  })
  return false
}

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

type Fit = Pick<PageFitRound, 'changes' | 'knob_changes'> & { body: ResumeBody }

async function layout(run: Execution, initial: Compiled): Promise<Compiled> {
  let compiled = initial
  for (let attempt = 1; attempt <= 3 && !compiled.layout.ok; attempt += 1) {
    await run.wait()
    const current = await run.read()
    const number = (current.pageFit.at(-1)?.round ?? 0) + 1
    const problems = [
      ...(compiled.layout.pageCount === 1 ? [] : ['Pages: ' + compiled.layout.pageCount + ', overflow lines: ' + compiled.layout.overflowLines]),
      ...compiled.layout.orphans.map(({ path, words }) => path + ' ends in an orphan line with ' + words + ' word(s).'),
      ...compiled.layout.freeLinesAtBottom.map(({ page, lines }) => 'Page ' + page + ' has ' + lines + ' free lines at the bottom.')
    ]
    run.progress('layout', 'Page fit round ' + number + '.', attempt, 3)
    const fit = await model<Fit>(run, 'page_fitter', '06_page_fit', 'page_fit_' + number, async (state) => ({
      ...await promptVars(run, state), DRAFT_BODY_JSON: json(state.body), LAYOUT_PROBLEMS_JSON: json(problems),
      KNOB_LIMITS_JSON: json((await preferences(run, state)).layout_knobs)
    }), 'Current layout overrides:\n' + json(current.knobs) + '\nPrevious layout passes:\n' + json(current.pageFit.slice(-2)))
    const latest = await run.read()
    const original = latest.body!
    const removed = new Set(fit.changes.filter(({ location }) => !latest.pinned.includes(location)).flatMap(({ removed_facts }) => removed_facts))
    const candidate = withPins(preserveUnreportedFacts(original, fit.body, removed), latest)
    const lint = await lintWorkspace(candidate, run.workspace, latest)
    const limits = (await preferences(run, latest)).layout_knobs
    const adjustments = [...fit.knob_changes]
    if (attempt > 1 && adjustments.length === 0) {
      const tighten = (knob: string, to: number) => ({ knob, from: '', to: String(to) })
      if (compiled.layout.pageCount > 1 || attempt === 3) adjustments.push(
        tighten('line_spacing', limits.line_spacing.min), tighten('bullet_gap_pt', limits.bullet_gap_pt.min),
        tighten('entry_gap_pt', limits.entry_gap_pt.min), tighten('section_spacing_pt', limits.section_spacing_pt.min))
      const side = limits.margins_in.min_any
      const width = (value: number) => attempt === 2 ? (value + side) / 2 : side
      adjustments.push(tighten('margins_in.left', width(limits.margins_in.left)), tighten('margins_in.right', width(limits.margins_in.right)))
    }
    const { knobs, applied } = fitKnobs(latest.knobs, adjustments, limits)
    const surviving = new Set([...candidate.experience, ...candidate.projects, candidate.education]
      .flatMap(({ bullets }) => bullets.flatMap(({ facts }) => facts)).concat(candidate.summary?.facts ?? []))
    const changes = diffBodies(original, candidate).filter(({ status }) => status !== 'unchanged' && status !== 'moved')
      .map(({ path, before, after, facts }) => ({ location: path, before: before ?? '', after: after ?? '',
        lines_saved_estimate: fit.changes.find((change) => change.location === path && change.before === before)?.lines_saved_estimate ?? 0,
        removed_facts: (before ? bulletAt(original, path)?.facts ?? facts : []).filter((id) => !surviving.has(id)) }))
    const record: PageFitRound = { round: number, problems, changes, knob_changes: applied }
    await run.update((state) => { state.pageFit.push(record) })
    const verifier = await model<Review>(run, 'page_fit_verifier', '04_codex_review', 'page_fit_' + number + '_verify',
      (state) => reviewVars(run, state, state.rounds.length + 1, undefined, candidate, lint),
      'Verify this page fit pass for truthfulness, preserved qualifiers, and the smallest necessary changes. ' +
      'The agreed body before fitting was:\n' + json(latest.body) + '\nProposed adjustments:\n' + json(record))
    await run.update((state) => { state.pageFit.at(-1)!.verifier = verifier })
    if (!fitApproved(verifier, latest, original, candidate) || serious(lint)) continue
    const fitting = await run.read()
    assertBuildInputs(latest, fitting, 'layout')
    const accepted = withPins(candidate, fitting, original)
    const acceptedLint = await lintWorkspace(accepted, run.workspace, fitting)
    if (serious(acceptedLint) || json(accepted) !== json(candidate)) continue
    const result = await build(run, accepted, latest, knobs)
    await run.update(async (state) => {
      assertBuildInputs(latest, state, 'layout')
      // Keep pins added during LaTeX compilation intact.
      if (json(withPins(accepted, state, original)) !== json(accepted)) return
      const layoutStep = state.steps.layout
      if (json(state.knobs) !== json(knobs)) invalidateRunOutputs(state)
      await run.setBody(state, accepted, acceptedLint)
      state.knobs = knobs
      state.pageFit.at(-1)!.pagesAfter = result.pdf.pageCount
      await publishCompile(run, state, result)
      done(state, 'compile', 'Compiled to ' + result.pdf.pageCount + (result.pdf.pageCount === 1 ? ' page.' : ' pages.'))
      state.steps.layout = layoutStep
      compiled = result
    })
  }
  if (!compiled.layout.ok) throw new Error('The resume still exceeds the layout limits after 3 page fit rounds. Edit the flagged bullets and rerun layout.')
  return compiled
}

export async function finishResume(run: Execution, from: 'compile' | 'layout' | 'final_ats' | 'export' = 'compile'): Promise<void> {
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
    const compiled = await build(run, current.body!, current)
    await run.update(async (state) => {
      assertBuildInputs(current, state, stepId)
      await publishCompile(run, state, compiled)
      done(state, 'compile', 'Compiled to ' + compiled.pdf.pageCount + (compiled.pdf.pageCount === 1 ? ' page.' : ' pages.'))
      state.steps.layout = { status: 'running', message: 'Checking page count and orphan lines.', startedAt: now() }
    })
    run.progress('layout', 'Checking page count and orphan lines.')
    pdf = (await layout(run, compiled)).pdf
    state = await run.update((state) => {
      if (state.steps.compile.status !== 'done' || state.steps.layout.status !== 'running') {
        throw new Error('The resume changed during the rebuild. Run Export again.')
      }
      done(state, 'layout')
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
    if (!layout.ok) throw new Error('The current PDF does not pass the layout check. Rerun layout before exporting.')
    const report = await score(run, state.body!, pdf, layout, 'final_ats')
    const scored = state
    await run.update(async (state) => {
      assertBuildInputs(scored, state, 'final_ats')
      await write(run, state, 'final_ats.json', report)
      if (state.baselineAts) await write(run, state, 'ats_comparison.json', compareReports(state.baselineAts, report))
      state.finalAts = report
      state.scoreAfter = report.blocked ? 'Blocked' : report.score
      done(state, 'final_ats')
    })
  }
  await step(run, 'export', 'Writing the export files.')
  state = await run.read()
  if (!state.layout?.ok || !state.finalAts) throw new Error('Check the layout and score the resume before exporting.')
  const settings = await preferences(run, state)
  const safe = settings.exports.make_ats_safe_variant ? await build(run, state.body!, state, state.knobs, true) : undefined
  const exporting = state
  await run.wait()
  await run.update(async (state) => {
    assertBuildInputs(exporting, state, 'export')
    if (safe) {
      if (safe.pdf.pageCount !== 1) throw new Error('The ATS safe resume did not compile to one page.')
      await write(run, state, 'resume_ats_safe.pdf', await readFile(safe.pdfPath))
    }
    await write(run, state, 'transcript.md', transcript(state))
    await write(run, state, 'diff.json', diffBodies(state.baselineBody!, state.body!))
    done(state, 'export')
    state.status = 'completed'
  })
}
