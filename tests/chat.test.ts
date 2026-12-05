import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ChatStore } from '../src/core/chat'
import { ProposalStore } from '../src/core/proposals'
import type { Workspace } from '../src/core/workspace'
import type { ChatMessage, Proposal } from '../src/shared/types'
import { tmpdir } from 'node:os'
import type { ModelResult, ModelService, PromptId, Role } from '../src/core/models/types'
import { runCommand } from '../src/core/process'
import { openWorkspace } from '../src/core/workspace'
import { readJson } from '../src/core/workspace/storage'
import { packageDir } from './fixtures'

async function testWorkspace() {
  const directory = await mkdtemp(join(tmpdir(), 'resume-tailor-approval-'))
  const { workspace, info } = await openWorkspace(directory, packageDir)
  if (!info.gitReady) {
    for (const [key, value] of [['user.name', 'Fixture User'], ['user.email', 'fixture@example.test']]) {
      await runCommand('git', ['config', key, value], { cwd: directory })
    }
    await workspace.git.init()
  }
  return { workspace, cleanup: () => rm(directory, { recursive: true, force: true }) }
}

type ModelOptions = Parameters<ModelService['runRole']>[3]
type ModelCall = { role: Role; promptId: PromptId; vars: Record<string, string>; options: ModelOptions }

function fixture<T>(name: string): Promise<T> {
  return readJson(join(packageDir, '..', 'mock', 'fixtures', name))
}

function fakeModel(makeResult: string | ((call: ModelCall) => unknown)) {
  const calls: ModelCall[] = []
  const models: ModelService = {
    adapterFor() { throw new Error('The test uses runRole.') },
    async runRole<T>(role: Role, promptId: PromptId, vars: Record<string, string>, options: ModelOptions): Promise<ModelResult<T>> {
      const call = { role, promptId, vars, options }
      calls.push(call)
      const json = typeof makeResult === 'string' ? await fixture<T>(makeResult) : await makeResult(call) as T
      return { json, raw: JSON.stringify(json), durationMs: 0, adapter: 'claude', promptText: options.appendix ?? '' }
    }
  }
  return { models, calls }
}

let workspace: Workspace
let cleanup: () => Promise<void>
beforeEach(async () => { ({ workspace, cleanup } = await testWorkspace()) })
afterEach(async () => { await cleanup() })

it('proposes an ATS change, commits on approval and undoes it byte for byte', async () => {
  const { models, calls } = fakeModel('assistant_ats_rule.json')
  const proposals = new ProposalStore(workspace)
  const chat = new ChatStore(workspace, models, proposals)
  const path = join(workspace.directory, 'rules', 'ats_rules.md')
  const original = await readFile(path)
  const [before] = await workspace.git.log()
  const result = await chat.sendMessage('test', 'For testing jobs lead with the test numbers.', 'voice',
    { currentScreen: 'Settings', currentRun: { id: 'fixture' } })
  expect(result.proposals).toHaveLength(1)
  const [proposal] = result.proposals
  expect(proposal).toMatchObject({ action: 'update_ats_rules', status: 'pending', origin: { type: 'chat' } })
  expect((await chat.listMessages('test')).map(({ role, input_mode, proposalIds }) =>
    [role, input_mode, proposalIds])).toEqual([['user', 'voice', []], ['assistant', 'text', [proposal.id]]])
  expect(await readFile(path)).toEqual(original)
  expect((await workspace.git.log())[0].sha).toBe(before.sha)
  expect(calls[0]).toMatchObject({ role: 'assistant', promptId: '09_assistant', options: { timeoutMs: 180_000 },
    vars: { INPUT_MODE: 'voice', CURRENT_SCREEN: 'Settings', CURRENT_RUN_JSON: '{"id":"fixture"}' } })
  expect(calls[0].options.appendix).toContain('fact:new')
  const approved = await proposals.approveBatch([proposal.id])
  expect(await readFile(path, 'utf8')).toContain(proposal.after)
  expect((await workspace.git.log())[0]).toMatchObject({ sha: approved.sha, message: expect.stringContaining('from chat') })
  await proposals.undo(approved.sha!)
  expect(await readFile(path)).toEqual(original)
  expect(await proposals.get(proposal.id)).toMatchObject({ status: 'undone' })
})

