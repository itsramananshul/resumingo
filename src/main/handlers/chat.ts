import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { summaryOf } from '../../core/pipeline/support'
import type { ProposalInput } from '../../core/proposals'
import { ModelCallError } from '../../core/models/types'
import type { ChatMessage } from '../../shared/types'
import type { AppEventMap } from '../../shared/ipc'
import type { Handlers } from './types'
import type { MainServices, WorkspaceServices } from '../services'

const stepNames: Record<string, string> = {
  extract: 'Extract', baseline_ats: 'Baseline ATS', draft: 'Draft', review: 'Review', agreement: 'Agreement',
  compile: 'Compile', layout: 'Layout', final_ats: 'Final ATS', export: 'Export'
}

async function executeChatAction(current: WorkspaceServices, proposal: ProposalInput, ref: string): Promise<NonNullable<ChatMessage['actionResults']>[number]> {
  const result = await current.proposals.applyChatAction(ref, proposal)
  const invalid = result.rejectedAsInvalid[0]
  if (invalid) {
    if (invalid.alreadyApplied) return { message: invalid.reasons[0] }
    throw new Error(invalid.reasons.join(' '))
  }
  const [intent] = result.intents
  if (intent) {
    const run = await current.executeRunIntent(intent)
    if (intent.type === 'answer_gaps') {
      return { message: run.gapChoices?.length ? 'Selected ' + run.gapChoices.join(', ') + ' for this run.' :
        'Left the missing skills out of this run.' }
    }
    const label = 'the ' + (run.company || run.title || 'current') + ' run'
    if (intent.type === 'finish_run') return { message: 'Ending the debate and continuing to export for ' + label + '.' }
    const waiting = run.status === 'deadlock' || run.status === 'analyzed'
    const message = intent.type === 'rerun_step' ? 'Restarted ' + label + ' from ' + stepNames[intent.step]
      : intent.type === 'pause_run' ? 'Paused ' + label : intent.type === 'resume_run' ? 'Resumed ' + label
        : intent.type === 'start_run' ? 'Started ' + label
          : intent.type === 'send_directive'
            ? waiting ? 'Saved the directive. Answer the open questions to continue.' :
              'Sent the directive to both agents. The ' + (run.company || run.title || 'current') + ' run is continuing.'
            : waiting ? 'Answer the open questions to continue.' : 'Continued ' + label
    return { message }
  }
  await current.approved(result)
  const { action, target, before, after } = proposal
  if (action === 'set_qr_code') return { message: 'Updated the template QR code', ...(result.sha ? { undoSha: result.sha } : {}) }
  if (action === 'pin_bullet' || action === 'unpin_bullet') {
    const pin = action === 'pin_bullet'
    return { message: pin ? 'Pinned the bullet' : 'Unpinned the bullet',
      undo: { action: pin ? 'unpin_bullet' : 'pin_bullet', target, before: String(pin), after: String(!pin) } }
  }
  return { message: 'Updated the run layout setting', ...(result.sha ? {
    undo: { action, target, before: after === null ? null : JSON.stringify(JSON.parse(after)), after: before }
  } : {}) }
}

export function chatHandlers(services: MainServices): Pick<Handlers, Extract<keyof Handlers, `chat:${string}`>> {
  const active = new Map<string, AbortController>()
  const keyFor = (directory: string, session: string) => directory + ':' + session.toLowerCase()
  return {
    'chat:sessions': async () => {
      const { chat, workspace } = services.current
      const files = await readdir(join(workspace.directory, 'chat'), { withFileTypes: true })
      const sessions = await Promise.all(files.filter((file) => file.isFile() && file.name.endsWith('.jsonl')).map(async ({ name }) => {
        const id = name.slice(0, -6)
        const messages = await chat.listMessages(id)
        const title = messages.find(({ role }) => role === 'user')?.text.trim().replace(/\s+/g, ' ').slice(0, 80) || 'Chat'
        return { id, title, updated: messages.at(-1)?.ts ?? '', messageCount: messages.length }
      }))
      return sessions.sort((a, b) => b.updated.localeCompare(a.updated))
    },
    'chat:messages': ({ session }) => services.current.chat.listMessages(session),
    'chat:send': async ({ session, text, inputMode, currentScreen, currentRunId }) => {
      const current = services.current
      const key = keyFor(current.workspace.directory, session)
      if (active.has(key)) throw new Error('This chat already has a message in progress.')
      if (inputMode !== 'text' && inputMode !== 'voice') throw new Error('Invalid chat input mode.')
      const started = Date.now()
      const status = (state: AppEventMap['chat:status']['state'], message?: string) =>
        services.emit({ type: 'chat:status', payload: { session, state, elapsedMs: Date.now() - started, message } })
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, current.lifetime.signal])
      active.set(key, controller)
      status('thinking')
      const timer = setInterval(() => status('thinking'), 1000)
      try {
        const run = currentRunId ? await current.runs.get(currentRunId) : undefined
        signal.throwIfAborted()
        const currentRun = run && { ...summaryOf(run), job: run.job, body: run.body, pinned: run.pinned,
          options: run.options, knobs: run.knobs, steps: run.steps, issues: run.issues, pendingDirective: run.pendingDirective,
          match: run.match, waitingForGaps: run.waitingForGaps, gapChoices: run.gapChoices }
        const turn = await current.chat.sendMessage(session, text, inputMode, {
          currentScreen, currentRun, signal,
          executeAction: (proposal, ref) => executeChatAction(current, proposal, ref),
          onLog: (text) => services.emit({ type: 'chat:log', payload: { session, text } })
        })
        await current.pendingChanged()
        status('idle')
        return turn
      } catch (error) {
        if ((error instanceof ModelCallError && error.kind === 'cancelled') ||
          (signal.aborted && error === signal.reason)) {
          status('idle')
          return null
        }
        status('error', error instanceof Error ? error.message : String(error))
        throw error
      } finally {
        clearInterval(timer)
        active.delete(key)
      }
    },
    'chat:cancel': ({ session }) => { active.get(keyFor(services.current.workspace.directory, session))?.abort() },
    'chat:undoAction': async ({ session, messageId, index }) => {
      const current = services.current
      await current.chat.undoAction(session, messageId, index, async (result) => {
        if (result.undo) {
          const applied = await current.proposals.applyChatAction(messageId, { ...result.undo, fact: null, confidence: 'high',
            summary: 'Undo ' + result.message.toLowerCase(), reason: 'Requested from chat.', questions: [] })
          if (applied.rejectedAsInvalid.length) throw new Error(applied.rejectedAsInvalid[0].reasons.join(' '))
          await current.approved(applied)
        } else if (result.undoSha) {
          const sha = await current.proposals.undo(result.undoSha)
          await current.historyChanged(sha)
        } else throw new Error('This action cannot be undone.')
      })
    }
  }
}
