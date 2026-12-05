import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadSeed } from '../src/core/import/seed'
import { writeJsonAtomic } from '../src/core/workspace/storage'
import { createHandlers } from '../src/main/handlers'
import { createServices, type MainServices } from '../src/main/services'
import type { AppEvent } from '../src/shared/ipc'
import { baselineBody, packageDir, templatePath } from './fixtures'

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
    services = await createServices(join(directory, 'workspace'), {
      userData: join(directory, 'user-data'), packageDir, mockDir: join(packageDir, '..', 'mock'),
      bundledWhisper: join(packageDir, '..', 'resources', 'whisper', 'cpu', 'whisper-cli.exe'),
      testAudio: join(packageDir, '..', 'resources', 'test-audio', 'update_gpa.wav')
    }, {}, (event) => events.push(event))
    handlers = createHandlers(services, { 'dialog:openFile': () => null, 'dialog:saveFile': () => null, 'shell:openPath': () => {} }, join(packageDir, '..'))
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

  it('infers the action and reads the current value for every manual editor target', async () => {
    const { workspace } = services.current
    const settings = await workspace.read('settings.json')
    const { checks } = await workspace.read('rules/ats_checks.json')
    const check = checks[0]
    const fact = (await loadSeed(packageDir)).facts[0]
    const skill = { skill: 'Sample skill', evidence: ['Sample evidence'], category: 'Sample category' }
    await workspace.write('profile/profile.json', { facts: [fact] })
    await workspace.write('profile/skills.json', { verified: [skill], comfortable: [], never_claim: [], soft: [] })
    const rules = await workspace.read('rules/my_rules.json')
    const identity = await workspace.read('profile/identity.json')
    const factEdit = 'Edited direct fact'
    const cases = [
      ['skill:' + skill.skill, 'comfortable', 'move_skill', 'verified'],
      ['skill:' + skill.skill, 'never_claim', 'move_skill', 'comfortable'],
      ['skill:' + skill.skill, 'verified', 'move_skill', 'never_claim'],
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
