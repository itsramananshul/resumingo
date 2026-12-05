import { readdir, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { ChatStore } from '../core/chat'
import { ResumeImporter, type BaseCheck } from '../core/import'
import { readBaseSelection, repairBaseTemplate } from '../core/import/base'
import { ResumeTemplates } from '../core/import/templates'
import { createModelService, type ModelService } from '../core/models'
import { NotesStore } from '../core/notes'
import { prepareWorkspace, saveAppConfig, type AppConfig } from '../core/paths'
import { RunManager } from '../core/pipeline'
import { ProposalStore, type ApprovalResult, type RunIntent } from '../core/proposals'
import { resolveModelsDir } from '../core/speech'
import { openWorkspace } from '../core/workspace'
import { readJsonIfExists, writeJsonAtomic } from '../core/workspace/storage'
import type { RunState } from '../shared/run'
import type { AppEvent } from '../shared/ipc'
import type { DoctorReport } from '../shared/types'

export interface ServicePaths {
  packageDir: string
  mockDir: string
  bundledWhisper?: string
  testAudio: string
  userData: string
  mock?: boolean
}

async function construct(directory: string, paths: ServicePaths, emit: (event: AppEvent) => void) {
  const { workspace, info } = await openWorkspace(directory, paths.packageDir)
  const proposals = new ProposalStore(workspace)
  const modelsDir = resolveModelsDir(paths.userData)
  const settings = await workspace.read('settings.json')
  let modelsKey = JSON.stringify(settings)
  const modelOptions = { workspace, packageDir: paths.packageDir, mockDir: paths.mockDir,
    env: paths.mock ? { RESUME_TAILOR_MOCK: '1' } : undefined }
  let modelService = createModelService({ ...modelOptions, settings })
  const models: ModelService = {
    adapterFor: (role) => modelService.adapterFor(role),
    async runRole(role, prompt, vars, options) {
      const settings = await workspace.read('settings.json')
      const key = JSON.stringify(settings)
      if (modelsKey !== key) {
        modelService = createModelService({ ...modelOptions, settings })
        modelsKey = key
      }
      return modelService.runRole(role, prompt, vars, options)
    }
  }
  const pendingChanged = async () => emit({ type: 'proposals:changed', payload: { pendingCount: (await proposals.listPending()).length } })
  async function historyChanged(sha: string | null): Promise<void> {
    const commit = sha ? (await workspace.git.log(100)).find((commit) => commit.sha === sha) : undefined
    emit({ type: 'history:changed', payload: { sha: sha ?? '', message: commit?.message ?? '', undoable: Boolean(commit?.parents.length) } })
  }
  async function refreshRuns(files: readonly string[], ignoreRunId?: string): Promise<void> {
    const ids = new Set(files.flatMap((path) => /^runs\/([^/]+)\/(?:run|body)\.json$/.exec(path)?.[1] ?? []))
    for (const id of ids) if (id !== ignoreRunId) await runs.refresh(id)
  }

  function continueRun(run: RunState, directive = false) {
    if (run.status === 'paused') {
      return directive && run.steps.agreement.status === 'done' ? runs.rerunStep(run.id, 'draft') : runs.resume(run.id)
    }
    if (run.status === 'deadlock') {
      return run.waitingForGaps || run.strategy?.conflicts.some(({ answer }) => !answer) ? run : runs.resume(run.id)
    }
    if (run.status === 'analyzed') {
      return run.requirements?.some(({ kind, answer }) => kind !== 'work_authorization' && !answer) ? run : runs.tailor(run.id)
    }
    if (run.status === 'tailoring' || run.status === 'analyzing') return run
    return runs.rerunStep(run.id, run.baselineAts ? 'draft' : run.job ? 'baseline_ats' : 'extract')
  }

  async function executeRunIntent(intent: RunIntent) {
    if (intent.type === 'start_run') return runs.create(intent.jobDescription, intent.applyUrl)
    if (intent.type === 'rerun_step') return runs.rerunStep(intent.runId, intent.step)
    if (intent.type === 'answer_gaps') return runs.answerGaps(intent.runId, intent.keywords)
    if (intent.type === 'pause_run') return runs.pause(intent.runId)
    if (intent.type === 'finish_run') return runs.finish(intent.runId)
    if (intent.type === 'resume_run') return runs.resume(intent.runId)
    if (intent.type === 'send_directive') return continueRun(await runs.directive(intent.runId, intent.text), true)
    return continueRun(await runs.get(intent.runId))
  }

  async function approved(result: ApprovalResult, ignoreRunId?: string): Promise<ApprovalResult> {
    if (result.baseCheck) await writeJsonAtomic(join(workspace.directory, 'resumes', 'last_base_check.json'), result.baseCheck)
    await refreshRuns(result.applied.flatMap((record) => record.appliedDiff?.paths ?? []), ignoreRunId)
    const knobs = result.applied.flatMap(({ action, target, before, after }) =>
      action === 'update_template_knob' && target.startsWith('knob:') && before !== after ? [target.slice(5)] : [])
    if (knobs.length) await runs.invalidateDefaultKnobs(knobs)
    for (const intent of result.intents) {
      try {
        await executeRunIntent(intent)
      } catch (error) {
        result.warnings.push('The approved run action could not start: ' + (error instanceof Error ? error.message : String(error)))
      }
    }
    await pendingChanged()
    await historyChanged(result.sha)
    return result
  }
  const runs = new RunManager(workspace, models, emit, proposals, async (result) => {
    const runId = result.applied[0]?.appliedDiff?.paths[0]?.split('/')[1]
    await approved(result, runId)
  })

  if (info.gitReady) {
    const migrated = await proposals.migrateImports()
    if (migrated.sha || migrated.baseCheck) await approved(migrated)
    const repaired = await repairBaseTemplate(workspace)
    if (repaired) await historyChanged(repaired)
  }

  const importer = new ResumeImporter(workspace, models, proposals)
  return {
    workspace, info, models, modelsDir, proposals, runs, pendingChanged, approved, historyChanged, refreshRuns, executeRunIntent,
    notes: new NotesStore(workspace, models, proposals), chat: new ChatStore(workspace, models, proposals),
    importer, templates: new ResumeTemplates(workspace, models, importer),
    lastBaseCheck: async () => {
      const [saved, base] = await Promise.all([
        readJsonIfExists<BaseCheck>(join(workspace.directory, 'resumes', 'last_base_check.json')), readBaseSelection(workspace)
      ])
      return saved && saved.selection.id === base?.id && saved.selection.version === base.version ? saved : null
    },
    doctor: undefined as Promise<DoctorReport> | undefined,
    lifetime: new AbortController()
  }
}

export type WorkspaceServices = Awaited<ReturnType<typeof construct>>

async function validateWorkspaceDirectory(target: string): Promise<void> {
  const statIfPresent = (path: string) => stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined
    throw error
  })
  if (!(await statIfPresent(target))?.isDirectory()) throw new Error('Select an existing workspace directory.')
  if ((await readdir(target)).length === 0) return
  const markers = await Promise.all(['settings.json', 'profile/profile.json', 'template/resume_template.tex']
    .map((file) => statIfPresent(join(target, file))))
  if (!markers.every((entry) => entry?.isFile())) throw new Error('Select an empty directory or an existing Resumingo workspace.')
}

