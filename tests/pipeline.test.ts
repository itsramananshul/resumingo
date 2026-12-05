import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { proposeSeedImport, ResumeImporter } from '../src/core/import'
import { loadSeed } from '../src/core/import/seed'
import { approvedBulletLibrary, templateFromResume, versionPath } from '../src/core/import/base'
import { createModelService } from '../src/core/models'
import { RunManager } from '../src/core/pipeline'
import { extractPdf } from '../src/core/pdf'
import { ProposalStore } from '../src/core/proposals'
import { openWorkspace, type Workspace } from '../src/core/workspace'
import { writeAtomic, writeJsonAtomic } from '../src/core/workspace/storage'
import type { AppEvent } from '../src/shared/ipc'
import type { RunState } from '../src/shared/run'
import { baselineBody, latexAvailable, packageDir, templatePath } from './fixtures'

const posting = await readFile(join(packageDir, '..', 'mock', 'fixtures', 'tql_job_description.txt'), 'utf8')
const latex = await latexAvailable('LaTeX tailoring pipeline')

it.skipIf(!latex)('acceptance 4: the next real mock run uses an approved GPA in the draft prompt and lint', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'rt-approved-gpa-'))
  let manager: RunManager | undefined
  vi.stubEnv('RESUME_TAILOR_MOCK', '1')
  vi.stubEnv('RT_MOCK_SCENARIO', 'normal')
  vi.stubEnv('GIT_AUTHOR_NAME', 'Jordan Lee')
  vi.stubEnv('GIT_COMMITTER_NAME', 'Jordan Lee')
  vi.stubEnv('GIT_AUTHOR_EMAIL', 'jordan.lee@example.com')
  vi.stubEnv('GIT_COMMITTER_EMAIL', 'jordan.lee@example.com')
  try {
    const { workspace } = await openWorkspace(directory, packageDir)
    const store = new ProposalStore(workspace)
    const seed = await proposeSeedImport(workspace, store)
    expect(seed.length).toBeGreaterThan(0)
    expect((await store.approveBatch(seed.map(({ id }) => id))).applied).toHaveLength(seed.length)

    const settings = await workspace.read('settings.json')
    const models = createModelService({ workspace, settings, packageDir })
    const importer = new ResumeImporter(workspace, models, store)
    const base = await importer.upload(templatePath('resume_baseline_full.tex'), { name: 'Base' })
    const selection = await importer.proposeBase(base.meta.id, base.version.id)
    expect((await store.approveBatch([selection.id])).baseCheck?.onePage).toBe(true)

    const runs = new RunManager(workspace, models, () => {})
    manager = runs
    const before = (await workspace.read('profile/identity.json')).education.gpa
    expect(before).toBe('3.71')
    const [gpa] = await store.addProposals({ type: 'manual', ref: 'Confirmed cumulative GPA' }, [{
      action: 'update_identity', target: 'identity.education.gpa', before, after: '3.84',
      summary: 'Update cumulative GPA', reason: 'Confirmed cumulative GPA', confidence: 'high', fact: null, questions: []
    }])
    expect((await store.approveBatch([gpa.id])).applied).toHaveLength(1)

    const run = await runs.create(posting)
    const waitFor = (status: RunState['status']) => vi.waitFor(async () => {
      const state = await runs.get(run.id)
      expect(state.error).toBeUndefined()
      expect(state.status).toBe(status)
      return state
    }, { timeout: 45_000, interval: 100 })
    const analyzed = await waitFor('analyzed')
    expect(analyzed.baselineBody?.education.degree_line).toContain('GPA: 3.84')
    expect(analyzed.baselineWarnings).toContainEqual(expect.stringContaining('experience[0].bullets[2]'))
    expect(analyzed.baselineAts?.blockedReasons).toEqual([])
    expect(analyzed.scoreBefore).toBeTypeOf('number')
    await runs.tailor(run.id)
    // The unchanged mock drafts deliberately carry the old GPA.
    const rejected = await waitFor('deadlock')
    expect(rejected.rounds[0].lint).toContainEqual(expect.objectContaining({
      rule: 'gpa_mismatch', severity: 'blocking', detail: 'GPA 3.71 does not match the profile (3.84)'
    }))
    expect(rejected.files).not.toContain('resume_ats_safe.pdf')

    const logs = join(directory, 'runs', run.id, 'logs')
    const draftLog = (await readdir(logs)).find((name) => /draft.*\.prompt\.md$/.test(name))
    expect(draftLog).toBeDefined()
    const prompt = await readFile(join(logs, draftLog!), 'utf8')
    const identity = /^Identity facts \(from the current base resume\):\r?\n([\s\S]+?)\r?\n\s*My Rules:/m.exec(prompt)?.[1]
    expect(JSON.parse(identity!).education.gpa).toBe('3.84')
  } finally {
    await manager?.quiesce()
    await rm(directory, { recursive: true, force: true })
    vi.unstubAllEnvs()
  }
}, 90_000)

