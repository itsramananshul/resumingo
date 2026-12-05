import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { modelAdapters, type Settings } from '../../shared/types'
import { fillPrompt } from '../prompts'
import type { Workspace } from '../workspace'
import { waitForModel } from './adapter'
import { ClaudeAdapter } from './claude'
import type { ModelAdapterOptions } from './cli'
import { CodexAdapter } from './codex'
import { OpencodeAdapter } from './opencode'
import { ModelCallError, type AdapterName, type ModelAdapter, type ModelRunOptions, type ModelService,
  type PromptId, type Role, type SchemaName } from './types'

export { ClaudeAdapter, CodexAdapter, OpencodeAdapter }
export type { ModelAdapterOptions, ModelSettings } from './cli'
export * from './types'

export interface ModelServiceOptions extends ModelAdapterOptions {
  workspace: Workspace
}

const promptSchemas: Record<PromptId, SchemaName> = {
  '01_extract_job': 'job_description',
  '02_ats_evaluate': 'ats_report',
  '03_claude_draft': 'rewrite',
  '04_codex_review': 'rewrite',
  '05_claude_revise': 'rewrite',
  '06_page_fit': 'page_fit_rewrite',
  '07_import_resume': 'resume_import',
  '08_brain_dump': 'fact_proposals',
  '09_assistant': 'assistant_turn',
  '10_page_fit_verifier': 'page_fit_rewrite',
  '10_template_from_pdf': 'template_parameters',
  '11_tailoring_strategy': 'tailoring_strategy',
  '12_job_research': 'job_research'
}

function preferredAdapter(role: Role, roles: Settings['roles'], available: readonly AdapterName[]): AdapterName | undefined {
  const configured = roles[role]
  if (configured !== 'auto') return configured
  if (role === 'reviewer' || role === 'page_fit_verifier') {
    const drafter = roles.drafter !== 'auto' && available.includes(roles.drafter) ? roles.drafter : available[0]
    return available.find((name) => name !== drafter) ?? drafter
  }
  return available[0]
}

export function createModelService(options: ModelServiceOptions): ModelService {
  const adapters = { claude: new ClaudeAdapter(options), codex: new CodexAdapter(options), opencode: new OpencodeAdapter(options) }
  const { workspace, settings, packageDir } = options
  const unavailable = new Set<AdapterName>()
  const ready = Promise.all(modelAdapters.map(async (name) => {
    try { await adapters[name].capabilities() }
    catch { unavailable.add(name) }
  }))
  const availableAdapters = (): AdapterName[] => modelAdapters.filter((name) => !unavailable.has(name))
  const draftAdapters = new WeakMap<NonNullable<ModelRunOptions['onLog']>, AdapterName>()
  const loggedSingleAgent = new WeakSet<NonNullable<ModelRunOptions['onLog']>>()

  function adapterFor(role: Role): ModelAdapter {
    return {
      get name() {
        const available = availableAdapters()
        const preferred = preferredAdapter(role, settings.roles, available)
        return preferred && available.includes(preferred) ? preferred : available[0] ?? preferred ?? modelAdapters[0]
      },
      run: <T>(prompt: string, schema: SchemaName, runOptions: ModelRunOptions) => runWithFallback<T>(role, prompt, schema, runOptions)
    }
  }

  async function runWithFallback<T>(role: Role, prompt: string, schema: SchemaName, runOptions: ModelRunOptions) {
    const { signal, onLog } = runOptions
    try { await (signal ? waitForModel(ready, signal) : ready) }
    catch (error) {
      if (signal?.aborted) throw new ModelCallError('Model call cancelled.', 'cancelled')
      throw error
    }

    let previous: AdapterName | undefined
    for (;;) {
      const available = availableAdapters()
      if (!available.length) {
        throw new ModelCallError('No model CLI is available. Install Claude Code, Codex, or OpenCode and check its path in Settings or Doctor.', 'spawn')
      }
      const preferred = preferredAdapter(role, settings.roles, available)
      const name = preferred && available.includes(preferred) ? preferred : available[0]
      const skipped = previous ?? (preferred !== name ? preferred : undefined)
      if (skipped) onLog?.(`Model CLI ${skipped} is unavailable. Using ${name} for ${role.replaceAll('_', ' ')}.`, 'status')
      try {
        const result = await adapters[name].run<T>(prompt, schema, runOptions)
        if (onLog && role === 'drafter') draftAdapters.set(onLog, name)
        if (onLog && role === 'reviewer' && !loggedSingleAgent.has(onLog)) {
          const drafter = draftAdapters.get(onLog) ?? adapterFor('drafter').name
          if (drafter === name) {
            loggedSingleAgent.add(onLog)
            onLog(`Single agent mode: ${name} drafts and reviews`, 'status')
          }
        }
        return result
      } catch (error) {
        const cause = error instanceof ModelCallError ? error.cause as NodeJS.ErrnoException | undefined : undefined
        if (cause?.code !== 'ENOENT' || !cause.syscall?.startsWith('spawn ')) throw error
        unavailable.add(name)
        previous = name
      }
    }
  }

  return {
    adapterFor,
    async canResearch(role) {
      await ready
      return availableAdapters().length > 0 && await adapters[adapterFor(role).name].canResearch()
    },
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
