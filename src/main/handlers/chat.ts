import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { summaryOf } from '../../core/pipeline/support'
import type { AppEventMap } from '../../shared/ipc'
import type { Handlers } from './types'
import type { MainServices } from '../services'

export function chatHandlers(services: MainServices): Pick<Handlers, Extract<keyof Handlers, `chat:${string}`>> {
  const active = new Set<string>()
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
      const key = current.workspace.directory + ':' + session.toLowerCase()
      if (active.has(key)) throw new Error('This chat already has a message in progress.')
      if (inputMode !== 'text' && inputMode !== 'voice') throw new Error('Invalid chat input mode.')
      const started = Date.now()
      const status = (state: AppEventMap['chat:status']['state'], message?: string) =>
        services.emit({ type: 'chat:status', payload: { session, state, elapsedMs: Date.now() - started, message } })
      active.add(key)
      status('thinking')
      const timer = setInterval(() => status('thinking'), 1000)
      try {
        const run = currentRunId ? await current.runs.get(currentRunId) : undefined
        const currentRun = run && { ...summaryOf(run), job: run.job, body: run.body, pinned: run.pinned,
          options: run.options, knobs: run.knobs, steps: run.steps, issues: run.issues }
        const turn = await current.chat.sendMessage(session, text, inputMode, {
          currentScreen, currentRun, signal: current.lifetime.signal,
          onLog: (text) => services.emit({ type: 'chat:log', payload: { session, text } })
        })
        await current.pendingChanged()
        status('idle')
        return turn
      } catch (error) {
        status('error', error instanceof Error ? error.message : String(error))
        throw error
      } finally {
        clearInterval(timer)
        active.delete(key)
      }
    },
    'chat:cancel': ({ session }) => { services.current.chat.cancel(session) }
  }
}
