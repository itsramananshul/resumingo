import { join } from 'node:path'
import type { NoteExtraction } from '../../core/notes'
import { safeId } from '../../core/proposals/storage'
import { readJsonIfExists } from '../../core/workspace/storage'
import type { Handlers } from './types'
import type { MainServices, WorkspaceServices } from '../services'

export function noteHandlers(services: MainServices): Pick<Handlers, Extract<keyof Handlers, `notes:${string}`>> {
  const active = new WeakMap<WorkspaceServices, Map<string, AbortController>>()
  async function extract(id: string, question?: { question: string; answer: string }): Promise<NoteExtraction> {
    const current = services.current
    const key = safeId(id).toLowerCase()
    const operations = active.get(current) ?? new Map<string, AbortController>()
    active.set(current, operations)
    if (operations.has(key)) throw new Error('This note is already being extracted.')
    const controller = new AbortController()
    operations.set(key, controller)
    const options = { signal: AbortSignal.any([controller.signal, current.lifetime.signal]),
      onLog: (message: string) => services.emit({ type: 'notes:progress', payload: { id, message } }) }
    try {
      options.onLog('Extracting facts from the note.')
      const result = question ? await current.notes.answerQuestion(id, question.question, question.answer, options) :
        await current.notes.extract(id, options)
      options.onLog('Note extraction is ready for review.')
      await current.pendingChanged()
      return result
    } finally { operations.delete(key) }
  }
  return {
    'notes:list': () => services.current.notes.list(),
    'notes:get': async ({ id }) => {
      const { workspace, notes } = services.current
      const [entry, extraction] = await Promise.all([
        notes.get(id), readJsonIfExists<NoteExtraction>(join(workspace.directory, 'notes', safeId(id) + '.extraction.json'))
      ])
      if (!entry) throw new Error('The note does not exist.')
      return { entry, extraction: extraction ? { ...extraction, dropped: extraction.dropped ?? [] } : null }
    },
    'notes:create': ({ title, text }) => services.current.notes.create(title, text),
    'notes:save': ({ id, title, text }) => services.current.notes.save(id, {
      ...(title === undefined ? {} : { title }), ...(text === undefined ? {} : { text })
    }),
    'notes:delete': async ({ id }) => {
      const current = services.current
      active.get(current)?.get(safeId(id).toLowerCase())?.abort()
      await current.notes.delete(id)
    },
    'notes:extract': ({ id }) => extract(id),
    'notes:answer': ({ id, question, answer }) => extract(id, { question, answer }),
    'notes:cancel': ({ id }) => { active.get(services.current)?.get(safeId(id).toLowerCase())?.abort() }
  }
}
