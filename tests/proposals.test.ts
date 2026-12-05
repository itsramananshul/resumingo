import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { ProposalStore, validate, type ProposalInput } from '../src/core/proposals'
import { lintWorkspace } from '../src/core/lint'
import { ResumeImporter } from '../src/core/import'
import * as latex from '../src/core/latex'
import { readJson, writeAtomic, writeJsonAtomic } from '../src/core/workspace/storage'
import type { Workspace } from '../src/core/workspace'
import type { Proposal, ProposedFact, Skills } from '../src/shared/types'
import { baselineBody, packageDir, templatePath } from './fixtures'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import type { ModelResult, ModelService, PromptId, Role } from '../src/core/models/types'
import { loadSeed } from '../src/core/import/seed'
import { runCommand } from '../src/core/process'
import { openWorkspace } from '../src/core/workspace'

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

async function seedWorkspace(workspace: Workspace): Promise<void> {
  const { facts, skills, identity } = await loadSeed(workspace.packageDir)
  await Promise.all([
    workspace.write('profile/identity.json', identity), workspace.write('profile/profile.json', { facts }),
    workspace.write('profile/skills.json', skills)
  ])
  await workspace.git.commit('Load profile fixture', ['profile/identity.json', 'profile/profile.json', 'profile/skills.json'])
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
let store: ProposalStore

beforeEach(async () => {
  ({ workspace, cleanup } = await testWorkspace())
  store = new ProposalStore(workspace)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await cleanup()
})

function proposal(action: Proposal['action'], target: string, before: string | null, after: string | null,
  fact: ProposedFact | null = null): ProposalInput {
  return { action, target, before, after, fact, confidence: 'high', reason: 'Fixture source.',
    summary: 'Change ' + target, questions: [] }
}

function source(text: string, quote = text, id = 'F1'): ProposedFact {
  return { text, id_suggestion: id, section: 'Fixture', numbers: [],
    source: { type: 'manual', ref: 'source', quote } }
}

async function add(...inputs: ProposalInput[]) {
  return store.addProposals({ type: 'manual', ref: 'test' }, inputs)
}

async function approve(...inputs: ProposalInput[]) {
  const pending = await add(...inputs)
  const result = await store.approveBatch(pending.map(({ id }) => id))
  expect(result.rejectedAsInvalid).toEqual([])
  expect(result.applied).toHaveLength(inputs.length)
  return result
}

async function runFixture(): Promise<{ run: string; file: string }> {
  const run = 'fixture-run'
  const directory = join(workspace.directory, 'runs', run)
  const file = join(directory, 'run.json')
  await Promise.all([
    writeJsonAtomic(file, { preserved: true }),
    baselineBody().then((body) => writeJsonAtomic(join(directory, 'body.json'), body))
  ])
  return { run, file }
}

describe('proposal actions', () => {
  it('accepts missing, null and empty text interchangeably for identity fields', async () => {
    await writeJsonAtomic(join(workspace.directory, 'profile/identity.json'), {
      roles: [], education: { school: null, degree: '' }
    })
    const inputs = [
      proposal('update_identity', 'identity.name', '', 'Fixture User'),
      proposal('update_identity', 'identity.education.school', '', 'Fixture School'),
      proposal('update_identity', 'identity.education.degree', null, 'Fixture Degree'),
      proposal('update_identity', 'identity.contact.email', '', 'fixture@example.test')
    ]
    for (const [index, input] of inputs.entries()) {
      expect(await validate({ ...input, id: 'fixture-' + index }, workspace)).toEqual({ ok: true, reasons: [] })
    }
    await approve(...inputs)
  })

  it('refreshes stale edits without approving them and requires a fresh comparison at approval', async () => {
    const [record] = await store.addProposals({ type: 'chat', ref: 'test' },
      [proposal('update_identity', 'identity.name', 'First Name', 'New Name')])
    const identity = await workspace.read('profile/identity.json')
    await workspace.write('profile/identity.json', { ...identity, name: 'Current Name' })
    expect(await validate(record, workspace)).toMatchObject({ ok: false, stale: true, current: 'Current Name' })
    expect((await store.approveBatch([record.id])).applied).toEqual([])
    expect(await store.listPending()).toMatchObject([{ id: record.id, status: 'stale' }])

    const [refreshed] = await store.refresh([record.id])
    expect(refreshed).toMatchObject({ status: 'pending', before: 'Current Name', after: 'New Name', refreshedAt: expect.any(String) })
    expect((await workspace.read('profile/identity.json')).name).toBe('Current Name')
    const events = (await readFile(join(workspace.directory, 'proposals/history.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
    expect(events.map(({ before }) => before)).toEqual(['First Name', 'First Name', 'Current Name'])

    await workspace.write('profile/identity.json', { ...identity, name: 'CURRENT NAME' })
    expect((await store.approveBatch([record.id])).rejectedAsInvalid).toMatchObject([{ stale: true }])
    expect((await workspace.read('profile/identity.json')).name).toBe('CURRENT NAME')
  })

  it('marks an identical change as already applied and keeps it visible until dismissal', async () => {
    const identity = await workspace.read('profile/identity.json')
    await workspace.write('profile/identity.json', { ...identity, name: 'FIXTURE USER' })
    const [record] = await store.addProposals({ type: 'chat', ref: 'test' },
      [proposal('update_identity', 'identity.name', '', 'FIXTURE USER')])
    expect(await store.refresh()).toMatchObject([{ id: record.id, status: 'already_applied', before: 'FIXTURE USER' }])
    expect(await store.listPending()).toMatchObject([{ id: record.id }])
    expect((await store.approveBatch([record.id])).applied).toEqual([])
    expect(await store.dismiss(record.id)).toMatchObject({ status: 'already_applied', dismissedAt: expect.any(String) })
    expect(await store.listPending()).toEqual([])
  })

  it('does not refresh a missing rule excerpt into an append or replace unrelated text', async () => {
    const current = 'An unrelated rule.\n'
    await workspace.writeText('rules/my_rules.md', current)
    const [record] = await add(proposal('update_rule', 'my_rules.md', 'Missing excerpt', 'Replacement'))
    expect(await validate(record, workspace)).toMatchObject({ stale: true, current, canRefresh: false })
    expect(await store.refresh([record.id])).toEqual([])
    expect((await store.approveBatch([record.id])).applied).toEqual([])
    expect(await workspace.readText('rules/my_rules.md')).toBe(current)
  })

  it('verifies proposal quotes against resolvable resume, note, chat and seed sources', async () => {
    const version = 'resumes/fixture/versions/v1'
    const trueQuote = 'Built a tool.'
    await Promise.all([
      writeAtomic(join(workspace.directory, version, 'extracted.txt'), 'Built a\n  tool.'),
      writeAtomic(join(workspace.directory, 'notes', 'note.md'), '---\ntitle: "Spoofed quote."\ndate: 2026\n---\nBuilt a tool.'),
      writeAtomic(join(workspace.directory, 'chat', 'session.jsonl'),
        JSON.stringify({ id: 'message', role: 'user', text: trueQuote }) + '\n')
    ])
    for (const [type, ref] of [['resume', version], ['brain_dump', 'note'], ['chat', 'message']] as const) {
      const fact = source(trueQuote)
      fact.source = { type, ref, quote: trueQuote }
      const input = { ...proposal('add_fact', 'fact:new', null, trueQuote, fact), id: 'valid' }
      expect(await validate(input, workspace), type).toEqual({ ok: true, reasons: [] })
      const forged = { ...fact, source: { ...fact.source, quote: 'Spoofed quote.' } }
      expect(await validate({ ...input, fact: forged }, workspace), type).toMatchObject({
        ok: false, reasons: [expect.stringContaining('Source quote not found')]
      })
    }
    const fabricated = source(trueQuote)
    fabricated.source = { type: 'seed', ref: 'data/seed/seed_profile.md', quote: 'Spoofed quote.' }
    const input = proposal('add_fact', 'fact:new', null, trueQuote, fabricated)
    expect(await validate({ ...input, id: 'seed' }, workspace)).toMatchObject({
      ok: false, reasons: ['Source quote not found in the seed profile.']
    })
    const [record] = await store.addProposals({ type: 'chat', ref: 'message' }, [input])
    expect((await store.approveBatch([record.id])).rejectedAsInvalid[0].reasons).toEqual(['Source must be your chat message.'])
  })

  it('adds a fact and assigns the next free ID when a prefix is in use', async () => {
    await approve(proposal('add_fact', 'fact:new', null, 'Tested 7 cases.', source('Tested 7 cases.')))
    const result = await approve(proposal('add_fact', 'fact:F1', null, 'Verified 9 cases.', source('Verified 9 cases.')))
    const { facts } = await workspace.read('profile/profile.json')
    expect(facts.map(({ id, numbers }) => [id, numbers])).toEqual([['F1', ['7']], ['F2', ['9']]])
    expect(result.applied[0].appliedDiff?.factId).toBe('F2')
  })

  it('updates a fact and preserves its prior evidence', async () => {
    await approve(proposal('add_fact', 'fact:new', null, 'Tested 7 cases.', source('Tested 7 cases.')))
    await approve(proposal('update_fact', 'fact:F1', 'Tested 7 cases.', 'Tested 8 cases.', source('Tested 8 cases.')))
    const [fact] = (await workspace.read('profile/profile.json')).facts
    expect(fact.text).toBe('Tested 8 cases.')
    expect(fact.sources.map(({ quote }) => quote)).toEqual(['Tested 7 cases.', 'Tested 8 cases.'])
    expect(fact.numbers).toEqual(['8'])
  })

  it('archives an active fact', async () => {
    await approve(proposal('add_fact', 'fact:new', null, 'Tested cases.', source('Tested cases.')))
    await approve(proposal('archive_fact', 'fact:F1', 'Tested cases.', null))
    expect((await workspace.read('profile/profile.json')).facts[0].status).toBe('archived')
  })

  it('updates identity fields and roles and feeds the new GPA to lint', async () => {
    await seedWorkspace(workspace)
    const identity = await workspace.read('profile/identity.json')
    const role = identity.roles[0]
    await approve(proposal('update_identity', 'identity.education.gpa', identity.education.gpa, '3.79'),
      proposal('update_identity', 'identity.roles', null,
        JSON.stringify({ org: 'Fixture Organization', title: 'Engineer', dates: '2027' })),
      proposal('update_identity', 'identity.roles[org=' + role.org + '].dates', role.dates, '2026 to 2027'),
      proposal('update_identity', 'identity.roles[0].dates', '2026 to 2027', role.dates))
    const oldBody = await baselineBody()
    expect((await lintWorkspace(oldBody, workspace)).map(({ rule }) => rule)).toContain('gpa_mismatch')
    oldBody.education.degree_line = oldBody.education.degree_line.replace(identity.education.gpa, '3.79')
    expect((await lintWorkspace(oldBody, workspace)).filter(({ severity }) => severity === 'blocking')).toEqual([])
    expect((await workspace.read('profile/identity.json')).roles.at(-1)?.org).toBe('Fixture Organization')
  })

  it('adds a structured and plain skill', async () => {
    const skill = { skill: 'Fixture Skill', category: 'Dev', evidence: ['F1'] }
    await approve(proposal('add_skill', 'skills.verified', null, JSON.stringify(skill)),
      proposal('add_skill', 'skills.comfortable', null, 'Other Skill'))
    expect(await workspace.read('profile/skills.json')).toMatchObject({
      verified: [skill], comfortable: [{ skill: 'Other Skill', category: '', evidence: [] }]
    })
  })

  it('moves a skill without discarding its evidence', async () => {
    const skill = { skill: 'Fixture Skill', category: 'Dev', evidence: ['F1'] }
    await workspace.write('profile/skills.json', { verified: [skill], comfortable: [], soft: [] })
    await approve(proposal('move_skill', 'skill:Fixture Skill', 'verified', 'comfortable'))
    expect(await workspace.read('profile/skills.json')).toMatchObject({ verified: [], comfortable: [skill] })
  })

  it('removes a skill by its exact name', async () => {
    const skills: Skills = { verified: [], comfortable: [{ skill: 'Fixture Skill', category: '', evidence: [] }], soft: [] }
    await workspace.write('profile/skills.json', skills)
    await workspace.git.commit('Add removable skill fixture', ['profile/skills.json'])
    await approve(proposal('remove_skill', 'skills.comfortable', 'Fixture Skill', null))
    expect((await workspace.read('profile/skills.json')).comfortable).toEqual([])
  })

  it('updates a rule from JSON and replaces an exact markdown excerpt', async () => {
    const prior = await workspace.read('rules/my_rules.json')
    const markdown = await workspace.readText('rules/my_rules.md')
    const before = markdown.split(/\r?\n/).find((line) => line.trim())!
    await approve(proposal('update_rule', 'rules.max_keyword_repeats', JSON.stringify(prior.max_keyword_repeats), '7'),
      proposal('update_rule', 'rules.md', before, 'Fixture heading'))
    expect((await workspace.read('rules/my_rules.json')).max_keyword_repeats).toBe(7)
    expect(await workspace.readText('rules/my_rules.md')).toBe(markdown.replace(before, 'Fixture heading'))
  })

  it('updates the style rules markdown', async () => {
    await approve(proposal('update_style_rule', 'style_rules.md', null, 'Fixture writing guidance.'))
    expect(await workspace.readText('rules/style_rules.md')).toMatch(/Fixture writing guidance\.\r?\n$/)
  })

  it('updates ATS rules and preserves unrelated files', async () => {
    await approve(proposal('update_ats_rules', 'ats_rules.md', null, 'Fixture scoring rule.'))
    expect(await workspace.readText('rules/ats_rules.md')).toMatch(/Fixture scoring rule\.\r?\n$/)
    const [entry] = await workspace.git.log()
    expect((await workspace.git.showCommit(entry.sha)).map(({ path }) => path)).toEqual(['rules/ats_rules.md'])
  })

  it('changes check weight, threshold and visibility without losing the locked fields', async () => {
    const [check] = (await workspace.read('rules/ats_checks.json')).checks
    await approve(proposal('update_check_weight', 'checks.' + check.id + '.weight', JSON.stringify(check.weight), '7'),
      proposal('update_check_weight', 'checks.' + check.id + '.threshold', null, '0.8'),
      proposal('update_check_weight', 'checks.' + check.id + '.visible', null, 'false'))
    expect((await workspace.read('rules/ats_checks.json')).checks[0]).toEqual({
      ...check, weight: 7, threshold: 0.8, visible: false
    })
  })

  it('updates a JSON settings path', async () => {
    const before = await workspace.read('settings.json')
    await approve(proposal('update_setting', 'settings.voice.auto_send', JSON.stringify(before.voice.auto_send), 'true'))
    expect(await workspace.read('settings.json')).toEqual({ ...before, voice: { ...before.voice, auto_send: true } })
    const result = await store.manualEdit('settings.resume.graduation_override', '"Fixture"')
    expect(result.rejectedAsInvalid).toEqual([])
    const reset = await store.manualEdit('settings.resume.graduation_override', 'null')
    expect(reset.rejectedAsInvalid).toEqual([])
  })

  it('edits and lints a run bullet before updating its body', async () => {
    await seedWorkspace(workspace)
    const { run } = await runFixture()
    const body = await baselineBody()
    const before = body.experience[0].bullets[0].text
    const target = 'run.' + run + '.experience[0].bullets[0]'
    const text = 'Designed a distributed computing platform.'
    await approve(proposal('edit_run_bullet', target, before, text))
    const file = join(workspace.directory, 'runs', run, 'body.json')
    expect((await readJson<typeof body>(file)).experience[0].bullets[0].text).toBe(text)
    const [bad] = await add(proposal('edit_run_bullet', target, text, 'Designed 99999 platforms.'))
    const rejected = await store.approveBatch([bad.id])
    expect(rejected.rejectedAsInvalid[0].reasons.join(' ')).toContain('unknown_number')
    expect((await readJson<typeof body>(file)).experience[0].bullets[0].text).toBe(text)
  })

  it('pins a run bullet without altering the body', async () => {
    const { run, file } = await runFixture()
    const result = await approve(proposal('pin_bullet', 'run.' + run + '.education.bullets[0]', 'false', 'true'))
    expect(await readJson(file)).toEqual({ preserved: true, pinned: ['education.bullets[0]'] })
    expect(result.applied[0].appliedDiff?.paths).toEqual(['runs/' + run + '/run.json'])
  })

  it('unpins a run bullet', async () => {
    const { run, file } = await runFixture()
    await approve(proposal('pin_bullet', 'run.' + run + '.education.bullets[0]', null, 'true'))
    await approve(proposal('unpin_bullet', 'run.' + run + '.education.bullets[0]', 'true', 'false'))
    expect(await readJson(file)).toEqual({ preserved: true, pinned: [] })
  })

  it('sets global and run knobs within bounds', async () => {
    const { run, file } = await runFixture()
    const { layout_knobs: knobs } = await workspace.read('settings.json')
    await approve(proposal('update_template_knob', 'knob:line_spacing', JSON.stringify(knobs.line_spacing.default), '0.91'),
      proposal('update_template_knob', 'run.' + run + '.knob:margins_in.left', null, '0.4'))
    expect((await workspace.read('settings.json')).layout_knobs.line_spacing.default).toBe(0.91)
    expect(await readJson(file)).toMatchObject({ knobs: { margins_in: { left: 0.4 } } })
    const [bad] = await add(proposal('update_template_knob', 'knob:line_spacing', '0.91', '0.4'))
    expect((await store.approveBatch([bad.id])).rejectedAsInvalid[0].reasons[0]).toContain('outside')
  })

  it('sets a base, compiles once, and undoes the versioned selection', async () => {
    const importer = new ResumeImporter(workspace, fakeModel('import_resume.json').models, store)
    const compile = vi.spyOn(latex, 'compileLatex')
    const { meta, approval: approved } = await importer.upload(templatePath('resume_baseline_full.tex'), { isBase: true })
    expect(approved.rejectedAsInvalid).toEqual([])
    expect(approved.baseCheck?.selection.id).toBe(meta.id)
    expect(compile).toHaveBeenCalledTimes(1)
    // Existing baseline tests exercise the actual compiler; this action also checks the resulting page count.
    if (approved.baseCheck?.pageCount === null) {
      expect(approved.baseCheck.diagnostics.some((message) => /executable was not found/i.test(message))).toBe(true)
    } else expect(approved.baseCheck).toMatchObject({ onePage: true, pageCount: 1, reusedTemplate: false })
    expect((await importer.get(meta.id))?.is_base).toBe(true)
    expect((await workspace.readText('template/resume_template.tex')).match(/% @knob:/g)).toHaveLength(6)
    expect((await workspace.read('profile/identity.json')).name).toBeTruthy()
    await store.undo(approved.sha!)
    expect((await importer.get(meta.id))?.is_base).toBe(false)
    expect((await workspace.read('profile/identity.json')).name).toBe('')
  }, 120_000)

  it('records a start intent without running the pipeline', async () => {
    const result = await approve(proposal('start_run', 'run:new', null,
      '{"jobDescription":"A testing job","applyUrl":"https://example.test/apply"}'))
    expect(result.intents).toEqual([{ type: 'start_run', jobDescription: 'A testing job', applyUrl: 'https://example.test/apply' }])
    expect(result.sha).toBeNull()
    expect(await store.get(result.applied[0].id)).toMatchObject({ status: 'approved' })
  })

  it('validates and records a rerun intent for an existing run', async () => {
    const { run } = await runFixture()
    const result = await approve(proposal('rerun_step', 'run.' + run + '.step:compile', null, 'compile'))
    expect(result.intents).toEqual([{ type: 'rerun_step', runId: run, step: 'compile' }])
    expect(result.sha).toBeNull()
  })
})

describe('proposal history and validation', () => {
  it('validates the schema, the exact current text, and numeric support', async () => {
    const invalid = { ...proposal('add_fact', 'fact:new', null, 'Tested 12 cases.', source('Tested 12 cases.', 'Tested 2 cases.')), id: 'numeric' }
    expect((await validate(invalid, workspace)).reasons[0]).toContain('12')
    const extra = { ...invalid, unrelated: true }
    expect((await validate(extra, workspace)).reasons[0]).toContain('additional properties')
    const [stale] = await add(proposal('update_identity', 'identity.name', 'Someone', 'New name'))
    const result = await store.approveBatch([stale.id])
    expect(result.rejectedAsInvalid[0]).toMatchObject({ stale: true })
    expect(await store.get(stale.id)).toMatchObject({ status: 'stale' })
  })

  it('records edits, rejection reasons, clearing, and immediate manual approval', async () => {
    const [first, second, third] = await store.addProposals({ type: 'chat', ref: 'test' }, [
      proposal('update_identity', 'identity.name', null, 'First'),
      proposal('update_identity', 'identity.name', null, 'Second'),
      proposal('update_identity', 'identity.name', null, 'Third')])
    const edit = await store.editProposal(first.id, { after: 'Edited' })
    expect(edit?.after).toBe('Edited')
    await store.reject(second.id, 'Wrong source.')
    const batch = await store.approveBatch([first.id])
    expect(batch.applied[0].status).toBe('edited_and_approved')
    expect((await store.clearPending()).map(({ id }) => id)).toEqual([third.id])
    expect(await store.listPending()).toEqual([])
    const result = await store.manualEdit('identity.name', 'Direct')
    expect(result.applied[0]).toMatchObject({ status: 'approved', origin: { type: 'manual' } })
    expect((await workspace.read('profile/identity.json')).name).toBe('Direct')
    expect(await store.get(second.id)).toMatchObject({ rejectionReason: 'Wrong source.' })
  })

  it('guards ordered and concurrent approvals using the current value', async () => {
    const [first, second, third] = await add(proposal('update_identity', 'identity.name', null, 'First'),
      proposal('update_identity', 'identity.name', 'First', 'Second'),
      proposal('update_identity', 'identity.name', 'First', 'Third'))
    const independentStore = new ProposalStore(workspace)
    const [a, b] = await Promise.all([store.approveBatch([first.id, second.id]), independentStore.approveBatch([third.id])])
    expect(a.applied).toHaveLength(2)
    expect(b.rejectedAsInvalid[0]).toMatchObject({ stale: true })
    expect((await workspace.read('profile/identity.json')).name).toBe('Second')
  })
})
