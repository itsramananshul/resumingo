// Shared contract for every model call. Owned by the orchestrator; agents implement against it.
// Do not change these signatures without coordinating: proposals, import, notes, chat, ATS and the
// pipeline all depend on them.

export type SchemaName =
  | 'job_description'
  | 'ats_report'
  | 'resume_body'
  | 'review'
  | 'revision'
  | 'page_fit'
  | 'resume_import'
  | 'fact_proposals'
  | 'assistant_turn'

export type Role =
  | 'drafter'
  | 'reviewer'
  | 'ats_evaluator'
  | 'job_extractor'
  | 'page_fitter'
  | 'page_fit_verifier'
  | 'importer'
  | 'note_extractor'
  | 'assistant'

export type PromptId =
  | '01_extract_job'
  | '02_ats_evaluate'
  | '03_claude_draft'
  | '04_codex_review'
  | '05_claude_revise'
  | '06_page_fit'
  | '07_import_resume'
  | '08_brain_dump'
  | '09_assistant'

export type AdapterName = 'claude' | 'codex'

export interface ModelRunOptions {
  /** Working directory for the CLI (a run folder or the workspace). The CLI is read only. */
  cwd: string
  /** Default 6 minutes; the assistant role uses 3 minutes. */
  timeoutMs?: number
  /** Aborting kills the whole process tree within 2 seconds. */
  signal?: AbortSignal
  /** Live progress lines (codex stderr, status messages). */
  onLog?: (line: string, stream: 'stdout' | 'stderr' | 'status') => void
  /** Where to write <label>.prompt.md, <label>.raw.txt, <label>.json for this call. */
  logDir?: string
  /** Short file-safe name for the log files, for example "round2_review". */
  label?: string
}

export interface ModelResult<T = unknown> {
  /** Parsed and Ajv validated JSON. */
  json: T
  /** Raw stdout (or the -o file for codex). */
  raw: string
  durationMs: number
  sessionId?: string
  adapter: AdapterName
  promptText: string
}

export interface ModelAdapter {
  readonly name: AdapterName
  run<T = unknown>(promptText: string, schemaName: SchemaName, options: ModelRunOptions): Promise<ModelResult<T>>
}

/** Maps roles to adapters from settings.roles, fills prompt templates, and runs them. */
export interface ModelService {
  adapterFor(role: Role): ModelAdapter
  /**
   * Fills package/prompts/<promptId>.md with vars ({{NAME}} placeholders), appends the optional
   * app appendix, and runs it on the adapter mapped to role.
   */
  runRole<T = unknown>(
    role: Role,
    promptId: PromptId,
    vars: Record<string, string>,
    options: ModelRunOptions & { appendix?: string }
  ): Promise<ModelResult<T>>
}

export class ModelCallError extends Error {
  constructor(
    message: string,
    readonly kind: 'timeout' | 'cancelled' | 'exit' | 'invalid_output' | 'spawn',
    readonly raw?: string
  ) {
    super(message)
    this.name = 'ModelCallError'
  }
}
