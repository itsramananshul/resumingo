import { randomUUID } from 'node:crypto'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChatMessage, Proposal, ProposalRecord } from '../../shared/types'
import type { ModelRunOptions, ModelService } from '../models/types'
import { buildPromptContext } from '../prompts'
import { ProposalStore, proposalSchemaErrors, TARGET_FORMATS_APPENDIX, type ProposalInput } from '../proposals'
import { isImmediateChatAction } from '../proposals/actions'
import { containsQuote } from '../proposals/evidence'
import { readJsonLines, safeId } from '../proposals/storage'
import type { Workspace } from '../workspace'

export type { ChatMessage } from '../../shared/types'

interface ModelTurn {
  message: string
  proposals: Proposal[]
  needs_clarification: string[]
}

export interface ChatContext extends Pick<ModelRunOptions, 'signal' | 'onLog'> {
  currentScreen: string
  currentRun?: unknown
  executeAction?: (proposal: ProposalInput, ref: string) => Promise<NonNullable<ChatMessage['actionResults']>[number]>
}

export interface ChatTurn {
  userMessage: ChatMessage
  message: ChatMessage
  proposals: ProposalRecord[]
  needsClarification: string[]
  dropped: { proposal: Proposal; reason: string }[]
}

function factEvidence(proposal: Proposal, history: ChatMessage[]): ProposalInput | string {
  if (!proposal.fact) return ['add_fact', 'update_fact'].includes(proposal.action) ? 'A fact and source quote are required.' : proposal
  if (proposal.fact.source.type !== 'chat') return 'Source must be your chat message.'
  const { quote } = proposal.fact.source
  const message = [...history].reverse().find(({ role, text }) => role === 'user' && containsQuote(text, quote))
  if (!message) return 'Quote not found in your messages.'
  return { ...proposal, fact: { ...proposal.fact, source: { ...proposal.fact.source, ref: message.id } } }
}

function promptHistory(messages: ChatMessage[]): string {
  const history: string[] = []
  let size = 2
  for (const message of messages.slice(-100).reverse()) {
    const serialized = JSON.stringify(message)
    const nextSize = size + serialized.length + (history.length ? 1 : 0)
    if (nextSize > 40_000) break
    history.push(serialized)
    size = nextSize
  }
  return '[' + history.reverse().join(',') + ']'
}

export class ChatStore {
  private readonly active = new Map<string, AbortController>()
  private readonly undoing = new Set<string>()

  constructor(readonly workspace: Workspace, readonly models: ModelService,
    readonly proposals = new ProposalStore(workspace)) {}

  private path(session: string): string {
    return join(this.workspace.directory, 'chat', safeId(session) + '.jsonl')
  }

  async listMessages(session: string): Promise<ChatMessage[]> {
    const messages = await readJsonLines<ChatMessage>(this.path(session))
    return [...new Map(messages.map((message) => [message.id, message])).values()]
  }

  async undoAction(session: string, messageId: string, index: number,
    apply: (result: NonNullable<ChatMessage['actionResults']>[number]) => Promise<void>): Promise<void> {
    const file = this.path(session)
    if (!Number.isSafeInteger(index) || index < 0) throw new Error('Select a chat action.')
    const key = session.toLowerCase() + ':' + messageId + ':' + index
    if (this.undoing.has(key)) throw new Error('This action is already being undone.')
    this.undoing.add(key)
    try {
      const message = (await this.listMessages(session)).find(({ id, role }) => id === messageId && role === 'assistant')
      const result = message?.actionResults?.[index]
      if (!message || !result || result.undone) throw new Error('This action cannot be undone.')
      await apply(result)
      result.undone = true
      await appendFile(file, JSON.stringify(message) + '\n')
    } finally {
      this.undoing.delete(key)
    }
  }

  cancel(session: string): boolean {
    const controller = this.active.get(session.toLowerCase())
    controller?.abort()
    return controller !== undefined
  }

  async sendMessage(session: string, text: string, inputMode: ChatMessage['input_mode'],
    context: ChatContext): Promise<ChatTurn> {
    const file = this.path(session)
    if (!text.trim()) throw new Error('Enter a message to send.')
    const key = session.toLowerCase()
    if (this.active.has(key)) throw new Error('This chat already has a message in progress.')
    const controller = new AbortController()
    const signal = context.signal ? AbortSignal.any([controller.signal, context.signal]) : controller.signal
    this.active.set(key, controller)
    try {
      signal.throwIfAborted()
      const [previous, proposals, vars] = await Promise.all([
        this.listMessages(session), this.proposals.listHistory(20), buildPromptContext(this.workspace)
      ])
      signal.throwIfAborted()
      const userMessage: ChatMessage = {
        id: randomUUID(), role: 'user', input_mode: inputMode, text, ts: new Date().toISOString(), proposalIds: []
      }
      await appendFile(file, JSON.stringify(userMessage) + '\n')
      const { json } = await this.models.runRole<ModelTurn>('assistant', '09_assistant', {
        ...vars, CURRENT_SCREEN: context.currentScreen, CURRENT_RUN_JSON: JSON.stringify(context.currentRun ?? null),
        PROPOSAL_HISTORY_JSON: JSON.stringify(proposals), CHAT_HISTORY: promptHistory(previous),
        INPUT_MODE: inputMode, USER_MESSAGE: text
      }, {
        cwd: this.workspace.directory, timeoutMs: 180_000, signal, onLog: context.onLog,
        appendix: TARGET_FORMATS_APPENDIX + '\n\nStyle Rules\n' + vars.STYLE_RULES +
          '\n\nFixed ATS checks\n' + vars.FIXED_CHECKS_JSON,
        logDir: join(this.workspace.directory, 'chat', 'logs', safeId(session)),
        label: userMessage.id
      })
      signal.throwIfAborted()
      const candidates: ProposalInput[] = []
      const dropped: ChatTurn['dropped'] = []
      const actionResults: NonNullable<ChatMessage['actionResults']> = []
      const evidence = [...previous, userMessage]
      for (const proposal of json.proposals) {
        if (signal.aborted && actionResults.length) break
        const errors = await proposalSchemaErrors(proposal, this.workspace)
        const candidate = errors.length ? 'Invalid proposal schema. ' + errors.join(', ') : factEvidence(proposal, evidence)
        if (typeof candidate === 'string') dropped.push({ proposal: proposal ?? {}, reason: candidate })
        else if (isImmediateChatAction(candidate)) {
          signal.throwIfAborted()
          try {
            if (!context.executeAction) throw new Error('Run controls are unavailable in this chat.')
            actionResults.push(await context.executeAction(candidate, userMessage.id))
          } catch (error) {
            actionResults.push({ message: error instanceof Error ? error.message : String(error) })
          }
        } else candidates.push(candidate)
      }
      if (!actionResults.length) signal.throwIfAborted()
      const records = await this.proposals.addProposals({ type: 'chat', ref: userMessage.id }, candidates)
      const message: ChatMessage = { id: randomUUID(), role: 'assistant', input_mode: 'text', text: json.message,
        ts: new Date().toISOString(), proposalIds: records.map(({ id }) => id), dropped,
        ...(actionResults.length ? { actionResults } : {}) }
      await appendFile(file, JSON.stringify(message) + '\n')
      return { userMessage, message, proposals: records, needsClarification: json.needs_clarification, dropped }
    } finally {
      this.active.delete(key)
    }
  }
}
