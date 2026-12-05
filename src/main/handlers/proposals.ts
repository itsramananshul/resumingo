import { realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { importSeed } from '../../core/import/seed-proposals'
import type { Handlers } from './types'
import type { MainServices } from '../services'

export function proposalHandlers(services: MainServices): Pick<Handlers,
  'edit:manual' | 'seed:propose' | 'proposals:pending' | 'proposals:history' | 'proposals:validate' | 'proposals:approve' |
  'proposals:reject' | 'proposals:edit' | 'proposals:refresh' | 'proposals:dismiss' | 'proposals:clear' |
  'profile:restoreFact' | 'history:log' | 'history:show' | 'history:undo'> {
  return {
    'edit:manual': async ({ target, after, summary, fact }) => {
      const current = services.current
      return current.approved(await current.proposals.manualEdit(target, after, { summary, newFact: fact }))
    },
    'profile:restoreFact': async ({ id }) => {
      const current = services.current
      return current.approved(await current.proposals.manualEdit('fact:' + id, 'active',
        { action: 'restore_fact', before: 'archived', summary: 'Restore fact ' + id }))
    },
    'seed:propose': async (request) => {
      const current = services.current
      if (request && (!isAbsolute(request.directory) || /^[\\/]{2}/.test(request.directory))) {
        throw new Error('Select a local seed folder.')
      }
      const directory = request === undefined ? undefined : await realpath(request.directory)
      if (directory && /^[\\/]{2}/.test(directory)) throw new Error('Select a local seed folder.')
      return current.approved(await importSeed(current.workspace, current.proposals, directory))
    },
    'proposals:pending': () => services.current.proposals.listPending(),
    'proposals:history': ({ limit }) => services.current.proposals.listHistory(limit),
    'proposals:validate': ({ id, edit }) => services.current.proposals.validatePending(id, edit),
    'proposals:approve': async ({ ids, edits }) => {
      const current = services.current
      return current.approved(await current.proposals.approveBatch(ids, edits))
    },
    'proposals:reject': async ({ id, reason }) => {
      const current = services.current
      const record = await current.proposals.reject(id, reason)
      if (!record) throw new Error('The proposal is not pending.')
      await current.pendingChanged()
      return record
    },
    'proposals:edit': async ({ id, edit }) => {
      const current = services.current
      const record = await current.proposals.editProposal(id, edit)
      if (!record) throw new Error('The proposal is not pending.')
      await current.pendingChanged()
      return record
    },
    'proposals:refresh': async ({ ids }) => {
      const current = services.current
      const records = await current.proposals.refresh(ids)
      if (records.length) await current.pendingChanged()
      return records
    },
    'proposals:dismiss': async ({ id }) => {
      const current = services.current
      const record = await current.proposals.dismiss(id)
      if (!record) throw new Error('This proposal is no longer available to dismiss.')
      await current.pendingChanged()
      return record
    },
    'proposals:clear': async () => {
      const current = services.current
      const records = await current.proposals.clearPending()
      await current.pendingChanged()
      return { cleared: records.length }
    },
    'history:log': ({ limit }) => services.current.workspace.git.log(limit),
    'history:show': ({ sha }) => services.current.workspace.git.showCommit(sha),
    'history:undo': async ({ sha }) => {
      const current = services.current
      const files = await current.workspace.git.showCommit(sha)
      const undoSha = await current.proposals.undo(sha)
      await current.refreshRuns(files.map(({ path }) => path))
      await current.pendingChanged()
      await current.historyChanged(undoSha)
      return { sha: undoSha }
    }
  }
}
