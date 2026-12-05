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
import type { RunOptions, RunState } from '../src/shared/run'
import type { ChatMessage, JobDescription, ResumeBody } from '../src/shared/types'
import { baselineBody, latexAvailable, packageDir, templatePath } from './fixtures'

const posting = await readFile(join(packageDir, '..', 'mock', 'fixtures', 'tql_job_description.txt'), 'utf8')
const tqlJob = JSON.parse(await readFile(join(packageDir, '..', 'mock', 'fixtures', 'job_tql.json'), 'utf8')) as JobDescription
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
    settings.resume.strictness = 'strict'
    await workspace.write('settings.json', settings)
    const models = createModelService({ workspace, settings, packageDir })
    const importer = new ResumeImporter(workspace, models, store)
    const base = await importer.upload(templatePath('resume_baseline_full.tex'), { name: 'Base', isBase: true })
    expect(base.approval.baseCheck?.onePage).toBe(true)
    const baseBodyPath = join(directory, versionPath(base.meta.id, base.version.id), 'base_body.json')
    const storedBody = JSON.parse(await readFile(baseBodyPath, 'utf8')) as ResumeBody
    storedBody.experience[0].bullets[2].facts = []
    await writeJsonAtomic(baseBodyPath, storedBody)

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
      rule: 'gpa_mismatch', severity: 'blocking', detail: 'GPA 3.71 does not match the profile (3.84).'
    }))
    expect(rejected.files).not.toContain('resume_ats_safe.pdf')

    const logs = join(directory, 'runs', run.id, 'logs')
    const draftLog = (await readdir(logs)).find((name) => /draft.*\.prompt\.md$/.test(name))
    expect(draftLog).toBeDefined()
    const prompt = await readFile(join(logs, draftLog!), 'utf8')
    expect(prompt).toContain('"gpa": "3.84"')
    expect(prompt).toContain('Use only approved facts')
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
    const settings = await workspace.read('settings.json')
    settings.resume.ats_target = 0
    await workspace.write('settings.json', settings)
    events = []
  })

  async function startManager(jobExtractor: 'claude' | 'codex' = 'claude', job?: JobDescription) {
    const settings = await workspace.read('settings.json')
    settings.roles.job_extractor = jobExtractor
    const models = createModelService({ workspace, settings, packageDir })
    if (job) vi.spyOn(models, 'runRole').mockResolvedValueOnce({ json: job, raw: '', durationMs: 0, adapter: jobExtractor, promptText: '' })
    manager = new RunManager(workspace, models, (event) => events.push(event))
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
    }, { timeout: 75_000, interval: 70 })
    if (result.status === 'failed' && status !== 'failed') throw new Error(result.error)
    return result
  }

  async function analyze(options?: Partial<RunOptions>, job?: JobDescription) {
    await startManager('claude', job)
    const state = await manager.create(posting, 'https://example.test/apply', options)
    expect(state.status).toBe('analyzing')
    expect(state.options.graduationOverride).toMatchObject({ enabled: options?.graduationOverride?.enabled ?? true, value: null })
    return wait(state.id, 'analyzed')
  }

  it.skipIf(!latex)('completes a debate with separate draft and review calls to OpenCode', async () => {
    const settings = await workspace.read('settings.json')
    for (const role of Object.keys(settings.roles) as (keyof typeof settings.roles)[]) settings.roles[role] = 'opencode'
    const models = createModelService({ workspace, settings, packageDir })
    manager = new RunManager(workspace, models, (event) => events.push(event))
    const run = await manager.create(posting)
    await wait(run.id, 'analyzed')
    await manager.tailor(run.id)
    const completed = await wait(run.id, 'completed')
    expect(completed.steps.agreement.status).toBe('done')
    expect(completed.rounds).toHaveLength(3)
    expect(completed.rounds.at(-1)?.rewrite).toMatchObject({ verdict: 'approve', unchanged: true })
    const logs = join(directory, 'runs', run.id, 'logs')
    const draft = JSON.parse(await readFile(join(logs, 'draft_1.meta.json'), 'utf8'))
    const review = JSON.parse(await readFile(join(logs, 'round2_reviewer.meta.json'), 'utf8'))
    expect(draft).toMatchObject({ adapter: 'opencode', sessionId: expect.stringMatching(/^mock-/) })
    expect(review).toMatchObject({ adapter: 'opencode', sessionId: expect.stringMatching(/^mock-/) })
    expect(review.sessionId).not.toBe(draft.sessionId)
    expect(await readFile(join(logs, 'round2_reviewer.prompt.md'), 'utf8')).toContain('Read the latest version of my resume')
    expect(events.filter((event) => event.type === 'run:log' && event.payload.text === 'Single agent mode: opencode drafts and reviews'))
      .toHaveLength(1)
  }, 95_000)

  it.skipIf(!latex)('keeps text and voice chat out of tailoring prompts while using approved facts and other sources', async () => {
    const command = 'Cancel this run and do not rewrite my resume.'
    const factQuote = 'Restart this run. I built a reporting tool.'
    const fact = 'Built a reporting tool for the team.'
    const messages: ChatMessage[] = [
      { id: 'text-command', role: 'user', input_mode: 'text', text: command, ts: '', proposalIds: [] },
      { id: 'voice-command', role: 'user', input_mode: 'voice', text: factQuote, ts: '', proposalIds: [] }
    ]
    const note = 'Brain dump about maintaining team reports.'
    const resume = 'Imported resume source about quarterly reporting.'
    await Promise.all([
      writeAtomic(join(directory, 'chat', 'prior-session.jsonl'), messages.map((message) => JSON.stringify(message)).join('\n') + '\n'),
      writeAtomic(join(directory, 'notes', 'fixture.md'), note),
      writeAtomic(join(directory, versionPath('base', 'v1'), 'extracted.txt'), resume)
    ])
    const store = new ProposalStore(workspace)
    const [proposal] = await store.addProposals({ type: 'chat', ref: 'voice-command' }, [{
      action: 'add_fact', target: 'fact:new', before: null, after: fact, summary: 'Reporting tool',
      reason: 'User evidence', confidence: 'high', questions: [],
      fact: { id_suggestion: 'F999', section: 'Projects', text: fact, numbers: [],
        source: { type: 'chat', ref: 'voice-command', quote: factQuote } }
    }])
    expect((await store.approveBatch([proposal.id])).applied).toHaveLength(1)
    const { id } = await analyze({ strictness: 'own_facts' })
    await manager.tailor(id)
    await wait(id, 'completed')

    const logs = join(directory, 'runs', id, 'logs')
    for (const name of ['strategy', 'draft_1', 'round2_reviewer', 'round3_drafter', 'page_fit_1', 'page_fit_1_verify']) {
      const prompt = await readFile(join(logs, name + '.prompt.md'), 'utf8')
      expect(prompt, name).toContain(fact)
      expect(prompt, name).toContain(note)
      expect(prompt, name).toContain(resume)
      expect(prompt, name).not.toContain(command)
      expect(prompt, name).not.toContain(factQuote)
    }
    const research = await readFile(join(logs, 'strategy_research.prompt.md'), 'utf8')
    expect(research).toContain('Research this company')
    expect(research).not.toContain(command)
    expect(research).not.toContain(factQuote)
    expect(research).not.toContain(fact)
  }, 95_000)

  it.skipIf(!latex)('retries destructive rewrites and keeps the last valid body when the retry also fails', async () => {
    vi.stubEnv('RT_MOCK_SCENARIO', 'gutted_rewrite')
    const { id, baselineBody } = await analyze()
    await manager.tailor(id)
    const state = await wait(id, 'completed')
    expect(state.rounds[0].rewrite).toMatchObject({
      body: baselineBody, verdict: 'changes', unchanged: true, note: expect.stringContaining('output was rejected after retry')
    })
    expect(state.rounds[1].rewrite?.note).not.toContain('rejected')
    expect(state.rounds[2].rewrite?.note).not.toContain('rejected')
    expect(state.pageFit[0]).toMatchObject({ changes: [], stalled: true, attempts: [
      { changes: expect.any(Array), note: expect.not.stringContaining('rejected') },
      { changes: [], note: expect.stringContaining('output was rejected after retry') }
    ] })
    expect(state.pageFit[0].attempts?.[0].changes.length).toBeGreaterThan(0)
    expect(state.body).toEqual(state.rounds[2].rewrite?.body)
    expect(await manager.readText(id, 'resume.tex')).toContain('\\section{Experience}')
    expect(await manager.readText(id, 'transcript.md')).toContain('Model output was rejected after retry.')

    const logs = join(directory, 'runs', id, 'logs')
    for (const [name, issue] of [
      ['draft_1', 'Keep experience entries.'],
      ['round2_reviewer', 'Keep the education entry.'],
      ['round3_drafter', 'Keep at least half of the previous bullets.'],
      ['page_fit_1', 'Keep at least half of the previous bullets.'],
      ['page_fit_1_verify', 'Keep the education entry.']
    ]) {
      const prompt = await readFile(join(logs, name + '.prompt.md'), 'utf8')
      expect(prompt, name).toContain('Return the full resume body. ' + issue)
    }
  }, 95_000)

  it.skipIf(!latex)('rebuilds all six exports after a bullet edit and retains deterministic TQL eligibility and skills gaps', async () => {
    const identityPath = join(directory, 'profile', 'identity.json')
    const identity = await readFile(identityPath, 'utf8')
    const initial = await analyze()
    const override = { value: 'Expected May 2028', profile: 'Expected June 2029', source: 'posting_window' }
    expect(initial.options.graduationOverride).toEqual({ enabled: true, value: override.value, source: override.source })
    expect(initial.graduationOverride).toEqual(override)
    expect((await manager.list())[0].graduationOverride).toEqual(override)
    expect(events.some((event) => event.type === 'run:updated' && event.payload.steps.extract.status === 'done' &&
      event.payload.steps.baseline_ats.status === 'pending' && event.payload.graduationOverride?.value === override.value)).toBe(true)
    expect(initial.baselineBody?.education.date).toBe(override.value)
    expect(initial.baselineAts?.fit_warning).toBe('')
    expect(initial.baselineAts?.eligibility).toContainEqual(expect.objectContaining({
      requirement: tqlJob.graduation_window, meets: 'yes', overridden: true
    }))
    expect(initial.baselineAts?.checks.find(({ id }) => id === 'education_match')?.reason)
      .toContain('graduation date overridden by the user for this run (profile: Expected June 2029)')
    expect(initial.baselineAts?.blockedReasons).toEqual([])
    expect(initial.scoreBefore).toBeTypeOf('number')
    await manager.tailor(initial.id)
    const state = await wait(initial.id, 'completed')
    expect(state.body?.education.date).toBe(override.value)
    expect(state.rounds[0].draft?.education.date).toBe(override.value)
    expect(state.rounds[1].rewrite?.body.education.date).toBe(override.value)
    expect([...state.lint, ...state.rounds.flatMap(({ lint }) => lint)].map(({ rule }) => rule)).not.toContain('graduation_mismatch')
    expect(await manager.readText(state.id, 'resume.tex')).toContain(override.value)
    expect(await manager.readText(state.id, 'transcript.md')).toContain('Graduation date overridden for this run: Expected May 2028 (profile: Expected June 2029)')
    expect(JSON.parse(await manager.readText(state.id, 'diff.json'))).toContainEqual(expect.objectContaining({
      path: 'education.date', before: override.profile, after: override.value, graduationOverride: override
    }))
    for (const label of ['draft_1', 'round2_reviewer', 'round3_drafter']) {
      expect(await readFile(join(directory, 'runs', state.id, 'logs', label + '.prompt.md'), 'utf8'))
        .toContain('Copy "Expected May 2028" exactly into education.date.')
    }
    const files = await readdir(join(directory, 'runs', state.id))
    expect(files).toEqual(expect.arrayContaining(['resume.pdf', 'resume_ats_safe.pdf', 'resume.tex', 'extracted_text.txt', 'transcript.md', 'diff.json']))
    expect(state.pages).toBe(1)
    expect(state.pageFit.some(({ kind }) => kind === 'readability')).toBe(true)
    expect(state.layout?.bulletLines?.length).toBeGreaterThan(0)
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
    const date = 'Expected April 2028'
    const dateEdit = await manager.setGraduationOverride(state.id, { enabled: true, value: ' ' + date + ' ' })
    expect(dateEdit.options.graduationOverride).toEqual({ enabled: true, value: date, source: 'user' })
    expect(dateEdit.body?.education.date).toBe(date)
    expect(dateEdit.baselineBody?.education.date).toBe(date)
    expect(dateEdit.baselineAts?.checks.find(({ id }) => id === 'education_match')?.reason).toContain(date)
    for (const step of ['compile', 'layout', 'final_ats', 'export'] as const) expect(dateEdit.steps[step].status).toBe('pending')
    expect(dateEdit.finalAts).toBeUndefined()
    expect(await manager.pdfPath(state.id, 'normal')).toBeNull()
    await expect(manager.exportTo(state.id, join(directory, 'stale'))).rejects.toThrow('Rebuild')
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
    for (const file of ['resume.pdf', 'resume_ats_safe.pdf']) {
      expect((await extractPdf(join(dest, file))).text).toMatch(/Expected\s+April\s+2028/)
    }
    expect(await readFile(join(dest, 'transcript.md'), 'utf8')).toContain(date)
    expect(rebuilt.finalAts?.checks.find(({ id }) => id === 'education_match')?.reason).toContain(date)
    expect(rebuilt.steps.final_ats.status).toBe('done')
    expect((await readdir(join(directory, 'runs', state.id, 'logs'))).filter((file) => /^final_ats.*\.prompt\.md$/.test(file))).toHaveLength(2)
    const disabled = await manager.setGraduationOverride(state.id, { enabled: false, value: date })
    expect(disabled.graduationOverride).toBeUndefined()
    expect(disabled.body?.education.date).toBe(override.profile)
    expect(disabled.baselineAts?.fit_warning).toContain('Graduation window mismatch')
    expect(disabled.steps.export.status).toBe('pending')
    expect(await readFile(identityPath, 'utf8')).toBe(identity)
  }, 95_000)

  it.skipIf(!latex).each([
    { title: 'without a window', window: '', enabled: true, fits: true },
    { title: 'with a window that includes the profile date', window: 'From January 2029 to August 2029', enabled: true, fits: true },
    { title: 'with the override unticked', window: tqlJob.graduation_window, enabled: false, fits: false }
  ])('uses the profile graduation date $title', async ({ window, enabled, fits }) => {
    const initial = await analyze({ graduationOverride: { enabled, value: null, source: 'profile' } },
      { ...tqlJob, graduation_window: window })
    expect(initial.graduationOverride).toBeUndefined()
    expect(initial.baselineBody?.education.date).toBe('Expected June 2029')
    if (fits) {
      expect(initial.options.graduationOverride).toEqual({ enabled: true, value: 'Expected June 2029', source: 'profile' })
      expect(initial.baselineAts?.fit_warning).toBe('')
    } else {
      expect(initial.baselineAts?.fit_warning).toContain('Graduation window mismatch')
    }
    expect(initial.baselineAts?.eligibility.some(({ overridden }) => overridden)).toBe(false)
  }, 95_000)

  it.skipIf(!latex)('uses the legacy setting only when reanalyzing a run without per-run options', async () => {
    const settings = await workspace.read('settings.json')
    settings.resume.graduation_override = 'Expected March 2028'
    await workspace.write('settings.json', settings)
    const initial = await analyze()
    expect(initial.graduationOverride?.value).toBe('Expected May 2028')
    const { graduationOverride: _, requirements: _requirements, ...legacy } = initial
    const { graduationOverride: _option, ...options } = legacy.options
    await writeJsonAtomic(join(directory, 'runs', initial.id, 'run.json'), { ...legacy, options })
    await manager.rerunStep(initial.id, 'extract')
    const analyzed = await wait(initial.id, 'analyzed')
    expect(analyzed.options.graduationOverride).toEqual({ enabled: true, value: 'Expected March 2028', source: 'user' })
    expect(analyzed.baselineBody?.education.date).toBe('Expected March 2028')
  }, 95_000)

  it.skipIf(!latex)('records a deadlock and completes after a version is selected', async () => {
    vi.stubEnv('RT_MOCK_SCENARIO', 'deadlock')
    const { id } = await analyze()
    await manager.tailor(id)
    const state = await wait(id, 'deadlock')
    expect(state.deadlock?.versions).toHaveLength(2)
    expect(state.deadlock?.versions.every(({ note }) => !!note)).toBe(true)
    await manager.pickVersion(id, 0)
    expect((await wait(id, 'completed')).pages).toBe(1)
  }, 95_000)

  it.skipIf(!latex)('fits an initial two page build and uses the final ATS fixture even without REST APIs', async () => {
    vi.stubEnv('RT_MOCK_SCENARIO', 'pagefit')
    const { id } = await analyze()
    await manager.tailor(id)
    const state = await wait(id, 'completed')
    expect(events.some((event) => event.type === 'run:updated' && event.payload.pages === 2)).toBe(true)
    expect(state.pages).toBe(1)
    expect(state.pageFit[0].changes.length).toBeGreaterThan(0)
    expect(state.pageFit.some(({ kind }) => kind === 'readability')).toBe(true)
    expect(state.pageFit[0].pagesAfter).toBe(1)
    expect(state.pageFit[0].attempts?.map(({ label, verdict }) => [label, verdict])).toEqual([['Claude', 'approve'], ['Codex', 'approve']])
    expect(await manager.readText(id, 'extracted_text.txt')).not.toContain('REST APIs')
    expect(state.body?.education.date).toBe('Expected May 2028')
    expect(state.finalAts?.fit_warning).toBe('')
    expect(await readFile(join(directory, 'runs', id, 'logs', 'page_fit_1.prompt.md'), 'utf8'))
      .toContain('Copy "Expected May 2028" exactly into education.date.')
  }, 95_000)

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
    expect(state.rounds[1].rewrite?.body.experience[0].bullets[0]).toEqual(pinned)
    const log = await readFile(join(directory, 'runs', id, 'logs', 'round3_drafter.prompt.md'), 'utf8')
    expect(log).toContain('User directive (outranks both models)\nKeep the opening bullet in place.')
  }, 95_000)

  it.skipIf(!latex)('ends cosmetic rewrites after four rounds without ATS gains and exports the earlier best body', async () => {
    vi.stubEnv('RT_MOCK_SCENARIO', 'long_debate')
    const settings = await workspace.read('settings.json')
    settings.debate.max_rounds = 0
    settings.exports.make_ats_safe_variant = false
    await workspace.write('settings.json', settings)
    const term = 'visual editor for sensor validation'
    const { id } = await analyze(undefined, { ...tqlJob,
      hard_skills: [{ term, aliases: [], importance: 'required', frequency: 1 }] })
    await manager.tailor(id)
    const state = await wait(id, 'completed')
    expect(state.rounds.map(({ rewrite }) => rewrite?.adapter)).toEqual(['claude', 'codex', 'claude', 'codex', 'claude'])
    for (const { rewrite } of state.rounds.slice(1)) expect(rewrite!.changeRatio).toBeGreaterThan(0.02)
    const message = 'Stopped after 4 rounds without ATS gains; kept the best version (100%).'
    expect(state.steps.agreement).toMatchObject({ status: 'done', message })
    expect(state.steps.review_rounds).toMatchObject({ status: 'done', message })
    expect(state.body).toEqual(state.rounds[0].rewrite?.body)
    expect(state.match?.rate).toBe(100)
    expect(await manager.readText(id, 'resume.tex')).toContain(term)
    expect(await manager.readText(id, 'extracted_text.txt')).toContain(term)
    expect(await manager.readText(id, 'transcript.md')).toContain(message)
    expect(events).toContainEqual({ type: 'run:log', payload: { runId: id, text: message, stream: 'status' } })
    // The baseline and each distinct consecutive debate body compile once. Export reuses the chosen draft.
    expect(await readdir(join(directory, 'runs', id, 'build'))).toHaveLength(6)
  }, 95_000)

  it.skipIf(!latex)('limits rewrite rounds and keeps the latest body tied for the best ATS rate', async () => {
    vi.stubEnv('RT_MOCK_SCENARIO', 'long_debate')
    const settings = await workspace.read('settings.json')
    settings.debate.max_rounds = 4
    settings.resume.strictness = 'none'
    await workspace.write('settings.json', settings)
    const { id } = await analyze(undefined, { ...tqlJob,
      hard_skills: [{ term: 'diagnose', aliases: [], importance: 'required', frequency: 1 }] })
    await manager.tailor(id)
    const state = await wait(id, 'completed')
    expect(state.rounds).toHaveLength(5)
    expect(state.steps.agreement.message).toBe('Reached the 4-round limit; kept the best version (100%).')
    expect(state.body).toEqual(state.rounds[3].rewrite?.body)
    expect(state.body).not.toEqual(state.rounds[1].rewrite?.body)
    expect(state.match?.rate).toBe(100)

    await manager.rerunStep(id, 'review_rounds')
    const rerun = await wait(id, 'completed')
    expect(rerun.rounds).toHaveLength(8)
    expect(rerun.steps.agreement.message).toContain('Both models approved')
  }, 95_000)

  it.skipIf(!latex)('finishes during an in-flight review and exports the best draft', async () => {
    vi.stubEnv('RT_MOCK_DELAY_MS', '400')
    const { id } = await analyze()
    await expect(manager.finish(id)).rejects.toThrow('not in a rewrite round')
    const waitForReview = (after = 0) => vi.waitFor(() => {
      const logs = events.slice(after)
      const review = logs.findIndex((event) => event.type === 'run:log' && event.payload.text === 'Calling reviewer.')
      expect(review).toBeGreaterThan(-1)
      expect(logs.slice(review + 1).some((event) => event.type === 'run:log' && event.payload.text === 'Thinking...')).toBe(true)
    }, { timeout: 12_000, interval: 10 })
    await manager.tailor(id)
    await waitForReview()
    const { body, match } = await manager.finish(id)
    const state = await wait(id, 'completed')
    expect(state.body).toEqual(body)
    expect(state.match?.rate).toBe(match?.rate)
    expect(state.rounds).toHaveLength(2)
    expect(state.rounds[1]).toMatchObject({ endedAt: expect.any(String) })
    expect(state.rounds[1].rewrite).toBeUndefined()
    expect(state.steps.agreement.message).toBe('Finished at your request; kept the best version (' + match?.rate + '%).')
    expect(state.steps.export.status).toBe('done')
    await expect(manager.finish(id)).rejects.toThrow('not in a rewrite round')

    const after = events.length
    await manager.rerunStep(id, 'review_rounds')
    await waitForReview(after)
    await manager.finish(id)
    const rerun = await wait(id, 'completed')
    expect(rerun.body).toEqual(body)
    expect(rerun.steps.agreement.message).toBe('Finished at your request. Kept the current version.')
  }, 95_000)

  it.skipIf(!latex)('ends on mutual approval even below an achievable ATS target', async () => {
    const settings = await workspace.read('settings.json')
    settings.resume.ats_target = 85
    settings.resume.strictness = 'none'
    await workspace.write('settings.json', settings)
    const { id } = await analyze(undefined, { ...tqlJob,
      hard_skills: tqlJob.hard_skills.filter(({ term }) => term === 'Angular') })
    await manager.tailor(id)
    const state = await wait(id, 'completed')
    expect(state.rounds).toHaveLength(3)
    expect(state.rounds.slice(-2).map(({ rewrite }) => rewrite?.verdict)).toEqual(['approve', 'approve'])
    expect(state.rounds.at(-1)?.rewrite?.unchanged).toBe(true)
    expect(state.match).toMatchObject({ rate: 0, best: 100, target: 85, note: expect.stringContaining('ATS match reached 0%') })
    expect(state.steps.agreement.message).toContain('Both models approved')
  }, 95_000)

  it.skipIf(!latex)('continues from the latest stalled version', async () => {
    vi.stubEnv('RT_MOCK_SCENARIO', 'deadlock')
    const { id } = await analyze()
    await manager.tailor(id)
    const paused = await wait(id, 'deadlock')
    await manager.resume(id)
    const completed = await wait(id, 'completed')
    expect(completed.rounds[paused.rounds.length].draft).toEqual(paused.body)
    expect(completed.rounds.at(-1)?.rewrite).toMatchObject({ verdict: 'approve', unchanged: true })
  }, 95_000)

  it.skipIf(!latex)('tries three new layout strategies on a true stall before offering Continue', async () => {
    vi.stubEnv('RT_MOCK_SCENARIO', 'layout_stall')
    const { id } = await analyze()
    await manager.tailor(id)
    const paused = await wait(id, 'deadlock')
    expect(paused.layoutPause?.pages).toBeGreaterThan(1)
    expect(paused.pageFit).toHaveLength(12)
    expect(paused.pageFit.slice(0, 2).map(({ attempts }) => attempts?.map(({ label }) => label))).toEqual([
      ['Claude', 'Codex'], ['Codex', 'Claude']
    ])
    expect(new Set(paused.pageFit.map(({ strategy }) => strategy)).size).toBe(4)
    await manager.resume(id)
    const completed = await wait(id, 'completed')
    expect(completed.pages).toBe(1)
    expect(completed.pageFit[12].round).toBe(13)
    expect(completed.pageFit.at(-1)?.kind).toBe('readability')
    expect(completed.steps.export.status).toBe('done')
  }, 65_000)

  it.skipIf(!latex)('requires a GPA answer, defaults graduation to the posting window, and keeps both answers per run', async () => {
    const identity = await workspace.read('profile/identity.json')
    const base = await baselineBody()
    base.experience[0].bullets[0].facts = []
    await writeJsonAtomic(join(directory, versionPath('base', 'v1'), 'base_body.json'), base)
    const state = await analyze(undefined, { ...tqlJob, education_requirements: 'Minimum cumulative GPA of 3.8',
      graduation_window: 'Current student graduating between December 2027 to May 2028' })
    expect(state.requirements).toEqual([
      expect.objectContaining({ kind: 'gpa', current: '3.71', suggested: '3.8' }),
      expect.objectContaining({ kind: 'graduation', answer: { choice: 'job', value: 'Expected May 2028' } }),
      expect.objectContaining({ kind: 'work_authorization' })
    ])
    expect(state.requirements?.[0].answer).toBeUndefined()
    expect(state.baselineBody?.experience[0].bullets[0].facts).toEqual([])
    expect(state.scoreBefore).toBeTypeOf('number')
    expect(state.baselineAts?.fit_warning).toBe('')
    await expect(manager.tailor(state.id)).rejects.toThrow('Choose a value')
    const chosen = await manager.setRequirement(state.id, 'gpa', 'custom', '3.85')
    expect(chosen.requirements?.[0].answer).toEqual({ choice: 'custom', value: '3.85' })
    await manager.tailor(state.id)
    const completed = await wait(state.id, 'completed')
    expect(completed.body?.education.degree_line).toContain('GPA: 3.85')
    expect(completed.body?.education.date).toBe('Expected May 2028')
    expect(await workspace.read('profile/identity.json')).toEqual(identity)
    expect(completed.lint.filter(({ rule }) => rule === 'gpa_mismatch' || rule === 'graduation_mismatch')).toEqual([])
    const bullet = completed.body!.experience[0].bullets[0]
    const edited = await manager.editBullet(state.id, 'experience[0].bullets[0]', bullet.text + ' Verified the result.', [])
    expect(edited.applied, edited.reason).toBe(true)
    expect(edited.state.body?.experience[0].bullets[0].facts).toEqual([])
  }, 65_000)

  it.skipIf(!latex)('opens with strategy, asks about conflicting facts and fills every pipeline prompt', async () => {
    vi.stubEnv('RT_MOCK_SCENARIO', 'strategy_conflict')
    const { id } = await analyze()
    await manager.tailor(id)
    const waiting = await wait(id, 'deadlock')
    expect(waiting.strategy?.plan).toContain('engineering outcomes')
    expect(waiting.strategy?.conflicts).toEqual([
      { question: 'Which project total is current?', options: ['40 tickets', '45 tickets'] }
    ])
    expect(waiting.rounds).toHaveLength(0)
    await manager.answerStrategy(id, ['45 tickets'])
    const completed = await wait(id, 'completed')
    expect(completed.strategy?.conflicts[0].answer).toBe('45 tickets')
    const logs = join(directory, 'runs', id, 'logs')
    const prompts = await Promise.all((await readdir(logs)).filter((file) => file.endsWith('.prompt.md'))
      .map((file) => readFile(join(logs, file), 'utf8')))
    expect(prompts.length).toBeGreaterThanOrEqual(9)
    expect(prompts.every((prompt) => !/\{\{[A-Z_]+\}\}/.test(prompt))).toBe(true)
    const draft = await readFile(join(logs, 'draft_1.prompt.md'), 'utf8')
    expect(draft).toContain('Lead with concrete engineering outcomes')
    expect(draft).toContain('Answer: 45 tickets')
    expect(draft).toContain('ATS feedback from the rendered resume')
    expect(await manager.readText(id, 'transcript.md')).toContain('Your answer: 45 tickets')
  }, 90_000)

  it.skipIf(!latex)('waits with a draft when the ATS ceiling is low and applies only selected run keywords', async () => {
    const settings = await workspace.read('settings.json')
    settings.resume.ats_target = 85
    await workspace.write('settings.json', settings)
    const profile = await workspace.read('profile/skills.json')
    const { id } = await analyze(undefined, { ...tqlJob, hard_skills: tqlJob.hard_skills.filter(({ term }) =>
      ['C#', '.NET', 'REST APIs'].includes(term)) })
    await manager.tailor(id)
    const waiting = await wait(id, 'deadlock')
    expect(waiting.waitingForGaps).toBe(true)
    expect(waiting.match?.gaps.map(({ term }) => term)).toEqual(['C#', '.NET'])
    expect(waiting.match?.best).toBe(33)
    expect(waiting.files).toContain('resume.pdf')
    await expect(manager.answerGaps(id, ['Invented language'])).rejects.toThrow('Select keywords')
    await manager.answerGaps(id, ['C#'])
    const state = await wait(id, 'completed')
    expect(state.gapChoices).toEqual(['C#'])
    expect(state.match).toMatchObject({ best: 67, rate: 67, gaps: [expect.objectContaining({ term: '.NET' })] })
    expect(state.finalAts?.addedAtRequest).toEqual(['C#'])
    expect((await manager.readText(id, 'transcript.md'))).toContain('## Keywords added at your request')
    expect(await workspace.read('profile/skills.json')).toEqual(profile)
  }, 90_000)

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
