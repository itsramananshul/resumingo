import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadSeed } from '../src/core/import/seed'
import * as appConfig from '../src/core/paths'
import { writeJsonAtomic } from '../src/core/workspace/storage'
import { createHandlers } from '../src/main/handlers'
import { loadLegal } from '../src/main/handlers/legal'
import { createServices, type MainServices } from '../src/main/services'
import type { Proposal } from '../src/shared/types'
import type { AppEvent, IpcChannel } from '../src/shared/ipc'
import { baselineBody, packageDir, templatePath } from './fixtures'

const appRoot = join(packageDir, '..')
const native = { 'dialog:openFile': () => null, 'dialog:saveFile': () => null, 'shell:openPath': () => {} }

describe('main process IPC handlers', () => {
  let directory: string
  let services: MainServices
  let events: AppEvent[]
  let handlers: ReturnType<typeof createHandlers>

  beforeEach(async () => {
    vi.stubEnv('RESUME_TAILOR_MOCK', '1')
    vi.stubEnv('RT_MOCK_SCENARIO', 'normal')
    vi.stubEnv('RT_MOCK_DELAY_MS', '20')
    directory = await mkdtemp(join(tmpdir(), 'rt-ipc-'))
    events = []
    const userData = join(directory, 'user-data')
    const legal = await loadLegal(userData, appRoot)
    await legal.accept({ version: legal.documents.version, agreed: true })
    const config = await appConfig.loadAppConfig(userData)
    services = await createServices(join(directory, 'workspace'), {
      userData, packageDir, mockDir: join(packageDir, '..', 'mock'),
      bundledWhisper: join(packageDir, '..', 'resources', 'whisper', 'cpu', 'whisper-cli.exe'),
      testAudio: join(packageDir, '..', 'resources', 'test-audio', 'update_gpa.wav')
    }, config, (event) => events.push(event))
    handlers = createHandlers(services, native, appRoot, legal)
  })

  async function restart() {
    const { workspace } = services.current
    const paths = services.paths
    await services.current.runs.quiesce()
    const config = await appConfig.loadAppConfig(paths.userData)
    services = await createServices(workspace.directory, { ...paths, mock: true }, config, (event) => events.push(event))
    handlers = createHandlers(services, native, appRoot, await loadLegal(paths.userData, appRoot))
  }

  it('persists every Settings field saved through edit:manual across a service restart', async () => {
    const { workspace } = services.current
    const legacy = {
      roles: { drafter: 'codex', reviewer: 'claude' },
      models: { codex_reasoning_effort: 'high' }
    }
    await writeJsonAtomic(join(workspace.directory, 'settings.json'), legacy)
    await restart()
    expect(services.current.workspace).not.toBe(workspace)
    const initial = await handlers['settings:get'](undefined)
    expect(initial).toMatchObject(legacy)
    expect(initial.roles.assistant).toBe('auto')
    expect(initial.debate.max_rounds).toBe(12)
    expect(JSON.parse(await readFile(join(workspace.directory, 'settings.json'), 'utf8'))).toEqual(initial)

    const edit = (target: string, after: string) => handlers['edit:manual']({ target, after })
    for (const invalid of ['-1', '1.5']) {
      expect((await edit('settings.debate.max_rounds', invalid)).rejectedAsInvalid).toHaveLength(1)
    }
    const preset = Object.fromEntries(Object.keys(initial.roles).map((role) => [role, 'opencode']))
    const values: [string, string | boolean | number][] = [
      ...(['claude', 'codex', 'opencode', 'latexmk', 'pdflatex'] as const)
        .map((name): [string, string] => ['paths.' + name, 'fixture-' + name]),
      ...(['claude_model', 'codex_model', 'opencode_model'] as const)
        .map((name): [string, string] => ['models.' + name, 'fixture-' + name]),
      ['models.codex_reasoning_effort', 'medium'], ['models.research_online', false], ['mock_mode', true],
      ['voice.microphone', 'fixture-device'], ['voice.model', 'base.en'], ['voice.max_recording_minutes', 7],
      ['voice.auto_send', true], ['voice.keep_audio', true],
      ['resume.strictness', 'loose'], ['resume.ats_target', 91], ['debate.pause_on_stall', false],
      ['debate.max_rounds', 0],
      ['layout_knobs.line_spacing.min', 0.85], ['layout_knobs.line_spacing.default', 0.91], ['layout_knobs.line_spacing.max', 0.97],
      ['layout_knobs.bullet_gap_pt.min', -1], ['layout_knobs.bullet_gap_pt.default', 1.1], ['layout_knobs.bullet_gap_pt.max', 2.1],
      ['layout_knobs.entry_gap_pt.min', -6], ['layout_knobs.entry_gap_pt.default', -2], ['layout_knobs.entry_gap_pt.max', 1],
      ['layout_knobs.section_spacing_pt.min', 3], ['layout_knobs.section_spacing_pt.default', 5], ['layout_knobs.section_spacing_pt.max', 9],
      ['layout_knobs.margins_in.left', 0.6], ['layout_knobs.margins_in.right', 0.6],
      ['layout_knobs.margins_in.top', 0.35], ['layout_knobs.margins_in.bottom', 0.35],
      ['layout_knobs.margins_in.min_any', 0.2], ['layout_knobs.margins_in.max_any', 0.8],
      ...Object.keys(initial.roles).map((role): [string, string] => ['roles.' + role, 'claude'])
    ]
    expect((await edit('settings.roles', JSON.stringify(preset))).rejectedAsInvalid).toEqual([])
    expect((await handlers['settings:get'](undefined)).roles).toEqual(preset)
    for (const [key, value] of values) {
      const result = await edit('settings.' + key, JSON.stringify(value))
      expect(result.rejectedAsInvalid, key).toEqual([])
      expect(result.sha, key).toBeTruthy()
    }

    const before = await handlers['rules:get'](undefined)
    for (const check of before.atsChecks.checks) {
      for (const [key, value] of Object.entries({ weight: check.weight + 0.1, threshold: 0.75, visible: check.visible === false })) {
        const target = 'checks.' + check.id + '.' + key
        expect((await edit(target, JSON.stringify(value))).rejectedAsInvalid, target).toEqual([])
      }
    }
    for (const [target, after] of [
      ['ats_rules.md', 'Updated ATS rules.'], ['my_rules.md', 'Updated rules.'],
      ['rules.max_keyword_repeats', '7'], ['style_rules.md', 'Updated style rules.']
    ]) expect((await edit(target, after)).rejectedAsInvalid, target).toEqual([])

    const qrUrl = 'https://example.test/portfolio'
    expect((await edit('template.qr_code_link', JSON.stringify({ url: qrUrl }))).rejectedAsInvalid).toEqual([])
    const expectedTemplate = await handlers['template:get'](undefined)
    expect(expectedTemplate.qrCodeLink).toBe(qrUrl)
    const expectedSettings = await handlers['settings:get'](undefined)
    const expectedRules = await handlers['rules:get'](undefined)
    for (const [key, value] of values) {
      const saved = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], expectedSettings)
      expect(saved, key).toBe(value)
    }
    await restart()
    expect(await handlers['settings:get'](undefined)).toEqual(expectedSettings)
    expect(await handlers['rules:get'](undefined)).toEqual(expectedRules)
    expect(await handlers['template:get'](undefined)).toEqual(expectedTemplate)
  }, 120_000)

  it('migrates pending and stale import changes on startup and records invalid entries in History', async () => {
    await handlers['edit:manual']({ target: 'identity.name', after: 'Current Fixture' })
    const { workspace, proposals } = services.current
    await writeJsonAtomic(join(workspace.directory, 'profile', 'skills.json'),
      { verified: [], comfortable: [], soft: [], never_claim: ['Legacy'] })
    await workspace.git.commit('Set up legacy skills', ['profile/skills.json'])
    const input = { confidence: 'high', questions: [], fact: null, summary: 'Legacy import', reason: 'Fixture' } as const
    const [pending] = await proposals.addProposals({ type: 'seed', ref: 'fixture' }, [{
      ...input, questions: [], action: 'add_skill', target: 'skills.verified', before: null, after: 'Fixture skill'
    }])
    const [matching, invalid] = await proposals.addProposals({ type: 'import', ref: 'resumes/fixture/versions/one' }, [
      { ...input, questions: [], action: 'update_identity', target: 'identity.name', before: null, after: 'Current Fixture' },
      { ...input, questions: [], action: 'add_skill', target: 'skills.never_claim', before: null, after: 'Invalid skill' }
    ])
    await proposals.approveBatch([matching.id])
    expect(await proposals.get(matching.id)).toMatchObject({ status: 'stale' })
    await restart()
    const history = await handlers['proposals:history']({})
    expect(history).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: pending.id, status: 'approved' }),
      expect.objectContaining({ id: matching.id, status: 'already_applied' }),
      expect.objectContaining({ id: invalid.id, status: 'rejected', rejectionReason: expect.stringContaining('Select verified') })
    ]))
    expect(await handlers['proposals:pending'](undefined)).toEqual([])
    const skills = (await handlers['profile:get'](undefined)).skills
    expect(skills).toEqual({ verified: [{ skill: 'Fixture skill', category: '', evidence: [] }], comfortable: [], soft: [] })
    const log = await handlers['history:log']({})
    expect(log[0].message).toContain('Dropped 1 invalid import changes.')
    expect((await handlers['history:show']({ sha: log[0].sha })).map(({ path }) => path)).toEqual([
      'profile/skills.json', 'proposals/import-migration.json'
    ])
    await restart()
    expect(await handlers['history:log']({})).toEqual(log)
  }, 30_000)

  it('executes run actions directly from a mock chat turn and keeps saved edits pending', async () => {
    const { runs, workspace, models } = services.current
    const initial = await runs.create('Job title: Engineer\nCompany: Fixture')
    const state = await runs.cancel(initial.id)
    const body = await baselineBody()
    await writeJsonAtomic(join(workspace.directory, 'runs', state.id, 'run.json'), { ...state, body })
    await writeJsonAtomic(join(workspace.directory, 'runs', state.id, 'body.json'), body)

    const send = (actions: Pick<Proposal, 'action' | 'target' | 'before' | 'after'>[]) => {
      const proposals = actions.map((action, i) => ({ ...action, id: String(i), fact: null,
        summary: action.action, reason: 'Requested', confidence: 'high', questions: [] }))
      vi.spyOn(models, 'runRole').mockResolvedValueOnce({
        json: { message: 'I can make those changes.', proposals, needs_clarification: [] },
        raw: '', durationMs: 0, adapter: 'claude', promptText: ''
      })
      return handlers['chat:send']({ session: 'fixture-actions', text: 'Apply the requested changes.',
        inputMode: 'text', currentScreen: 'run', currentRunId: state.id })
    }
    const target = 'run.' + state.id + '.education.bullets[0]'
    const turn = await send([
      { action: 'pin_bullet', target, before: 'false', after: 'true' },
      { action: 'update_identity', target: 'identity.name', before: null, after: 'Proposed name' }
    ])
    expect(turn?.message.actionResults).toEqual([{ message: 'Pinned the bullet', undo: expect.objectContaining({ action: 'unpin_bullet' }) }])
    expect((await runs.get(state.id)).pinned).toEqual(['education.bullets[0]'])
    expect(await handlers['proposals:pending'](undefined)).toMatchObject([{ action: 'update_identity' }])
    await handlers['chat:undoAction']({ session: 'fixture-actions', messageId: turn!.message.id, index: 0 })
    expect((await runs.get(state.id)).pinned).toEqual([])
    expect((await handlers['chat:messages']({ session: 'fixture-actions' })).at(-1)?.actionResults?.[0].undone).toBe(true)
    await expect(handlers['chat:undoAction']({ session: 'fixture-actions', messageId: turn!.message.id, index: 0 }))
      .rejects.toThrow('cannot be undone')

    const knob = await send([{ action: 'update_template_knob', target: 'run.' + state.id + '.knob:line_spacing', before: null, after: '0.91' }])
    expect(knob?.message.actionResults).toEqual([{ message: 'Updated the run layout setting', undo: expect.objectContaining({ action: 'update_template_knob' }) }])
    expect((await runs.get(state.id)).knobs.line_spacing).toBe(0.91)
    await handlers['chat:undoAction']({ session: 'fixture-actions', messageId: knob!.message.id, index: 0 })
    expect((await runs.get(state.id)).knobs.line_spacing).toBeUndefined()

    const rerun = vi.spyOn(runs, 'rerunStep').mockResolvedValueOnce({ ...state, company: 'Fixture' })
    const restarted = await send([{ action: 'rerun_step', target: 'run.' + state.id + '.step:extract', before: null, after: 'extract' }])
    expect(rerun).toHaveBeenCalledWith(state.id, 'extract')
    expect(restarted?.message.actionResults).toEqual([{ message: 'Restarted the Fixture run from Extract' }])
    expect(restarted?.message.proposalIds).toEqual([])

    const finish = vi.spyOn(runs, 'finish').mockResolvedValue({ ...state, company: 'Fixture', status: 'tailoring' })
    await handlers['runs:finish']({ id: state.id })
    const finished = await send([{ action: 'finish_run', target: 'run.' + state.id, before: null, after: null }])
    expect(finish.mock.calls).toEqual([[state.id], [state.id]])
    expect(finished?.message.actionResults).toEqual([{ message: 'Ending the debate and continuing to export for the Fixture run.' }])
    expect(finished?.message.proposalIds).toEqual([])

    const completed = { ...state, body, status: 'completed' as const, baselineAts: {} }
    await writeJsonAtomic(join(workspace.directory, 'runs', state.id, 'run.json'), completed)
    rerun.mockResolvedValueOnce({ ...state, company: 'Fixture', status: 'tailoring' })
    const directive = 'Shorten the points and fit one page.'
    const directed = await send([{ action: 'send_directive', target: 'run.' + state.id, before: null, after: directive }])
    expect(rerun).toHaveBeenLastCalledWith(state.id, 'draft')
    expect((await runs.get(state.id)).pendingDirective).toBe(directive)
    expect(directed?.message.actionResults).toEqual([{ message: 'Sent the directive to both agents. The Fixture run is continuing.' }])
    expect(directed?.message.proposalIds).toEqual([])

    const qrLink = 'https://example.test/portfolio'
    const historySize = (await handlers['history:log']({})).length
    const qr = await send([{ action: 'set_qr_code', target: 'template.qr_code_link', before: null, after: JSON.stringify({ url: qrLink }) }])
    expect(qr?.message.actionResults).toEqual([{ message: 'Updated the template QR code', undoSha: expect.any(String) }])
    expect(qr?.message.proposalIds).toEqual([])
    expect((await handlers['template:get'](undefined)).qrCodeLink).toBe(qrLink)
    expect((await handlers['history:log']({}))).toHaveLength(historySize + 1)
    await handlers['chat:undoAction']({ session: 'fixture-actions', messageId: qr!.message.id, index: 0 })
    expect((await handlers['template:get'](undefined)).qrCodeLink).toBe('')
  }, 30_000)

  it.each([
    { text: 'Yes, include C# and .NET.', keywords: ['C#', '.NET'], message: 'Selected C#, .NET for this run.' },
    { text: 'Leave them out.', keywords: [], message: 'Left the missing skills out of this run.' }
  ])('answers the missing skills question from chat: $text', async ({ text, keywords, message }) => {
    const { runs, workspace, models } = services.current
    const initial = await runs.create('Job title: Engineer\nCompany: Fixture')
    const state = await runs.cancel(initial.id)
    const gaps = ['C#', '.NET'].map((term) => ({ term, importance: 'required', frequency: 1 }))
    await writeJsonAtomic(join(workspace.directory, 'runs', state.id, 'run.json'), {
      ...state, status: 'deadlock', waitingForGaps: true,
      match: { gaps, rate: 55, best: 60, target: 85, addable: [], title: 'needs_work', weak: [] }
    })
    const model = vi.spyOn(models, 'runRole').mockResolvedValueOnce({
      json: { message: 'I’ll send that answer.', needs_clarification: [], proposals: [{
        id: 'gap-answer', action: 'answer_gaps', target: 'run.' + state.id, before: null, after: JSON.stringify(keywords),
        summary: 'Answer the missing skills question', reason: 'Requested', fact: null, confidence: 'high', questions: []
      }] },
      raw: '', durationMs: 0, adapter: 'claude', promptText: ''
    })
    const turn = await handlers['chat:send']({
      session: 'fixture-gaps', text, inputMode: 'text', currentScreen: 'run', currentRunId: state.id
    })
    expect(JSON.parse(model.mock.calls[0][2].CURRENT_RUN_JSON)).toMatchObject({ id: state.id, waitingForGaps: true, match: { gaps } })
    expect(turn?.message.actionResults).toEqual([{ message }])
    expect(turn?.proposals).toEqual([])
    expect(await handlers['proposals:pending'](undefined)).toEqual([])
    expect(await runs.get(state.id)).toMatchObject({ gapChoices: keywords })
    expect((await runs.get(state.id)).waitingForGaps).toBeUndefined()
    expect(events).toContainEqual({ type: 'run:status', payload: { runId: state.id, status: 'tailoring' } })
    await runs.cancel(state.id)
  })

  it('blocks workspace handlers until the current terms are accepted and prompts again after a version change', async () => {
    const userData = join(directory, 'fresh-user-data')
    const legal = await loadLegal(userData, appRoot)
    const quit = vi.fn()
    const gated = createHandlers(services, native, appRoot, legal, { quit })
    const documents = await gated['app:legal'](undefined)
    expect(documents).toMatchObject({ accepted: false,
      privacyMarkdown: await readFile(join(appRoot, 'PRIVACY.md'), 'utf8'),
      termsMarkdown: await readFile(join(appRoot, 'TERMS.md'), 'utf8') })
    expect(await gated['app:about'](undefined)).toMatchObject({ name: 'Resumingo' })
    await gated['app:quitLegal'](undefined)
    expect(quit).toHaveBeenCalledOnce()
    const publicChannels = ['app:about', 'app:legal', 'app:acceptLegal', 'app:quitLegal']
    for (const channel of Object.keys(gated) as IpcChannel[]) {
      if (!publicChannels.includes(channel)) {
        await expect(gated[channel](undefined as never)).rejects.toThrow('Accept the Privacy Policy and Terms')
      }
    }
    await expect(gated['app:acceptLegal']({ version: 'previous', agreed: true })).rejects.toThrow('current Privacy Policy')
    await expect(gated['app:acceptLegal'](undefined as never)).rejects.toThrow('Confirm that you agree')
    expect(await appConfig.loadAppConfig(userData)).toEqual({})

    const request = { version: documents.version, agreed: true } as const
    let releaseWrite!: () => void
    let startedWriting!: () => void
    const waitForRelease = new Promise<void>((resolve) => { releaseWrite = resolve })
    const writeStarted = new Promise<void>((resolve) => { startedWriting = resolve })
    const save = vi.spyOn(appConfig, 'saveAppConfig').mockImplementationOnce(async () => {
      startedWriting()
      await waitForRelease
      throw new Error('Could not write app settings.')
    })
    const unsuccessful = gated['app:acceptLegal'](request)
    await writeStarted
    try {
      await expect(gated['workspace:get'](undefined)).rejects.toThrow('Accept the Privacy Policy and Terms')
      expect((await gated['app:legal'](undefined)).accepted).toBe(false)
    } finally {
      releaseWrite()
      await expect(unsuccessful).rejects.toThrow('Could not write app settings.')
      save.mockRestore()
    }
    expect(await appConfig.loadAppConfig(userData)).toEqual({})
    await expect(gated['workspace:get'](undefined)).rejects.toThrow('Accept the Privacy Policy and Terms')
    await Promise.all([gated['app:acceptLegal'](request), gated['app:acceptLegal'](request)])
    expect(await gated['workspace:get'](undefined)).toMatchObject({ name: 'workspace' })
    const saved = await appConfig.loadAppConfig(userData)
    expect(saved.legalAcceptance).toEqual({ version: documents.version, acceptedAt: expect.any(String) })
    expect(new Date(saved.legalAcceptance!.acceptedAt).toISOString()).toBe(saved.legalAcceptance!.acceptedAt)
    const reopened = await loadLegal(userData, appRoot)
    expect(reopened.isAccepted()).toBe(true)

    const updated = join(directory, 'updated-documents')
    await mkdir(updated)
    const newVersion = documents.version + '.1'
    await Promise.all([
      writeFile(join(updated, 'PRIVACY.md'), documents.privacyMarkdown.replace(documents.version, newVersion)),
      writeFile(join(updated, 'TERMS.md'), documents.termsMarkdown.replace(documents.version, newVersion))
    ])
    const renewed = createHandlers(services, native, appRoot, await loadLegal(userData, updated))
    expect(await renewed['app:legal'](undefined)).toMatchObject({ version: newVersion, accepted: false })
    await expect(renewed['workspace:get'](undefined)).rejects.toThrow('Accept the Privacy Policy and Terms')
    await renewed['app:acceptLegal']({ version: newVersion, agreed: true })
    expect((await appConfig.loadAppConfig(userData)).legalAcceptance?.version).toBe(newVersion)
  })

  afterEach(async () => {
    await services?.current.runs.quiesce()
    if (directory) await rm(directory, { recursive: true, force: true })
    vi.unstubAllEnvs()
  })

  it('registers every typed channel and restricts PDF file access to workspace and package', async () => {
    const contract = await readFile(join(packageDir, '..', 'src', 'shared', 'ipc.ts'), 'utf8')
    const keys = contract.slice(contract.indexOf('export interface IpcContract'), contract.indexOf('export type IpcChannel'))
    const channels = Array.from(keys.matchAll(/^  '([^']+)':/gm), ([, channel]) => channel)
    expect(Object.keys(handlers).sort()).toEqual(channels.sort())
    const source = templatePath('resume_baseline_reference.pdf')
    const allowed = join(services.current.workspace.directory, 'allowed.pdf')
    const outside = join(directory, 'outside.pdf')
    await Promise.all([copyFile(source, allowed), copyFile(source, outside)])
    expect(Buffer.from(await handlers['pdf:read']({ path: allowed })).subarray(0, 4).toString()).toBe('%PDF')
    expect((await handlers['pdf:read']({ path: source })).byteLength).toBeGreaterThan(0)
    await expect(handlers['pdf:read']({ path: outside })).rejects.toThrow('inside the workspace or app package')
  })

  it('applies manual approvals, emits both events, and undoes the change', async () => {
    const original = (await handlers['rules:get'](undefined)).atsRules
    const result = await handlers['edit:manual']({ target: 'ats_rules.md', after: 'Keep the supplied evidence.' })
    expect(result.sha).toBeTruthy()
    expect((await handlers['rules:get'](undefined)).atsRules).toBe('Keep the supplied evidence.')
    expect(events).toContainEqual({ type: 'proposals:changed', payload: { pendingCount: 0 } })
    expect(events).toContainEqual({ type: 'history:changed', payload: expect.objectContaining({ sha: result.sha, undoable: true }) })
    events.length = 0
    const undone = await handlers['history:undo']({ sha: result.sha! })
    expect((await handlers['rules:get'](undefined)).atsRules).toBe(original)
    expect(events.map(({ type }) => type)).toEqual(['proposals:changed', 'history:changed'])
    expect(events[1].payload).toMatchObject({ sha: undone.sha })
  })

  it('creates a manual fact through IPC with the text as its default source quote', async () => {
    const text = 'Verified 7 cases.'
    const result = await handlers['edit:manual']({ target: 'fact:new', after: text, fact: { section: 'Testing', text } })
    expect(result.rejectedAsInvalid).toEqual([])
    expect(result.applied[0]).toMatchObject({ action: 'add_fact', origin: { type: 'manual' } })
    const fact = (await handlers['profile:get'](undefined)).facts[0]
    expect(fact).toMatchObject({ section: 'Testing', text, numbers: ['7'], sources: [{ type: 'manual', quote: text }] })
    await handlers['history:undo']({ sha: result.sha! })
    expect((await handlers['profile:get'](undefined)).facts).toEqual([])
  })

  it('restores archived facts through the profile action and records history without changing evidence', async () => {
    const text = 'Verified 7 cases.'
    await handlers['edit:manual']({ target: 'fact:new', after: text, fact: { section: 'Testing', text } })
    const [before] = (await handlers['profile:get'](undefined)).facts
    await handlers['edit:manual']({ target: 'fact:' + before.id, after: null })
    expect((await handlers['profile:get'](undefined)).facts[0].status).toBe('archived')
    const result = await handlers['profile:restoreFact']({ id: before.id })
    expect(result.sha).toBeTruthy()
    expect(result.applied[0]).toMatchObject({ action: 'restore_fact', status: 'approved' })
    expect((await handlers['profile:get'](undefined)).facts[0]).toMatchObject({ ...before, updated: expect.any(String) })
    await handlers['history:undo']({ sha: result.sha! })
    expect((await handlers['profile:get'](undefined)).facts[0].status).toBe('archived')
  })

  it('validates proposal drafts and refreshes or dismisses applied proposals through IPC', async () => {
    await handlers['edit:manual']({ target: 'identity.name', after: 'Fixture Name' })
    const question = 'Use title case?'
    const [record] = await services.current.proposals.addProposals({ type: 'chat', ref: 'fixture' }, [{
      action: 'update_identity', target: 'identity.name', before: '', after: 'Fixture Name',
      fact: null, summary: 'Review name', reason: 'Fixture source.', confidence: 'high', questions: [question]
    }])
    expect(await handlers['proposals:validate']({ id: record.id })).toMatchObject({ stale: true, current: 'Fixture Name' })
    expect(await handlers['proposals:edit']({ id: record.id, edit: { answer: { question, text: 'Yes' } } }))
      .toMatchObject({ answers: { [question]: 'Yes' } })
    expect(await handlers['proposals:refresh']({ ids: [record.id] })).toMatchObject([{ status: 'already_applied' }])
    expect(await handlers['proposals:validate']({ id: record.id, edit: { after: 'Other Name' } }))
      .toEqual({ ok: true, reasons: [] })
    expect(await handlers['proposals:dismiss']({ id: record.id })).toMatchObject({ dismissedAt: expect.any(String) })
    expect(await handlers['proposals:pending'](undefined)).toEqual([])
  })

  it('stops a mock chat without emitting an error or storing an assistant turn', async () => {
    vi.stubEnv('RT_MOCK_DELAY_MS', '1000')
    const session = 'fixture-stop'
    const sending = handlers['chat:send']({ session, text: 'A fictional message', inputMode: 'text', currentScreen: 'chat' })
    await vi.waitFor(async () => expect(await handlers['chat:messages']({ session })).toHaveLength(1))
    await handlers['chat:cancel']({ session })
    await expect(sending).resolves.toBeNull()
    expect(await handlers['chat:messages']({ session })).toMatchObject([{ role: 'user' }])
    expect(events).toContainEqual(expect.objectContaining({ type: 'chat:status', payload: expect.objectContaining({ state: 'idle' }) }))
    expect(events).not.toContainEqual(expect.objectContaining({ type: 'chat:status', payload: expect.objectContaining({ state: 'error' }) }))
  })

  it('infers the action and reads the current value for every manual editor target', async () => {
    const { workspace } = services.current
    const settings = await workspace.read('settings.json')
    const { checks } = await workspace.read('rules/ats_checks.json')
    const check = checks[0]
    const fact = (await loadSeed(packageDir)).facts[0]
    const skill = { skill: 'Sample skill', evidence: ['Sample evidence'], category: 'Sample category' }
    await workspace.write('profile/profile.json', { facts: [fact] })
    await workspace.write('profile/skills.json', { verified: [skill], comfortable: [], soft: [] })
    const rules = await workspace.read('rules/my_rules.json')
    const identity = await workspace.read('profile/identity.json')
    const factEdit = 'Edited direct fact'
    const cases = [
      ['skill:' + skill.skill, 'comfortable', 'move_skill', 'verified'],
      ['skill:' + skill.skill, 'verified', 'move_skill', 'comfortable'],
      ['fact:' + fact.id, factEdit, 'update_fact', fact.text],
      ['fact:' + fact.id, null, 'archive_fact', factEdit],
      ['settings.voice.auto_send', 'true', 'update_setting', JSON.stringify(settings.voice.auto_send)],
      ['rules.max_keyword_repeats', '9', 'update_rule', JSON.stringify(rules.max_keyword_repeats)],
      ['my_rules.md', 'Use supplied facts.', 'update_rule', await workspace.readText('rules/my_rules.md')],
      ['ats_rules.md', 'Check the supplied facts.', 'update_ats_rules', await workspace.readText('rules/ats_rules.md')],
      ['style_rules.md', 'Keep sentences short.', 'update_style_rule', await workspace.readText('rules/style_rules.md')],
      ['checks.' + check.id + '.weight', '2', 'update_check_weight', JSON.stringify(check.weight)],
      ['checks.' + check.id + '.threshold', '1', 'update_check_weight', check.threshold === undefined ? null : JSON.stringify(check.threshold)],
      ['checks.' + check.id + '.visible', 'false', 'update_check_weight', check.visible === undefined ? null : JSON.stringify(check.visible)],
      ['knob:line_spacing', '0.94', 'update_template_knob', JSON.stringify(settings.layout_knobs.line_spacing.default)],
      ['identity.name', 'Fixture name', 'update_identity', identity.name || null]
    ] as const
    for (const [target, after, action, before] of cases) {
      const result = await handlers['edit:manual']({ target, after })
      expect(result.rejectedAsInvalid, target).toEqual([])
      expect(result.applied[0]).toMatchObject({ action, target, before, after })
      if (target === 'skill:' + skill.skill && after === 'comfortable') {
        expect((await workspace.read('profile/skills.json')).comfortable).toEqual([skill])
      }
    }
    expect((await workspace.read('profile/profile.json')).facts[0]).toMatchObject({ text: factEdit, status: 'archived' })
  }, 30_000)

  it('dispatches approved start-run and rerun intents', async () => {
    const definition = { action: 'start_run' as const, target: 'run:new', summary: 'Start a tailoring run', before: null,
      after: JSON.stringify({ jobDescription: 'Job title: Software Development Intern\nCompany: Test Employer' }),
      reason: 'Requested', fact: null, confidence: 'high' as const, questions: [] }
    const [start] = await services.current.proposals.addProposals({ type: 'chat', ref: 'session' }, [definition])
    expect(await handlers['runs:list'](undefined)).toHaveLength(0)
    const approved = await handlers['proposals:approve']({ ids: [start.id] })
    expect(approved.applied).toHaveLength(1)
    expect(approved.warnings).toEqual([])
    const [run] = await handlers['runs:list'](undefined)
    await handlers['runs:cancel']({ id: run.id })
    const [retry] = await services.current.proposals.addProposals({ type: 'chat', ref: 'session' }, [{ ...definition,
      action: 'rerun_step', target: 'run.' + run.id + '.step:extract', after: 'extract' }])
    const result = await handlers['proposals:approve']({ ids: [retry.id] })
    expect(result.warnings).toEqual([])
    expect((await handlers['runs:get']({ id: run.id })).status).toBe('analyzing')
    expect(events.some((event) => event.type === 'run:updated' && event.payload.id === run.id)).toBe(true)
  })

  it('reports applied and blocked bullet edits and restores the body on undo', async () => {
    const workspace = services.current.workspace
    const [seed, body] = await Promise.all([loadSeed(packageDir), baselineBody()])
    await Promise.all([workspace.write('profile/profile.json', { facts: seed.facts }),
      workspace.write('profile/identity.json', seed.identity), workspace.write('profile/skills.json', seed.skills)])
    const initial = await handlers['runs:create']({ jobDescription: 'Job title: Engineer\nCompany: Example' })
    await handlers['runs:cancel']({ id: initial.id })
    const state = await handlers['runs:get']({ id: initial.id })
    const folder = join(workspace.directory, 'runs', initial.id)
    await writeJsonAtomic(join(folder, 'run.json'), { ...state, body, files: [...state.files, 'body.json'] })
    await writeJsonAtomic(join(folder, 'body.json'), body)
    const original = body.experience[0].bullets[0].text
    const text = original.replace(/\.$/, '') + '; used on the platform.'
    const path = 'experience[0].bullets[0]'
    const blocked = await handlers['runs:editBullet']({ id: initial.id, path, text: text + ' 12349876' })
    expect(blocked).toMatchObject({ applied: false, reason: expect.stringContaining('unknown_number') })
    expect(blocked.state.body?.experience[0].bullets[0].text).toBe(original)
    const major = await handlers['runs:editBullet']({ id: initial.id, path, text: text + ' Robust.' })
    expect(major).toMatchObject({ applied: false, reason: expect.stringContaining('banned_phrase') })
    const { state: edited, applied } = await handlers['runs:editBullet']({ id: initial.id, path, text })
    expect(applied).toBe(true)
    expect(edited.body?.experience[0].bullets[0].text).toBe(text)
    const latest = (await handlers['history:log']({ limit: 1 }))[0]
    await handlers['history:undo']({ sha: latest.sha })
    expect((await handlers['runs:get']({ id: initial.id })).body?.experience[0].bullets[0].text).toBe(original)
  })

  it('uses the same per-run lint rules for proposal and Diff bullet edits', async () => {
    const { workspace, proposals, runs } = services.current
    const [seed, body] = await Promise.all([loadSeed(packageDir), baselineBody()])
    await Promise.all([workspace.write('profile/profile.json', { facts: seed.facts }),
      workspace.write('profile/identity.json', seed.identity), workspace.write('profile/skills.json', seed.skills)])
    const { id } = await runs.create('Job title: Engineer\nCompany: Fixture')
    const state = await runs.cancel(id)
    const folder = join(workspace.directory, 'runs', id)
    const gapChoices = ['Runtime 918273']
    body.skills[0].items += ', ' + gapChoices[0]
    const graduation = { value: 'May 2099', profile: body.education.date, source: 'user' as const }
    const requirements = [{ kind: 'gpa', current: seed.identity.education.gpa, posting: 'Minimum GPA of 3.95',
      answer: { choice: 'custom', value: '3.95' } }]
    await writeJsonAtomic(join(folder, 'body.json'), body)
    await writeJsonAtomic(join(folder, 'run.json'), {
      ...state, body, options: { ...state.options, strictness: 'strict' }, gapChoices, requirements, graduationOverride: graduation
    })

    const path = 'experience[0].bullets[0]'
    const original = body.experience[0].bullets[0]
    const text = original.text + ' Used Runtime 918273.'
    const [proposal] = await proposals.addProposals({ type: 'chat', ref: 'fixture' }, [{
      action: 'edit_run_bullet', target: 'run.' + id + '.' + path, before: original.text, after: text,
      summary: 'Edit bullet', reason: 'Requested', fact: null, confidence: 'high', questions: []
    }])
    const noFacts = { after: JSON.stringify({ text, facts: [] }) }
    const blocked = await handlers['proposals:validate']({ id: proposal.id, edit: noFacts })
    expect(blocked.reasons).toContainEqual(expect.stringContaining('missing_fact_ids'))
    const direct = await handlers['runs:editBullet']({ id, path, text, facts: [] })
    expect(direct).toMatchObject({ applied: false, reason: expect.stringContaining('missing_fact_ids') })
    expect(await handlers['proposals:validate']({ id: proposal.id })).toMatchObject({ ok: true })
    const approved = await handlers['proposals:approve']({ ids: [proposal.id] })
    expect(approved.rejectedAsInvalid).toEqual([])
    const updated = await runs.get(id)
    expect(updated.body?.experience[0].bullets[0].text).toBe(text)
    expect(updated.body?.education).toMatchObject({ date: graduation.value, degree_line: expect.stringContaining('3.95') })
    expect(updated.lint?.filter(({ severity }) => severity !== 'minor')).toEqual([])
  })

  it('invalidates published run artifacts for approved bullet and knob proposals through IPC', async () => {
    const { workspace, proposals } = services.current
    const [seed, body] = await Promise.all([loadSeed(packageDir), baselineBody()])
    await Promise.all([workspace.write('profile/profile.json', { facts: seed.facts }),
      workspace.write('profile/identity.json', seed.identity), workspace.write('profile/skills.json', seed.skills)])
    const { id } = await handlers['runs:create']({ jobDescription: 'Job title: Engineer\nCompany: Example' })
    const state = await handlers['runs:cancel']({ id })
    const folder = join(workspace.directory, 'runs', id)
    const staleSteps = ['compile', 'layout', 'final_ats', 'export'] as const
    const resetOutputs = async () => {
      const current = await handlers['runs:get']({ id })
      const steps = { ...current.steps }
      for (const step of staleSteps) steps[step] = { status: 'done' }
      await writeJsonAtomic(join(folder, 'run.json'), { ...current, steps, files: [...state.files, 'body.json', 'resume.pdf', 'diff.json'],
        pages: 1, scoreAfter: 51 })
    }
    await writeJsonAtomic(join(folder, 'body.json'), body)
    const definition = { summary: 'Requested run edit', reason: 'User request', fact: null, confidence: 'high' as const, questions: [] }
    const path = 'experience[0].bullets[0]'
    const before = body.experience[0].bullets[0].text
    for (const input of [
      { ...definition, action: 'edit_run_bullet' as const, target: 'run.' + id + '.' + path, before, after: before + ' Used on the platform.' },
      { ...definition, action: 'update_template_knob' as const, target: 'run.' + id + '.knob:line_spacing', before: null, after: '0.94' }
    ]) {
      await resetOutputs()
      const [proposal] = await proposals.addProposals({ type: 'chat', ref: 'edit' }, [input])
      const approved = await handlers['proposals:approve']({ ids: [proposal.id] })
      expect(approved.rejectedAsInvalid).toEqual([])
      const after = await handlers['runs:get']({ id })
      for (const step of staleSteps) expect(after.steps[step].status).toBe('pending')
      expect(after.scoreAfter).toBeNull()
      expect(after.pages).toBeUndefined()
      expect(await handlers['runs:pdfPath']({ id, variant: 'normal' })).toBeNull()
      await expect(handlers['runs:exportTo']({ id, dest: join(directory, 'exports') })).rejects.toThrow('Rebuild')
      expect(events).toContainEqual({ type: 'run:updated', payload: expect.objectContaining({ id, scoreAfter: null }) })
    }
  })

  it('only uploads regular resume files and only switches to empty or existing workspace directories', async () => {
    const file = join(directory, 'not-a-resume.txt')
    const folder = join(directory, 'folder.tex')
    const occupied = join(directory, 'occupied')
    await Promise.all([writeFile(file, 'Unsupported'), mkdir(folder), mkdir(occupied)])
    await writeFile(join(occupied, 'unrelated.txt'), 'Keep this intact')
    await expect(handlers['resumes:upload']({ filePath: file })).rejects.toThrow('Choose a .tex, .pdf or .docx')
    await expect(handlers['resumes:upload']({ filePath: folder })).rejects.toThrow('existing regular resume file')
    await expect(handlers['resumes:upload']({ filePath: join(directory, 'missing.pdf') })).rejects.toThrow('existing regular resume file')
    const previous = services.current.workspace.directory
    await expect(handlers['workspace:setPath']({ path: occupied })).rejects.toThrow('empty directory or an existing')
    await expect(handlers['workspace:setPath']({ path: file })).rejects.toThrow('existing workspace directory')
    await expect(handlers['workspace:setPath']({ path: join(directory, 'missing') })).rejects.toThrow('existing workspace directory')
    expect((await handlers['workspace:setPath']({ path: folder })).path).toBe(folder)
    expect((await handlers['workspace:setPath']({ path: previous })).path).toBe(previous)
    expect((await appConfig.loadAppConfig(services.paths.userData)).legalAcceptance?.version)
      .toBe((await handlers['app:legal'](undefined)).version)
    expect(await readFile(join(occupied, 'unrelated.txt'), 'utf8')).toBe('Keep this intact')
  })

  it('round trips a workspace archive into a new workspace', async () => {
    if (process.platform === 'win32') {
      const path = join(directory, 'shadow-path')
      await mkdir(path)
      await copyFile(process.execPath, join(path, 'tar.exe'))
      vi.stubEnv('PATH', path + ';' + process.env.PATH)
    }
    const original = services.current.workspace.directory
    const note = await handlers['notes:create']({ title: 'Archive example', text: 'A local note.' })
    await writeFile(join(original, 'runs', 'archived.txt'), 'Run record')
    const archive = join(directory, 'workspace.zip')
    expect(await handlers['workspace:exportZip']({ dest: archive })).toEqual({ path: archive })
    const imported = await handlers['workspace:importZip']({ source: archive })
    expect(imported.path).not.toBe(original)
    expect(imported.gitReady).toBe(true)
    expect((await handlers['notes:get']({ id: note.id })).entry.text).toBe('A local note.')
    expect(await readFile(join(imported.path, 'runs', 'archived.txt'), 'utf8')).toBe('Run record')
    expect(events).toContainEqual({ type: 'workspace:changed', payload: imported })
  })
})
