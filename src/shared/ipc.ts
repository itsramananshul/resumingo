// The full typed IPC contract between main and renderer. Owned by the orchestrator.
// Main implements a handler per channel (src/main/handlers/*); the renderer calls window.api.invoke.
// Payload types from src/core are type only imports (erased at build time).
import type { ScoredReport } from '../core/ats/types'
import type { ImportResult, ResumeMeta, StoredResumeImport, BaseCheck } from '../core/import'
import type { NoteEntry, NoteExtraction } from '../core/notes'
import type { ChatTurn } from '../core/chat'
import type { ApprovalResult, ProposalEdit, ProposalValidation } from '../core/proposals'
import type { GitCommit, GitFileDiff } from '../core/workspace/git'
import type { LintViolation } from '../core/lint'
import type { ModelInfo, WhisperModel } from '../core/speech/types'
import type { BulletDiff, GraduationOverride, RequirementChoice, RequirementKind, RunOptions, RunState, RunSummary } from './run'
import type { BuiltInTemplate, TemplateChoice, TemplateDraft, TemplateOptions, TemplatePreview, TemplateResume } from './template'
import type {
  AtsChecks,
  ChatMessage,
  DoctorCheck,
  DoctorReport,
  Fact,
  Identity,
  ProposalRecord,
  ResumeBody,
  ResumeBullet,
  Settings,
  Skills,
  WorkspaceInfo
} from './types'

export interface ProfileData {
  facts: Fact[]
  identity: Identity
  skills: Skills
  bulletLibrary: ResumeBullet[]
}

export interface RulesData {
  myRulesMd: string
  myRulesJson: string
  styleRules: string
  atsRules: string
  atsRulesDefault: string
  atsChecks: AtsChecks
}

export interface ChatSessionInfo {
  id: string
  title: string
  updated: string
  messageCount: number
}

export interface SpeechStatus {
  ready: boolean
  reason?: string
  models: ModelInfo[]
  cliFound: boolean
}

export interface LegalDocuments {
  version: string
  privacyMarkdown: string
  termsMarkdown: string
}

export interface IpcContract {
  'app:about': { request: undefined; response: {
    name: string
    version: string
    licenseText: string
    commercialMarkdown: string
    thirdParty: { name: string; version: string; license: string }[]
  } }
  'app:legal': { request: undefined; response: LegalDocuments & { accepted: boolean } }
  'app:acceptLegal': { request: { version: string; agreed: true }; response: void }
  'app:quitLegal': { request: undefined; response: void }

  // Workspace, settings, files
  'workspace:get': { request: undefined; response: WorkspaceInfo }
  'workspace:setPath': { request: { path: string }; response: WorkspaceInfo }
  'workspace:exportZip': { request: { dest: string }; response: { path: string } }
  'workspace:importZip': { request: { source: string }; response: WorkspaceInfo }
  'dialog:openFile': {
    request: { title?: string; filters?: { name: string; extensions: string[] }[]; directory?: boolean }
    response: string | null
  }
  'dialog:saveFile': { request: { title?: string; defaultPath?: string }; response: string | null }
  'shell:openPath': { request: { path: string }; response: void }
  'settings:get': { request: undefined; response: Settings }
  /** Direct manual edit by the user: applied immediately and committed (origin manual). */
  'edit:manual': { request: { target: string; after: string | null; summary?: string; fact?: { section: string; text: string; quote?: string } }; response: ApprovalResult }
  'rules:get': { request: undefined; response: RulesData }
  'template:get': { request: undefined; response: { tex: string; qrCodeLink: string; lockedRanges: { startLine: number; endLine: number }[] } }
  'template:list': { request: undefined; response: { base?: TemplateResume; choice: TemplateChoice;
    presets: { id: BuiltInTemplate; name: string; description: string; thumbnail: string }[] } }
  'template:generate': { request: { choice: TemplateChoice; target?: TemplateResume; requestId: string }; response: TemplateDraft }
  'template:preview': { request: { id: string; options: TemplateOptions }; response: TemplatePreview }
  'template:save': { request: { id: string; revision: string }; response: { sha: string | null; approval?: ApprovalResult } }

  // Doctor
  'doctor:run': { request: undefined; response: DoctorReport }

