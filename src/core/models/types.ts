// Shared contract for every model call. Owned by the orchestrator; agents implement against it.
// Do not change these signatures without coordinating: proposals, import, notes, chat, ATS and the
// pipeline all depend on them.

import type { AdapterName } from '../../shared/types'
export type { AdapterName }

export type SchemaName =
  | 'job_description'
  | 'ats_report'
  | 'resume_body'
  | 'review'
  | 'revision'
  | 'rewrite'
  | 'tailoring_strategy'
  | 'job_research'
  | 'page_fit'
  | 'page_fit_rewrite'
  | 'resume_import'
  | 'template_parameters'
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
  | '10_page_fit_verifier'
  | '10_template_from_pdf'
  | '11_tailoring_strategy'
  | '12_job_research'

export interface ModelRunOptions {
  /** Working directory for the CLI (a run folder or the workspace). The CLI is read only. */
  cwd: string
  /** Default 6 minutes; the assistant role uses 3 minutes. */
  timeoutMs?: number
  researchOnline?: boolean
  /** Aborting kills the whole process tree within 2 seconds. */
  signal?: AbortSignal
  /** Live progress lines (CLI stderr and status messages). */
  onLog?: (line: string, stream: 'stdout' | 'stderr' | 'status') => void
  /** Where to write <label>.prompt.md, <label>.raw.txt, <label>.json for this call. */
  logDir?: string
  /** Short file-safe name for the log files, for example "round2_review". */
  label?: string
  /** Return a validation issue for an otherwise schema-valid response to trigger the same retry. */
  validateOutput?: (output: unknown) => string | undefined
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
  canResearch?(role: Role): Promise<boolean>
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
    readonly raw?: string,
    options?: ErrorOptions
  ) {
    super(message, options)
    this.name = 'ModelCallError'
  }
}