describe('mock tailoring pipeline', () => {
  let directory: string
  let manager: RunManager
  let workspace: Workspace
  let events: AppEvent[]

  beforeEach(async () => {
    vi.stubEnv('RESUME_TAILOR_MOCK', '1')
    vi.stubEnv('RT_MOCK_DELAY_MS', '25')
    vi.stubEnv('RT_MOCK_SCENARIO', 'normal')
    directory = await mkdtemp(join(tmpdir(), 'rt-pipeline-'))
    workspace = (await openWorkspace(directory, packageDir)).workspace
    const [seed, body, tex] = await Promise.all([
      loadSeed(packageDir), baselineBody(), readFile(templatePath('resume_baseline_full.tex'), 'utf8')
    ])
    const version = { id: 'v1', name: 'Base', uploaded: new Date().toISOString(), format: 'tex' }
    await Promise.all([
      workspace.write('profile/profile.json', { facts: seed.facts }), workspace.write('profile/identity.json', seed.identity),
      workspace.write('profile/skills.json', seed.skills), workspace.write('profile/bullet_library.json', approvedBulletLibrary(body, { facts: seed.facts })),
      workspace.writeText('template/resume_template.tex', templateFromResume(tex)),
      writeJsonAtomic(join(directory, 'resumes', 'base.json'), { id: 'base', version: 'v1' }),
      writeJsonAtomic(join(directory, versionPath('base', 'v1'), 'import.json'), { base_body: body, version, identity: seed.identity }),
      writeAtomic(join(directory, versionPath('base', 'v1'), 'extracted.txt'), tex)
    ])
    events = []
  })

  async function startManager(jobExtractor: 'claude' | 'codex' = 'claude') {
    const settings = await workspace.read('settings.json')
    settings.roles.job_extractor = jobExtractor
    manager = new RunManager(workspace, createModelService({ workspace, settings, packageDir }), (event) => events.push(event))
  }

  afterEach(async () => {
    await manager?.quiesce()
    if (directory) await rm(directory, { recursive: true, force: true })
    vi.unstubAllEnvs()
  })

  async function wait(id: string, status: RunState['status']) {
    const result = await vi.waitFor(async () => {
      const state = await manager.get(id)
      expect([status, 'failed']).toContain(state.status)
      return state
    }, { timeout: 40_000, interval: 70 })
    if (result.status === 'failed' && status !== 'failed') throw new Error(result.error)
    return result
  }

  async function analyze() {
    await startManager()
    const state = await manager.create(posting, 'https://example.test/apply')
    expect(state.status).toBe('analyzing')
    return wait(state.id, 'analyzed')
  }

  it.skipIf(!latex)('rebuilds all six exports after a bullet edit and retains deterministic TQL eligibility and skills gaps', async () => {
    const initial = await analyze()
    expect(initial.baselineAts?.fit_warning).toContain('Graduation window mismatch')
    expect(initial.baselineAts?.blockedReasons).toEqual([])
    expect(initial.scoreBefore).toBeTypeOf('number')
    await manager.tailor(initial.id)
    const state = await wait(initial.id, 'completed')
    const files = await readdir(join(directory, 'runs', state.id))
    expect(files).toEqual(expect.arrayContaining(['resume.pdf', 'resume_ats_safe.pdf', 'resume.tex', 'extracted_text.txt', 'transcript.md', 'diff.json']))
    expect(state.pages).toBe(1)
    expect((await extractPdf((await manager.pdfPath(state.id, 'ats_safe'))!)).pageCount).toBe(1)
    for (const term of ['C#', '.NET', 'Angular']) {
      expect(state.finalAts?.keywords).toContainEqual(expect.objectContaining({ term, status: 'gap' }))
      expect(await manager.readText(state.id, 'extracted_text.txt')).not.toContain(term)
    }
    expect(state.finalAts?.eligibility).toHaveLength(initial.baselineAts!.eligibility.length)
    const facts = state.body?.experience.flatMap(({ bullets }) => bullets.flatMap((bullet) => bullet.facts))
    expect(facts).toEqual(expect.arrayContaining(['O7', 'O9', 'O23', 'B5']))
    expect((await manager.diff(state.id)).some(({ status }) => status === 'edited')).toBe(true)

    const index = state.body!.experience[0].bullets.findIndex(({ text }) => text.includes('visual editor for sensor validation'))
    expect(index).toBeGreaterThanOrEqual(0)
    const editedPhrase = 'visual tool for sensor validation'
    const text = state.body!.experience[0].bullets[index].text.replace('visual editor for sensor validation', editedPhrase)
    const edit = await manager.editBullet(state.id, 'experience[0].bullets[' + index + ']', text)
    expect(edit.applied, edit.reason).toBe(true)
    for (const step of ['compile', 'layout', 'final_ats', 'export'] as const) expect(edit.state.steps[step].status).toBe('pending')
    expect(edit.state.finalAts).toBeUndefined()
    expect(await manager.pdfPath(state.id, 'normal')).toBeNull()
    await manager.rerunStep(state.id, 'export')
    const rebuilt = await wait(state.id, 'completed')
    const dest = join(directory, 'rebuilt')
    expect((await manager.exportTo(state.id, dest)).files).toHaveLength(6)
    expect(await readFile(join(dest, 'resume.tex'), 'utf8')).toContain(editedPhrase)
    expect(await readFile(join(dest, 'extracted_text.txt'), 'utf8')).toMatch(/visual\s+tool\s+for\s+sensor\s+validation/)
    expect(await readFile(join(dest, 'diff.json'), 'utf8')).toContain(editedPhrase)
    expect((await extractPdf(join(dest, 'resume.pdf'))).text).toMatch(/visual\s+tool\s+for\s+sensor\s+validation/)
    expect((await extractPdf(join(dest, 'resume_ats_safe.pdf'))).text).toMatch(/visual\s+tool\s+for\s+sensor\s+validation/)
    expect(await readFile(join(dest, 'transcript.md'), 'utf8')).toContain('#')
    expect(rebuilt.steps.final_ats.status).toBe('done')
    expect((await readdir(join(directory, 'runs', state.id, 'logs'))).filter((file) => /^final_ats.*\.prompt\.md$/.test(file))).toHaveLength(2)
  }, 95_000)

  it.skipIf(!latex)('records a deadlock and completes after a version is selected', async () => {
    vi.stubEnv('RT_MOCK_SCENARIO', 'deadlock')
    const { id } = await analyze()
    await manager.tailor(id)
    const state = await wait(id, 'deadlock')
    expect(state.deadlock?.versions).toHaveLength(2)
    expect(state.deadlock?.openIssues).toEqual(expect.arrayContaining([expect.objectContaining({ severity: 'major' })]))
    await manager.pickVersion(id, 0)
    expect((await wait(id, 'completed')).pages).toBe(1)
  }, 60_000)

  it.skipIf(!latex)('fits an initial two page build and uses the final ATS fixture even without REST APIs', async () => {
    vi.stubEnv('RT_MOCK_SCENARIO', 'pagefit')
    const { id } = await analyze()
    await manager.tailor(id)
    const state = await wait(id, 'completed')
    expect(events.some((event) => event.type === 'run:updated' && event.payload.pages === 2)).toBe(true)
    expect(state.pages).toBe(1)
    expect(state.pageFit[0].changes.length).toBeGreaterThan(0)
    expect(state.pageFit[0].pagesAfter).toBe(1)
    expect(state.pageFit[0].verifier?.verdict).toBe('approve')
    expect(await manager.readText(id, 'extracted_text.txt')).not.toContain('REST APIs')
    expect(state.finalAts?.top_changes[0]).toBe('The graduation window cannot be changed; decide whether to apply.')
  }, 60_000)

  it.skipIf(!latex)('pauses at a model boundary, logs the next directive, and preserves a pinned bullet through revision', async () => {
    vi.stubEnv('RT_MOCK_DELAY_MS', '300')
    const { id } = await analyze()
    await manager.tailor(id)
    await vi.waitFor(() => expect(events.some((event) => event.type === 'run:log' && event.payload.text === 'Calling reviewer.')).toBe(true), { timeout: 8_000 })
    const paused = await manager.pause(id)
    const path = 'experience[0].bullets[0]'
    const pinned = paused.body!.experience[0].bullets[0]
    await manager.pin(id, path, true)
    await manager.directive(id, 'Keep the opening bullet in place.')
    expect((await manager.get(id)).status).toBe('paused')
    await manager.resume(id)
    const state = await wait(id, 'completed')
    expect(state.rounds[0].revision?.body.experience[0].bullets[0]).toEqual(pinned)
    const log = await readFile(join(directory, 'runs', id, 'logs', 'round1_revision.prompt.md'), 'utf8')
    expect(log).toContain('User directive (outranks both models)\nKeep the opening bullet in place.')
  }, 60_000)

  it('cancels a model call within two seconds', async () => {
    vi.stubEnv('RT_MOCK_DELAY_MS', '15000')
    await startManager('codex')
    const { id } = await manager.create(posting)
    await vi.waitFor(() => expect(events.some((event) => event.type === 'run:log' && event.payload.stream === 'stderr' &&
      event.payload.text === 'Thinking...')).toBe(true), { timeout: 8_000 })
    const start = Date.now()
    expect((await manager.cancel(id)).status).toBe('cancelled')
    expect(Date.now() - start).toBeLessThan(2_000)
    expect((await manager.get(id)).job).toBeUndefined()
  }, 12_000)
})