  // Profile
  'profile:get': { request: undefined; response: ProfileData }
  'seed:propose': { request: { directory: string } | undefined; response: ApprovalResult }

  // Proposals, history
  'proposals:pending': { request: undefined; response: ProposalRecord[] }
  'proposals:history': { request: { limit?: number }; response: ProposalRecord[] }
  'proposals:validate': { request: { id: string; edit?: ProposalEdit }; response: ProposalValidation }
  'proposals:approve': { request: { ids: string[]; edits?: Record<string, ProposalEdit> }; response: ApprovalResult }
  'proposals:reject': { request: { id: string; reason?: string }; response: ProposalRecord }
  'proposals:edit': { request: { id: string; edit: ProposalEdit }; response: ProposalRecord }
  'proposals:refresh': { request: { ids?: string[] }; response: ProposalRecord[] }
  'proposals:dismiss': { request: { id: string }; response: ProposalRecord }
  'profile:restoreFact': { request: { id: string }; response: ApprovalResult }
  'proposals:clear': { request: undefined; response: { cleared: number } }
  'history:log': { request: { limit?: number }; response: GitCommit[] }
  'history:show': { request: { sha: string }; response: GitFileDiff[] }
  'history:undo': { request: { sha: string }; response: { sha: string } }

  // Resumes
  'resumes:list': { request: undefined; response: ResumeMeta[] }
  'resumes:get': { request: { id: string; version?: string }; response: { meta: ResumeMeta; import?: StoredResumeImport; text: string } }
  'resumes:upload': {
    request: { filePath: string; resumeId?: string; name?: string; isBase?: boolean }
    response: ImportResult
  }
  'resumes:setBase': { request: { id: string; version?: string }; response: ApprovalResult }
  'resumes:dismissQuestions': { request: { id: string; version: string }; response: void }
  'resumes:answer': { request: { id: string; version?: string; question: string; answer: string }; response: ImportResult }
  'resumes:rename': { request: { id: string; name: string }; response: ResumeMeta }
  /** Compiled preview of a resume version (LaTeX compiled, PDF as is); null for DOCX. */
  'resumes:previewPdf': { request: { id: string; version?: string }; response: { pdfPath: string | null; text: string } }
  'resumes:versionDiff': { request: { id: string; from: string; to: string }; response: { unified: string } }
  'resumes:lastBaseCheck': { request: undefined; response: BaseCheck | null }

  // Notes
  'notes:list': { request: undefined; response: NoteEntry[] }
  'notes:get': { request: { id: string }; response: { entry: NoteEntry; extraction: NoteExtraction | null } }
  'notes:create': { request: { title: string; text?: string }; response: NoteEntry }
  'notes:save': { request: { id: string; title?: string; text?: string }; response: NoteEntry }
  'notes:delete': { request: { id: string }; response: void }
  'notes:extract': { request: { id: string }; response: NoteExtraction }
  'notes:answer': { request: { id: string; question: string; answer: string }; response: NoteExtraction }
  'notes:cancel': { request: { id: string }; response: void }

  // Chat
  'chat:sessions': { request: undefined; response: ChatSessionInfo[] }
  'chat:messages': { request: { session: string }; response: ChatMessage[] }
  'chat:send': {
    request: { session: string; text: string; inputMode: 'text' | 'voice'; currentScreen: string; currentRunId?: string }
    response: ChatTurn | null
  }
  'chat:cancel': { request: { session: string }; response: void }
  'chat:undoAction': { request: { session: string; messageId: string; index: number }; response: void }