it('includes rejection reasons in the next turn and blocks stale approvals', async () => {
  const { models, calls } = fakeModel('assistant_ats_rule.json')
  const store = new ProposalStore(workspace)
  const chat = new ChatStore(workspace, models, store)
  const first = await chat.sendMessage('test', 'Always lead with tests for testing jobs.', 'text', { currentScreen: 'Run' })
  await store.reject(first.proposals[0].id, 'Only apply this to quality engineering roles.')
  const second = await chat.sendMessage('test', 'What about testing jobs now?', 'text', { currentScreen: 'Run' })
  expect(JSON.parse(calls[1].vars.PROPOSAL_HISTORY_JSON)[0]).toMatchObject({
    status: 'rejected', rejectionReason: 'Only apply this to quality engineering roles.'
  })
  expect(JSON.parse(calls[1].vars.CHAT_HISTORY)).toHaveLength(2)
  const applied = await store.approveBatch([second.proposals[0].id])
  expect(applied.sha).toBeTruthy()
  const third = await chat.sendMessage('test', 'Testing jobs use test numbers.', 'text', { currentScreen: 'Run' })
  const stale = await store.approveBatch([third.proposals[0].id])
  expect(stale.rejectedAsInvalid[0]).toMatchObject({ stale: true })
  expect(await store.get(third.proposals[0].id)).toMatchObject({ status: 'stale' })
})

it('cancels an in-flight turn without recording a reply or proposals', async () => {
  let started!: () => void
  const ready = new Promise<void>((resolve) => { started = resolve })
  const { models } = fakeModel(({ options }) => new Promise((_, reject) => {
    options.signal!.addEventListener('abort', () => reject(options.signal!.reason), { once: true })
    started()
  }))
  const chat = new ChatStore(workspace, models)
  const sending = chat.sendMessage('test', 'Cancel this turn.', 'text', { currentScreen: 'Run' })
  const rejected = expect(sending).rejects.toMatchObject({ name: 'AbortError' })
  await ready
  expect(chat.cancel('test')).toBe(true)
  await rejected
  expect((await chat.listMessages('test')).map(({ role }) => role)).toEqual(['user'])
  expect(await chat.proposals.listPending()).toEqual([])
})

it('persists dropped chat proposals and verifies evidence outside the bounded model history', async () => {
  const oldest: ChatMessage = { id: 'oldest', role: 'user', input_mode: 'text', text: 'Built a\n  reporting tool.',
    ts: '', proposalIds: [] }
  const previous = [oldest, ...Array.from({ length: 110 }, (_, index) => ({
    ...oldest, id: String(index), text: 'Recent message. ' + 'x'.repeat(200)
  }))]
  await writeFile(join(workspace.directory, 'chat', 'test.jsonl'), previous.map((message) => JSON.stringify(message)).join('\n') + '\n')
  const good: Proposal = { id: 'good', action: 'add_fact', target: 'fact:new', before: null, after: 'Built a reporting tool.',
    summary: 'Report tool', reason: 'User evidence', confidence: 'high', questions: [],
    fact: { id_suggestion: 'F1', section: 'Projects', text: 'Built a reporting tool.', numbers: [],
      source: { type: 'chat', ref: 'forged-ref', quote: 'Built a reporting tool.' } } }
  const forged = { ...good, id: 'forged', fact: { ...good.fact!, source: { ...good.fact!.source, type: 'seed' } } }
  const missing = { ...good, id: 'missing', fact: { ...good.fact!, source: { ...good.fact!.source, quote: 'Never said this.' } } }
  const { models, calls } = fakeModel(() => ({ message: 'Review the proposals.', needs_clarification: [],
    proposals: [good, forged, missing, { id: 'bad schema' }] }))
  const chat = new ChatStore(workspace, models)
  const turn = await chat.sendMessage('test', 'Use my earlier message.', 'text', { currentScreen: 'Profile' })
  expect(JSON.parse(calls[0].vars.CHAT_HISTORY)).toHaveLength(100)
  expect(turn.proposals.map(({ fact }) => fact?.source.ref)).toEqual(['oldest'])
  expect(turn.dropped.map(({ reason }) => reason)).toEqual([
    'Source must be your chat message.', 'Quote not found in your messages.', expect.stringContaining('Invalid proposal schema.')
  ])
  expect((await new ChatStore(workspace, models).listMessages('test')).at(-1)?.dropped).toEqual(turn.dropped)
  expect((await chat.proposals.approveBatch([turn.proposals[0].id])).applied).toHaveLength(1)
  const larger = previous.map((message) => ({ ...message, text: message.text.repeat(4) }))
  await writeFile(join(workspace.directory, 'chat', 'large.jsonl'), larger.map((message) => JSON.stringify(message)).join('\n') + '\n')
  await chat.sendMessage('large', 'Use my earlier message.', 'text', { currentScreen: 'Profile' })
  expect(calls[1].vars.CHAT_HISTORY.length).toBeLessThanOrEqual(40_000)
  expect(JSON.parse(calls[1].vars.CHAT_HISTORY).length).toBeLessThan(100)
})