export async function createServices(directory: string, paths: ServicePaths, config: AppConfig, emit: (event: AppEvent) => void) {
  let current = await construct(directory, paths, emit)
  let switching = false
  return {
    get current() { return current }, paths, emit,
    async setPath(path: string) {
      if (!isAbsolute(path)) throw new Error('Workspace path must be absolute.')
      const target = resolve(path)
      if (target === current.workspace.directory) return current.info
      if (switching) throw new Error('A workspace switch is already in progress.')
      switching = true
      try {
        await validateWorkspaceDirectory(target)
        const next = await construct(target, paths, emit)
        await saveAppConfig(paths.userData, { ...config, workspacePath: target })
        current.lifetime.abort()
        await current.runs.quiesce()
        current = next
        emit({ type: 'workspace:changed', payload: next.info })
        await next.pendingChanged()
        return next.info
      } finally { switching = false }
    }
  }
}

export type MainServices = Awaited<ReturnType<typeof createServices>>

export function deferServices(paths: ServicePaths, emit: (event: AppEvent) => void, workspace?: string) {
  let active: MainServices | undefined
  let opening: Promise<void> | undefined

  function open(): Promise<void> {
    if (active) return Promise.resolve()
    opening ??= (async () => {
      const { directory, config } = await prepareWorkspace(paths.userData, { workspace })
      active = await createServices(directory, paths, config, emit)
    })().finally(() => { opening = undefined })
    return opening
  }

  function opened(): MainServices {
    if (!active) throw new Error('The workspace has not opened.')
    return active
  }

  const services: MainServices = {
    paths, emit, get current() { return opened().current },
    setPath: (path) => opened().setPath(path)
  }
  return { services, open, get current() { return active?.current } }
}
