import { access, copyFile, mkdir, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { AppEvent } from '../../shared/ipc'
import type { GraduationOverride, RequirementChoice, RequirementKind, RunOptions, RunState, RunStepId } from '../../shared/run'
import type { ResumeBody } from '../../shared/types'
import { refreshGraduationAssessment } from '../ats'
import { parseMonthYear } from '../ats/window'
import { lintWorkspace } from '../lint'
import type { ModelService } from '../models'
import { ProposalStore, type ApprovalResult } from '../proposals'
import { safeId, serializeWorkspace } from '../proposals/storage'
import type { Workspace } from '../workspace'
import { readJsonIfExists, writeAtomic, writeJsonAtomic } from '../workspace/storage'
import { bulletAt, diffBodies, withPins } from './body'
import { applyGraduationOverride, applyRequirementAnswers, restoreRunEducation } from './graduation'
import { analyze, debate, finishResume, type Execution } from './stages'
import { json, now, runName, serious, summaryOf } from './support'
import { exportFiles, invalidateRunOutputs } from './outputs'

const steps = ['extract', 'baseline_ats', 'draft', 'review_rounds', 'agreement', 'compile', 'layout', 'final_ats', 'export'] as const

type Phase = 'analyzing' | 'tailoring'
type Work = (execution: Execution) => Promise<void>
interface ActiveRun {
  controller: AbortController
  finishDebate: AbortController
  phase: Phase
  done: Promise<void>
  generation: number
  resume?: () => void
}

export class RunManager {
  private readonly active = new Map<string, ActiveRun>()

  constructor(readonly workspace: Workspace, private readonly models: ModelService,
    private readonly emit: (event: AppEvent) => void = () => {},
    private readonly proposals = new ProposalStore(workspace),
    private readonly onApproval: (result: ApprovalResult) => Promise<void> = async () => {}) {}

  private directory(id: string): string {
    return join(this.workspace.directory, 'runs', safeId(id))
  }

  private async read(id: string): Promise<RunState | undefined> {
    const directory = this.directory(id)
    const state = await readJsonIfExists<RunState>(join(directory, 'run.json'))
    if (!state) return undefined
    const edited = await readJsonIfExists<ResumeBody>(join(directory, 'body.json'))
    if (edited) restoreRunEducation(edited, state)
    if (edited && json(edited) !== json(state.body)) {
      // Proposals and undo update the versioned body independently of generated run metadata.
      invalidateRunOutputs(state)
      state.body = edited
    }
    return state
  }

  async get(id: string): Promise<RunState> {
    const state = await this.read(id)
    if (!state) throw new Error('The run does not exist.')
    // A previous app process may have closed while it was working.
    if ((state.status === 'analyzing' || state.status === 'tailoring') && !this.active.has(id)) state.status = 'paused'
    return state
  }

  async list() {
    const entries = await readdir(join(this.workspace.directory, 'runs'), { withFileTypes: true })
    const states = await Promise.all(entries.filter((entry) => entry.isDirectory()).map(({ name }) => this.read(name)))
    return states.flatMap((state) => {
      if (!state) return []
      if ((state.status === 'analyzing' || state.status === 'tailoring') && !this.active.has(state.id)) state.status = 'paused'
      return [summaryOf(state)]
    }).sort((a, b) => b.created.localeCompare(a.created))
  }

  private async update(id: string, change: (state: RunState) => void | Promise<void>): Promise<RunState> {
    return serializeWorkspace(this.workspace, async () => {
      const state = await this.read(id)
      if (!state) throw new Error('The run does not exist.')
      const oldStatus = state.status
      await change(state)
      const directory = this.directory(id)
      await writeJsonAtomic(join(directory, 'run.json'), state)
      if (oldStatus !== state.status) this.emit({ type: 'run:status', payload: { runId: id, status: state.status } })
      this.emit({ type: 'run:updated', payload: state })
      return state
    })
  }

  private async setBody(state: RunState, body: ResumeBody, lint = state.lint): Promise<void> {
    if (json(state.body) !== json(body)) invalidateRunOutputs(state)
    await writeJsonAtomic(join(this.directory(state.id), 'body.json'), body)
    state.body = body
    state.lint = lint
    if (!state.files.includes('body.json')) state.files.push('body.json')
  }

  async create(jobDescription: string, applyUrl?: string, options?: Partial<RunOptions>): Promise<RunState> {
    if (typeof jobDescription !== 'string' || !jobDescription.trim()) throw new Error('Enter a job description.')
    if (applyUrl && (!URL.canParse(applyUrl) || !['http:', 'https:'].includes(new URL(applyUrl).protocol))) {
      throw new Error('Enter an HTTP or HTTPS application URL.')
    }
    const settings = await this.workspace.read('settings.json')
    const option = options?.graduationOverride
    const value = cleanGraduationValue(option ?? { enabled: true, value: null })
    const chosen: RunOptions = {
      jobTitleRule: options?.jobTitleRule ?? settings.resume.job_title_rule,
      projectsToShow: options?.projectsToShow ?? settings.resume.projects_to_show,
      strictness: settings.resume.strictness ?? 'own_facts',
      graduationOverride: { enabled: option?.enabled ?? true, value, source: value ? 'user' : 'profile' }
    }
    if (!['off', 'summary_line'].includes(chosen.jobTitleRule) || !Number.isSafeInteger(chosen.projectsToShow) ||
      chosen.projectsToShow < 0) {
      throw new Error('Select valid tailoring options.')
    }
    const date = new Date()
    const base = runName(jobDescription, date)
    let id = base
    for (let suffix = 2; ; suffix += 1) {
      try { await mkdir(this.directory(id)); break } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        id = base + '_' + suffix
      }
    }
    const files = ['run.json', 'job_description.txt', ...(applyUrl ? ['apply_url.txt'] : [])]
    const state: RunState = {
      id, company: '', title: '', status: 'analyzing', created: date.toISOString(), scoreBefore: null, scoreAfter: null,
      jobDescription, applyUrl, options: chosen, steps: Object.fromEntries(steps.map((step) => [step, { status: 'pending' }])) as RunState['steps'],
      rounds: [], issues: [], lint: [], pinned: [], knobs: {}, pageFit: [], files
    }
    const directory = this.directory(id)
    try {
      await writeAtomic(join(directory, 'job_description.txt'), jobDescription)
      if (applyUrl) await writeAtomic(join(directory, 'apply_url.txt'), applyUrl + '\n')
      await writeJsonAtomic(join(directory, 'run.json'), state)
    } catch (error) {
      await rm(directory, { recursive: true, force: true })
      throw error
    }
    this.launch(id, 'analyzing', analyze)
    this.emit({ type: 'run:status', payload: { runId: id, status: state.status } })
    this.emit({ type: 'run:updated', payload: state })
    return state
  }

  private launch(id: string, phase: Phase, work: Work): void {
    const controller = new AbortController()
    const active: ActiveRun = { controller, finishDebate: new AbortController(), phase, done: Promise.resolve(), generation: 0 }
    this.active.set(id, active)
    const signal = controller.signal
    const cwd = this.directory(id)
    const onLog: Execution['onLog'] = (text, stream) => this.emit({ type: 'run:log', payload: { runId: id, text, stream } })
    const execution: Execution = {
      id, cwd, signal, finishDebateSignal: active.finishDebate.signal, resumeGeneration: () => active.generation,
      workspace: this.workspace, models: this.models, onLog,
      read: () => this.get(id),
      update: (change) => this.update(id, (state) => { signal.throwIfAborted(); return change(state) }),
      setBody: (state, body, lint) => this.setBody(state, body, lint),
      wait: async () => {
        for (;;) {
          const generation = active.generation
          const state = await this.get(id)
          signal.throwIfAborted()
          if (generation !== active.generation) continue
          if (state.status !== 'paused') return
          await new Promise<void>((resolve) => { active.resume = resolve })
        }
      },
      progress: (step, message, completed, total) => {
        this.emit({ type: 'run:progress', payload: { runId: id, step, message, completed, total } })
        onLog(message, 'status')
      }
    }
    // The IPC caller receives the initial state without waiting for external processes.
    active.done = Promise.resolve().then(() => work(execution)).catch(async (error: unknown) => {
      await this.update(id, (state) => {
        state.status = signal.aborted ? 'cancelled' : 'failed'
        state.error = signal.aborted ? undefined : error instanceof Error ? error.message : String(error)
        for (const step of Object.values(state.steps)) if (step.status === 'running') {
          Object.assign(step, { status: signal.aborted ? 'waiting' : 'failed', endedAt: now(), message: state.error })
        }
      })
      if (!signal.aborted) onLog(error instanceof Error ? error.message : String(error), 'stderr')
    }).catch((error: unknown) => onLog(String(error), 'stderr')).finally(() => {
      if (this.active.get(id) === active) this.active.delete(id)
    })
  }

  async answerStrategy(id: string, answers: string[]): Promise<RunState> {
    return this.startTailoring(id, (state) => {
      const conflicts = state.strategy?.conflicts
      if (state.status !== 'deadlock' || !conflicts?.some(({ answer }) => !answer) ||
          !Array.isArray(answers) || answers.length !== conflicts.length ||
          answers.some((answer) => typeof answer !== 'string' || !answer.trim())) {
        throw new Error('Answer each source question before drafting.')
      }
      conflicts.forEach((conflict, index) => { conflict.answer = answers[index].trim() })
    }, debateThenFinish)
  }

  async answerGaps(id: string, keywords: string[]): Promise<RunState> {
    const updated = await this.update(id, (state) => {
      const match = state.match
      if (state.status === 'completed') throw new Error('This run has already finished.')
      if (!match || !Array.isArray(keywords) || keywords.some((term) => typeof term !== 'string')) {
        throw new Error('Select keywords from this run.')
      }
      const available = new Map([...match.gaps.map(({ term }) => term), ...(state.gapChoices ?? [])]
        .map((term) => [term.toLowerCase(), term]))
      const chosen = [...new Set(keywords.map((term) => available.get(term.trim().toLowerCase())))]
      if (chosen.includes(undefined)) throw new Error('Select keywords from this run.')
      state.gapChoices = chosen.filter((term): term is string => term !== undefined)
    })
    if (!updated.waitingForGaps || updated.status !== 'deadlock') return updated
    return this.startTailoring(id, (state) => {
      if (!state.waitingForGaps || state.status !== 'deadlock') throw new Error('The run is no longer waiting for keywords.')
      delete state.waitingForGaps
    }, (execution) => debateThenFinish(execution, true))
  }

  async tailor(id: string): Promise<RunState> {
    if ((await this.get(id)).status !== 'analyzed') throw new Error('Analyze the job before tailoring.')
    return this.startTailoring(id, (state) => {
      if (state.status !== 'analyzed') throw new Error('Analyze the job before tailoring.')
      if (state.requirements?.some(({ kind, answer }) => kind !== 'work_authorization' && !answer)) {
        throw new Error('Choose a value for each resume requirement before tailoring.')
      }
    }, debateThenFinish)
  }

  private async startTailoring(id: string, prepare: (state: RunState) => void | Promise<void>, work: Work): Promise<RunState> {
    const state = await this.update(id, async (state) => {
      if (this.active.has(id) && state.status !== 'deadlock' && state.status !== 'analyzed') throw new Error('This run already has work in progress.')
      await prepare(state)
      state.status = 'tailoring'
      state.error = undefined
    })
    this.launch(id, 'tailoring', work)
    return state
  }

  pause(id: string): Promise<RunState> {
    return this.update(id, (state) => {
      if (!['analyzing', 'tailoring', 'paused'].includes(state.status)) throw new Error('This run is not working.')
      state.status = 'paused'
    })
  }

  finish(id: string): Promise<RunState> {
    return serializeWorkspace(this.workspace, async () => {
      const state = await this.get(id)
      const active = this.active.get(id)
      if (!active || active.controller.signal.aborted || state.status !== 'tailoring' ||
          state.steps.review_rounds.status !== 'running') throw new Error('This run is not in a rewrite round.')
      active.finishDebate.abort()
      return state
    })
  }

  async resume(id: string): Promise<RunState> {
    const active = this.active.get(id)
    if (active?.controller.signal.aborted) throw new Error('This run is being cancelled.')
    const current = await this.get(id)
    if (current.status === 'deadlock' && current.layoutPause) return this.resumeLayout(id)
    if (current.status === 'deadlock' && current.deadlock) {
      return this.startTailoring(id, (state) => {
        if (state.status !== 'deadlock' || !state.deadlock) throw new Error('The run is no longer waiting.')
        delete state.deadlock
      }, (execution) => debateThenFinish(execution, true))
    }
    if (current.status !== 'paused') throw new Error('This run is not paused.')
    const phase = active?.phase ?? (current.baselineAts && current.steps.baseline_ats.status === 'done' ? 'tailoring' : 'analyzing')
    const state = await this.update(id, (state) => { state.status = phase })
    if (active) {
      active.generation += 1
      active.resume?.()
    }
    else this.launch(id, phase, phase === 'analyzing' ? analyze :
      state.steps.agreement.status === 'done' ? finishResume : debateThenFinish)
    return state
  }

  private resumeLayout(id: string, accept = false): Promise<RunState> {
    return this.startTailoring(id, (state) => {
      if (state.status !== 'deadlock' || !state.layoutPause) throw new Error('The run is no longer waiting on page fit.')
      if (accept) state.acceptedLayoutPages = state.layoutPause.pages
      else delete state.acceptedLayoutPages
      delete state.layoutPause
    }, (execution) => finishResume(execution, 'layout', true))
  }

  acceptLayout(id: string): Promise<RunState> {
    return this.resumeLayout(id, true)
  }

  async cancel(id: string): Promise<RunState> {
    const active = this.active.get(id)
    if (active) {
      active.controller.abort()
      active.resume?.()
      await active.done
      const state = await this.get(id)
      if (state.status !== 'paused' && state.status !== 'analyzing' && state.status !== 'tailoring') return state
    }
    return this.update(id, (state) => {
      if (!['paused', 'analyzing', 'tailoring'].includes(state.status)) throw new Error('This run is not working.')
      state.status = 'cancelled'
    })
  }

  async quiesce(): Promise<void> {
    await Promise.allSettled([...this.active.keys()].map((id) => this.cancel(id)))
  }

  async delete(id: string): Promise<void> {
    if (this.active.has(id)) throw new Error('Cancel the run before deleting it.')
    await this.get(id)
    const root = await realpath(join(this.workspace.directory, 'runs'))
    const path = await realpath(this.directory(id))
    if (relative(root, path) !== id) throw new Error('The run directory is outside the workspace.')
    await rm(path, { recursive: true })
  }

  async directive(id: string, text: string): Promise<RunState> {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Enter a directive.')
    const state = await this.update(id, (state) => { state.pendingDirective = text.trim() })
    if (state.status !== 'deadlock') return state
    if (state.layoutPause) return this.resumeLayout(id)
    if (state.waitingForGaps || state.strategy?.conflicts.some(({ answer }) => !answer)) return state
    return this.startTailoring(id, (state) => {
      if (state.status !== 'deadlock') throw new Error('This run is no longer waiting for a decision.')
      state.deadlock = undefined
    }, (execution) => debateThenFinish(execution, true))
  }

  async pickVersion(id: string, index: number): Promise<RunState> {
    return this.startTailoring(id, async (state) => {
      const version = state.deadlock?.versions[index]
      if (state.status !== 'deadlock' || !version) throw new Error('Select an available deadlock version.')
      const body = withPins(version.body, state)
      const lint = await lintWorkspace(body, this.workspace, state)
      if (serious(lint)) throw new Error('This version has blocking or major lint violations. Edit the flagged bullets or send a directive.')
      await this.setBody(state, body, lint)
      state.deadlock = undefined
      state.steps.agreement = { status: 'done', message: 'Version selected by the user.', endedAt: now() }
    }, finishResume)
  }

  pin(id: string, path: string, pinned: boolean): Promise<RunState> {
    return this.update(id, (state) => {
      if (!state.body || !bulletAt(state.body, path)) throw new Error('The target bullet does not exist.')
      state.pinned = pinned ? [...new Set([...state.pinned, path])] : state.pinned.filter((entry) => entry !== path)
    })
  }

  setGraduationOverride(id: string, request: Pick<GraduationOverride, 'enabled' | 'value'>): Promise<RunState> {
    const value = cleanGraduationValue(request)
    return this.update(id, async (state) => {
      if (this.active.has(id) && ['analyzing', 'tailoring', 'paused'].includes(state.status)) {
        throw new Error('Wait for this run to finish its current step or cancel it before changing the graduation date.')
      }
      const identity = await this.workspace.read('profile/identity.json')
      const previous = state.options.graduationOverride
      const oldDate = state.graduationOverride?.value ?? state.baselineBody?.education.date ?? identity.education.graduation
      const oldOverride = state.graduationOverride
      const option: GraduationOverride = {
        enabled: request.enabled, value,
        source: value === previous?.value ? previous.source : value && value !== identity.education.graduation ? 'user' : 'profile'
      }
      const requirement = state.requirements?.find(({ kind }) => kind === 'graduation')
      if (requirement) requirement.answer = {
        choice: !option.enabled ? 'keep' : option.source === 'posting_window' ? 'job' : 'custom',
        value: option.enabled && option.value ? option.value : requirement.current
      }
      applyGraduationOverride(state, option, identity.education.graduation)
      const date = state.graduationOverride?.value ?? identity.education.graduation
      if (oldDate === date && json(oldOverride) === json(state.graduationOverride)) return
      invalidateRunOutputs(state)
      if (state.baselineBody) state.baselineBody.education.date = date
      if (state.baselineAts && state.job) {
        const checks = await this.workspace.read('rules/ats_checks.json')
        const baseline = refreshGraduationAssessment(state.baselineAts, { job: state.job, identity, checks,
          graduationOverride: state.graduationOverride, requirements: state.requirements })
        state.baselineAts = baseline
        state.scoreBefore = baseline.blocked ? 'Blocked' : baseline.score
        await writeJsonAtomic(join(this.directory(id), 'baseline_ats.json'), baseline)
      }
      for (const { body } of state.deadlock?.versions ?? []) body.education.date = date
      if (state.body) {
        state.body.education.date = date
        await this.setBody(state, state.body, await lintWorkspace(state.body, this.workspace, state))
      }
    })
  }

  setRequirement(id: string, kind: RequirementKind, choice: RequirementChoice, custom?: string): Promise<RunState> {
    return this.update(id, async (state) => {
      if (state.status !== 'analyzed') throw new Error('Choose requirements after analysis and before tailoring.')
      const requirement = state.requirements?.find((item) => item.kind === kind)
      if (!requirement || kind === 'work_authorization' || !['job', 'keep', 'custom'].includes(choice)) {
        throw new Error('Choose a valid requirement option.')
      }
      const value = choice === 'job' ? requirement.suggested : choice === 'keep' ? requirement.current : custom?.trim()
      if (value === undefined || /[\r\n]/.test(value) || (choice === 'custom' &&
          (kind === 'gpa' ? !/^\d+(?:\.\d+)?$/.test(value) : !parseMonthYear(value)))) {
        throw new Error(kind === 'gpa' ? 'Enter a numeric GPA.' : 'Enter a graduation month and year.')
      }
      requirement.answer = { choice, value }
      const identity = await this.workspace.read('profile/identity.json')
      if (kind === 'graduation') {
        applyGraduationOverride(state, { enabled: choice !== 'keep', value: value || null,
          source: choice === 'job' ? 'posting_window' : choice === 'custom' ? 'user' : 'profile' }, requirement.current)
        if (state.baselineBody) state.baselineBody.education.date = value
      }
      if (state.baselineAts && state.job) {
        const checks = await this.workspace.read('rules/ats_checks.json')
        const baseline = refreshGraduationAssessment(state.baselineAts, { job: state.job, identity, checks,
          graduationOverride: state.graduationOverride, requirements: state.requirements })
        state.baselineAts = baseline
        state.scoreBefore = baseline.blocked ? 'Blocked' : baseline.score
        await writeJsonAtomic(join(this.directory(id), 'baseline_ats.json'), baseline)
      }
      if (state.body) {
        const body = structuredClone(state.body)
        applyRequirementAnswers(body, state)
        await this.setBody(state, body, await lintWorkspace(body, this.workspace, state))
      }
    })
  }

  async editBullet(id: string, path: string, text: string, facts?: string[]) {
    const current = await this.get(id)
    const candidate = current.body && structuredClone(current.body)
    const bullet = candidate && bulletAt(candidate, path)
    if (!candidate || !bullet || !text.trim()) throw new Error('Enter text for an existing bullet.')
    const before = json(bullet)
    const beforeValue = JSON.stringify(bullet)
    Object.assign(bullet, { text, facts: facts ?? bullet.facts })
    const lint = await lintWorkspace(candidate, this.workspace, current)
    const blockers = lint.filter(({ severity }) => severity === 'blocking' || severity === 'major')
    if (blockers.length) return { state: current, lint, applied: false,
      reason: blockers.map(({ rule, detail }) => rule + ': ' + detail).join('\n') }
    if (before === json(bullet)) return { state: current, lint, applied: false, reason: 'The bullet is unchanged.' }
    const result = await this.proposals.manualEdit('run.' + id + '.' + path, JSON.stringify(bullet),
      { action: 'edit_run_bullet', before: beforeValue, summary: 'Edit run bullet ' + path })
    await this.onApproval(result)
    if (!result.applied.length) return { state: await this.get(id), lint, applied: false,
      reason: result.rejectedAsInvalid.flatMap(({ reasons }) => reasons).join('\n') }
    return { state: await this.refresh(id), lint, applied: true }
  }

  refresh(id: string): Promise<RunState> {
    return this.update(id, async (state) => {
      if (!state.body) return
      state.lint = await lintWorkspace(state.body, this.workspace, state)
      const latest = state.deadlock?.versions.at(-1)
      if (latest) latest.body = state.body
    })
  }

  async invalidateDefaultKnobs(knobs: readonly string[]): Promise<void> {
    for (const { id } of await this.list()) {
      await this.update(id, (state) => {
        if (knobs.some((knob) => state.knobs[knob] === undefined)) invalidateRunOutputs(state)
      })
    }
  }

  async rerunStep(id: string, step: RunStepId | 'review'): Promise<RunState> {
    const active = this.active.get(id)
    const current = await this.get(id)
    const analysisStep = step === 'extract' || step === 'baseline_ats'
    if (!analysisStep && !current.baselineAts) throw new Error('Analyze the job before rerunning this step.')
    if (!analysisStep && step !== 'draft' && !current.body) throw new Error('Draft a resume before rerunning this step.')
    if (active && ['analyzing', 'tailoring', 'paused'].includes(current.status)) await this.cancel(id)
    if (step === 'extract' || step === 'baseline_ats') {
      const state = await this.update(id, (state) => {
        state.status = 'analyzing'
        state.error = undefined
        if (step === 'extract') state.steps.extract = { status: 'pending' }
        state.steps.baseline_ats = { status: 'pending' }
      })
      this.launch(id, 'analyzing', analyze)
      return state
    }
    if (step === 'draft') return this.startTailoring(id, (state) => {
      state.steps.draft = { status: 'pending' }
      state.deadlock = undefined
    }, (execution) => debateThenFinish(execution, true))
    if (step === 'review' || step === 'review_rounds' || step === 'agreement') {
      return this.startTailoring(id, (state) => { state.deadlock = undefined }, (execution) => debateThenFinish(execution, true))
    }
    if (!['compile', 'layout', 'final_ats', 'export'].includes(step)) throw new Error('Unknown pipeline step.')
    return this.startTailoring(id, (state) => {
      delete state.deadlock
      delete state.layoutPause
      if (step === 'compile' || step === 'layout') delete state.acceptedLayoutPages
    }, (execution) => finishResume(execution, step))
  }

  async diff(id: string) {
    const { baselineBody, body } = await this.get(id)
    return baselineBody && body ? diffBodies(baselineBody, body) : []
  }

  async readText(id: string, file: string): Promise<string> {
    const state = await this.get(id)
    if (!state.files.includes(file) || !/^[\w.-]+\.(?:txt|json|tex|md)$/.test(file)) throw new Error('The requested run file is unavailable.')
    const path = await realpath(join(this.directory(id), file))
    if (relative(await realpath(this.directory(id)), path) !== file) throw new Error('The requested file is outside the run.')
    return readFile(path, 'utf8')
  }

  async pdfPath(id: string, variant: 'normal' | 'ats_safe'): Promise<string | null> {
    const state = await this.get(id)
    const file = variant === 'normal' ? 'resume.pdf' : 'resume_ats_safe.pdf'
    return state.files.includes(file) ? join(this.directory(id), file) : null
  }

  async exportTo(id: string, dest: string): Promise<{ files: string[] }> {
    if (!isAbsolute(dest)) throw new Error('Select an absolute export folder.')
    return serializeWorkspace(this.workspace, async () => {
      const state = await this.get(id)
      const files = exportFiles.filter((file) => state.files.includes(file))
      if (state.steps.export.status !== 'done' || !files.length) throw new Error('Rebuild the run before exporting its files.')
      const directory = this.directory(id)
      await Promise.all(files.map((file) => access(join(directory, file))))
      await mkdir(dest, { recursive: true })
      const source = await realpath(directory)
      const target = await realpath(dest)
      if (relative(source, target)) await Promise.all(files.map((file) => copyFile(join(source, file), resolve(target, file))))
      return { files: files.map((file) => join(target, file)) }
    })
  }
}

async function debateThenFinish(execution: Execution, restart = false): Promise<void> {
  const result = await debate(execution, restart)
  if (result) await finishResume(execution, 'compile', false, result.cached)
}

function cleanGraduationValue(option: Pick<GraduationOverride, 'enabled' | 'value'>): string | null {
  if (typeof option?.enabled !== 'boolean' || (option.value !== null && typeof option.value !== 'string')) {
    throw new Error('Select a valid graduation date option.')
  }
  const value = option.value?.trim() || null
  if (value && /[\r\n]/.test(value)) throw new Error('Enter a graduation date on one line.')
  return value
}