  // Runs
  'runs:list': { request: undefined; response: RunSummary[] }
  'runs:get': { request: { id: string }; response: RunState }
  /** Creates the run folder and starts Analyze (extract job + baseline ATS). Returns immediately. */
  'runs:create': { request: { jobDescription: string; applyUrl?: string; options?: Partial<RunOptions> }; response: RunState }
  'runs:answerStrategy': { request: { id: string; answers: string[] }; response: RunState }
  'runs:answerGaps': { request: { id: string; keywords: string[] }; response: RunState }
  'runs:tailor': { request: { id: string }; response: RunState }
  'runs:pause': { request: { id: string }; response: RunState }
  'runs:finish': { request: { id: string }; response: RunState }
  'runs:resume': { request: { id: string }; response: RunState }
  'runs:cancel': { request: { id: string }; response: RunState }
  'runs:delete': { request: { id: string }; response: void }
  /** Directive for the next round; outranks both models. On deadlock it also restarts the debate. */
  'runs:directive': { request: { id: string; text: string }; response: RunState }
  /** On deadlock: continue with version index from RunState.deadlock.versions. */
  'runs:pickVersion': { request: { id: string; index: number }; response: RunState }
  'runs:pin': { request: { id: string; path: string; pinned: boolean }; response: RunState }
  'runs:setRequirement': { request: { id: string; kind: RequirementKind; choice: RequirementChoice; value?: string }; response: RunState }
  'runs:acceptLayout': { request: { id: string }; response: RunState }
  'runs:setGraduationOverride': { request: { id: string } & Pick<GraduationOverride, 'enabled' | 'value'>; response: RunState }
  /** Manual bullet edit by the user (applied immediately, linted, recorded). */
  'runs:editBullet': { request: { id: string; path: string; text: string; facts?: string[] }; response: { state: RunState; lint: LintViolation[]; applied: boolean; reason?: string } }
  'runs:rerunStep': { request: { id: string; step: 'compile' | 'layout' | 'final_ats' | 'export' }; response: RunState }
  'runs:diff': { request: { id: string }; response: BulletDiff[] }
  'runs:readText': { request: { id: string; file: string }; response: string }
  'runs:pdfPath': { request: { id: string; variant: 'normal' | 'ats_safe' }; response: string | null }
  'runs:ats': { request: { id: string; which: 'baseline' | 'final' }; response: ScoredReport | null }
  'runs:exportTo': { request: { id: string; dest: string }; response: { files: string[] } }

  // PDF bytes for pdf.js (only paths inside the workspace or the package)
  'pdf:read': { request: { path: string }; response: Uint8Array }

  // Speech (audio never leaves the machine)
  'speech:status': { request: undefined; response: SpeechStatus }
  'speech:installModel': { request: { model: WhisperModel }; response: SpeechStatus }
  'speech:cancelInstall': { request: undefined; response: void }
  /** Starts a session; chunks are 16 kHz mono Float32 samples. */
  'speech:start': { request: undefined; response: { sessionId: string; prompt: string } }
  'speech:chunk': { request: { sessionId: string; samples: Float32Array }; response: void }
  'speech:stop': { request: { sessionId: string }; response: { text: string; durationMs: number } }
  'speech:cancel': { request: { sessionId: string }; response: void }
  /** Doctor: 3 second test transcription of the bundled test WAV. */
  'speech:test': { request: undefined; response: { ok: boolean; text: string; durationMs: number; error?: string } }
}

export type IpcChannel = keyof IpcContract
export type IpcArgs<C extends IpcChannel> = IpcContract[C]['request'] extends undefined
  ? [request?: undefined] : [request: IpcContract[C]['request']]
export type IpcResponse<C extends IpcChannel> = IpcContract[C]['response']

export interface AppEventMap {
  'doctor:check': DoctorCheck
  'run:progress': { runId: string; step: string; message: string; completed?: number; total?: number }
  'run:log': { runId: string; stream: 'stdout' | 'stderr' | 'status'; text: string }
  'run:status': { runId: string; status: RunState['status'] }
  /** Full state after any change; the run workspace re-renders from it. */
  'run:updated': RunState
  'proposals:changed': { pendingCount: number }
  'history:changed': { sha: string; message: string; undoable: boolean }
  'chat:status': { session: string; state: 'thinking' | 'idle' | 'error'; elapsedMs: number; message?: string }
  'chat:log': { session: string; text: string }
  'import:progress': { resumeId?: string; message: string }
  'template:progress': { requestId: string; message: string }
  'notes:progress': { id: string; message: string }
  'speech:partial': { sessionId: string; text: string }
  'speech:installProgress': { model: WhisperModel; received: number; total: number }
  'workspace:changed': WorkspaceInfo
}

export type AppEvent = {
  [E in keyof AppEventMap]: { type: E; payload: AppEventMap[E] }
}[keyof AppEventMap]

export const appEventChannel = 'app:event'

export interface AppApi {
  getPathForFile(file: File): string
  invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResponse<C>>
  subscribe(listener: (event: AppEvent) => void): () => void
}

// Keep ResumeBody referenced for consumers that import it from here.
export type { ResumeBody }
