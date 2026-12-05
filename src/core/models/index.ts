import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fillPrompt } from '../prompts'
import type { Workspace } from '../workspace'
import { ClaudeAdapter } from './claude'
import type { ModelAdapterOptions } from './cli'
import { CodexAdapter } from './codex'
import type { ModelAdapter, ModelRunOptions, ModelService, PromptId, Role, SchemaName } from './types'

export { ClaudeAdapter, CodexAdapter }
export type { ModelAdapterOptions, ModelSettings } from './cli'
export * from './types'

export interface ModelServiceOptions extends ModelAdapterOptions {
  workspace: Workspace
}

const promptSchemas: Record<PromptId, SchemaName> = {
  '01_extract_job': 'job_description',
  '02_ats_evaluate': 'ats_report',
  '03_claude_draft': 'resume_body',
  '04_codex_review': 'review',
  '05_claude_revise': 'revision',
  '06_page_fit': 'page_fit',
  '07_import_resume': 'resume_import',
  '08_brain_dump': 'fact_proposals',
  '09_assistant': 'assistant_turn'
}

export function createModelService(options: ModelServiceOptions): ModelService {
  const adapters = { claude: new ClaudeAdapter(options), codex: new CodexAdapter(options) }
  const { workspace, settings, packageDir } = options
  function adapterFor(role: Role): ModelAdapter {
    const name = settings.roles[role]
    if (name !== 'claude' && name !== 'codex') throw new Error(`Invalid model adapter for ${role}.`)
    return adapters[name]
  }

  return {
    adapterFor,
    async runRole<T = unknown>(role: Role, promptId: PromptId, vars: Record<string, string>,
      runOptions: ModelRunOptions & { appendix?: string }) {
      if (!Object.hasOwn(promptSchemas, promptId)) throw new Error('Unknown model prompt: ' + promptId)
      const { appendix, ...cliOptions } = runOptions
      const template = await readFile(resolve(packageDir, 'prompts', promptId + '.md'), 'utf8')
      return adapterFor(role).run<T>(fillPrompt(template, vars, appendix), promptSchemas[promptId], {
        ...cliOptions,
        cwd: cliOptions.cwd || workspace.directory,
        timeoutMs: cliOptions.timeoutMs ?? (role === 'assistant' ? 3 * 60_000 : undefined)
      })
    }
  }
}
