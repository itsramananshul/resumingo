import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { NotesStore, chunkNote } from '../src/core/notes'
import { ProposalStore } from '../src/core/proposals'
import type { Proposal } from '../src/shared/types'
import type { Workspace } from '../src/core/workspace'
import { packageDir } from './fixtures'
import { tmpdir } from 'node:os'
import type { ModelResult, ModelService, PromptId, Role } from '../src/core/models/types'
import { runCommand } from '../src/core/process'
import { openWorkspace } from '../src/core/workspace'
import { readJson } from '../src/core/workspace/storage'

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

it('extracts a fact without a made-up metric and lets an answer trigger a second extraction', async () => {
  const { models, calls } = fakeModel('brain_dump.json')
  const store = new ProposalStore(workspace)
  const notes = new NotesStore(workspace, models, store)
  const text = await readFile(join(packageDir, '..', 'mock', 'fixtures', 'brain_dump_note.md'), 'utf8')
  const note = await notes.create('Chrome extension', text)
  expect(await notes.list()).toEqual([note])
  const result = await notes.extract(note.id)
  expect(result.proposals).toHaveLength(1)
  const [proposal] = result.proposals
  expect(proposal.fact?.text).not.toMatch(/\d/)
  expect(proposal.fact?.numbers).toEqual([])
  expect(proposal.origin).toEqual({ type: 'notes', ref: note.id })
  expect(proposal.fact?.source).toMatchObject({ type: 'brain_dump', ref: note.id })
  expect(result.questions.join(' ')).toContain('How many users')
  expect(await workspace.read('profile/profile.json')).toEqual({ facts: [] })
  const answer = await notes.answerQuestion(note.id, result.questions[0], 'I have not measured it yet.')
  expect(answer.proposals.map(({ id }) => id)).toEqual([proposal.id])
  expect(calls[1].vars.NOTE_TEXT).toContain('Q: ' + result.questions[0])
  expect(calls[1].vars.NOTE_TEXT).toContain('A: I have not measured it yet.')
  expect(await readFile(join(workspace.directory, 'notes', note.id + '.extraction.json'), 'utf8')).toContain(proposal.id)
  expect(await notes.save(note.id, { title: 'Extension notes' })).toMatchObject({ title: 'Extension notes', date: note.date })
  await notes.delete(note.id)
  expect(await notes.get(note.id)).toBeUndefined()
  expect(await notes.list()).toEqual([])
})

it('chunks around paragraph boundaries and merges repeated proposals and questions', async () => {
  const fixtureResult = await fixture<{ summary: string; proposals: Proposal[]; questions: string[] }>('brain_dump.json')
  const evidence = fixtureResult.proposals[0].fact!.source.quote
  const text = evidence + '\n\n' + 'x'.repeat(11_913) + '\n\n' + evidence
  const chunks = chunkNote(text)
  expect(chunks).toHaveLength(2)
  expect(chunks.join('')).toBe(text)
  expect(chunks[0].endsWith('\n\n')).toBe(true)
  expect(chunks.every((chunk) => chunk.length <= 12_000)).toBe(true)
  const { models, calls } = fakeModel(() => fixtureResult)
  const notes = new NotesStore(workspace, models)
  const entry = await notes.create('Long entry', text)
  const extracted = await notes.extract(entry.id)
  expect(calls).toHaveLength(2)
  expect(extracted.proposals).toHaveLength(1)
  expect(extracted.questions).toHaveLength(2)
})

it('filters claims whose source quote does not contain the proposed number', async () => {
  const response = await fixture<{ summary: string; proposals: Proposal[]; questions: string[] }>('brain_dump.json')
  const proposal = response.proposals[0]
  proposal.after = proposal.fact!.text + ' It got 700 users.'
  proposal.fact!.text = proposal.after
  const store = new NotesStore(workspace, fakeModel(() => response).models)
  const entry = await store.create('Extension', proposal.fact!.source.quote)
  const result = await store.extract(entry.id)
  expect(result.proposals).toEqual([])
  expect(result.dropped[0].reason).toContain('number')
})

it('persists dropped note proposals and only accepts facts quoted in the note entry', async () => {
  const response = await fixture<{ summary: string; proposals: Proposal[]; questions: string[] }>('brain_dump.json')
  const valid = response.proposals[0]
  const fact = valid.fact!
  const forged = { ...valid, id: 'forged', fact: { ...fact, source: { ...fact.source, type: 'resume' } } }
  const missing = { ...valid, id: 'missing', fact: { ...fact, source: { ...fact.source, quote: 'Missing text.' } } }
  const models = fakeModel(() => ({ ...response, proposals: [valid, forged, missing, { id: 'malformed' }] })).models
  const store = new NotesStore(workspace, models)
  const note = await store.create('Source note', fact.source.quote.replace(/ /g, '\n  '))
  const result = await store.extract(note.id)
  expect(result.proposals).toHaveLength(1)
  expect(result.proposals[0].fact?.source.ref).toBe(note.id)
  expect(result.dropped.map(({ reason }) => reason)).toEqual([
    'Source must be this note entry.', 'Quote not found in this note.', expect.stringContaining('Invalid proposal schema.')
  ])
  expect(await readJson(join(workspace.directory, 'notes', note.id + '.extraction.json'))).toMatchObject({ dropped: result.dropped })
})
