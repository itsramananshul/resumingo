import { afterEach, beforeEach, expect, it } from 'vitest'
import JSZip from 'jszip'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { extractResumeText, ResumeImporter } from '../src/core/import'
import { importSeed } from '../src/core/import/seed-proposals'
import { assertTemplateHeader, rebuildTemplateHeader, splitTemplate } from '../src/core/resume/template'
import { loadSeed } from '../src/core/import/seed'
import { repairBaseTemplate, versionPath } from '../src/core/import/base'
import { loadBaseline } from '../src/core/pipeline/body'
import { ProposalStore } from '../src/core/proposals'
import type { Workspace } from '../src/core/workspace'
import { readJson, writeAtomic } from '../src/core/workspace/storage'
import { fixtureText, packageDir, templatePath } from './fixtures'
import { tmpdir } from 'node:os'
import type { ModelResult, ModelService, PromptId, Role } from '../src/core/models/types'
import type { StoredResumeImport } from '../src/core/import'
import type { ResumeBody } from '../src/shared/types'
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

beforeEach(async () => { ({ workspace, cleanup } = await testWorkspace()) })
afterEach(async () => { await cleanup() })

it('applies the entire seed and versions the facts and bullet library in one commit', async () => {
  const store = new ProposalStore(workspace)
  const approved = await importSeed(workspace, store)
  const candidates = approved.applied
  expect(candidates.length).toBeGreaterThan(100)
  const seed = await loadSeed(workspace.packageDir)
  expect(candidates.filter(({ action }) => action === 'add_fact')).toHaveLength(seed.facts.length)
  expect(candidates.filter(({ action }) => action === 'add_skill')).toHaveLength(
    seed.skills.comfortable.length + seed.skills.verified.length + seed.skills.soft.length)
  expect(candidates.find(({ action }) => action === 'add_fact')).toMatchObject({ fact: { source: { type: 'seed' } } })
  expect(await store.listPending()).toEqual([])
  expect(approved.rejectedAsInvalid).toEqual([])
  expect(await workspace.git.log()).toHaveLength(2)
  expect(await workspace.read('profile/identity.json')).toEqual(seed.identity)
  expect(await workspace.read('profile/skills.json')).toEqual(seed.skills)
  expect((await workspace.read('profile/bullet_library.json')).every(({ facts }) => facts.length > 0)).toBe(true)
  const [commit] = await workspace.git.log()
  expect(commit.sha).toBe(approved.sha)
  expect((await workspace.git.showCommit(commit.sha)).map(({ path }) => path)).toEqual([
    'profile/bullet_library.json', 'profile/identity.json', 'profile/profile.json', 'profile/skills.json'
  ])
  expect(await importSeed(workspace, store)).toMatchObject({ sha: null, applied: [] })
}, 30_000)

it('applies facts from a chosen seed folder and remaps colliding fact IDs', async () => {
  const directory = join(workspace.directory, 'seed-input')
  const identity = { name: 'Jordan Lee', education: { school: '', degree: '', gpa: '', graduation: '' }, roles: [] }
  const quote = 'Documented a keyboard navigation test for the campus inventory tool.'
  const existing = 'Wrote the original campus inventory checklist.'
  await Promise.all([
    writeAtomic(join(directory, 'seed_profile.md'), '## Tools\n| O1 | ' + quote + ' |\n'),
    writeAtomic(join(directory, 'skills_inventory.md'), '## 1. Verified\n| Keyboard testing | Quality | O1 |\n'),
    writeAtomic(join(directory, 'identity.json'), JSON.stringify(identity)),
    workspace.write('profile/profile.json', { facts: [{
      id: 'O1', section: 'Tools', text: existing, numbers: [], status: 'active',
      sources: [{ type: 'manual', ref: 'fixture', quote: existing }],
      created: '2026-12-04T00:00:00Z', updated: '2026-12-04T00:00:00Z'
    }] })
  ])

  const store = new ProposalStore(workspace)
  const approved = await importSeed(workspace, store, directory)
  expect(approved.applied.map(({ action }) => action)).toEqual(['add_fact', 'update_identity', 'add_skill'])
  expect((await workspace.read('profile/profile.json')).facts.map(({ text }) => text)).toEqual([existing, quote])
  expect(await store.listPending()).toEqual([])
  await rm(directory, { recursive: true })
  expect(approved.rejectedAsInvalid).toEqual([])
  expect(approved.applied).toHaveLength(3)
  expect(await workspace.read('profile/identity.json')).toEqual(identity)
  expect((await workspace.read('profile/profile.json')).facts[1]).toMatchObject({
    id: 'O2', text: quote, sources: [{ type: 'seed', quote }]
  })
  expect((await workspace.read('profile/skills.json')).verified).toEqual([
    { skill: 'Keyboard testing', category: 'Quality', evidence: ['O2'] }
  ])
  expect(await workspace.read('profile/bullet_library.json')).toEqual([])
})

it('imports just the GPA, role dates and corrected fact, then drops unchanged quotes on re-upload', async () => {
  await seedWorkspace(workspace)
  const store = new ProposalStore(workspace)
  const { models, calls } = fakeModel('import_resume.json')
  const importer = new ResumeImporter(workspace, models, store)
  const original = await fixtureText('resume_baseline_full.tex')
  const updated = original.replace('3.71', '3.84').replace('February 2026 to October 2026', 'February 2026 to November 2026')
    .replace('24\\%', '29\\%')
  const file = join(workspace.directory, 'updated.tex')
  await writeAtomic(file, updated)
  const first = await importer.upload(file)
  expect(first.approval.applied.map(({ action, target }) => [action, target])).toEqual([
    ['update_identity', 'identity.education.gpa'], ['update_identity', 'identity.roles[0].dates'], ['update_fact', 'fact:O12']
  ])
  for (const record of first.approval.applied) expect(updated).toContain(record.sourceQuote)
  expect(first.approval.applied[2].fact?.source).toMatchObject({ ref: 'updated.tex', type: 'resume' })
  expect(first.warnings).toHaveLength(1)
  expect(first.questions).toEqual([])
  expect(calls[0]).toMatchObject({ role: 'importer', promptId: '07_import_resume',
    vars: { FILE_NAME: 'updated.tex', IS_BASE: 'false', RESUME_SOURCE: updated } })
  expect((await importer.getVersion(first.meta.id, first.version.id))?.base_body.education.degree_line).toContain('3.84')
  expect(await readdir(join(workspace.directory, 'resumes', first.meta.id, 'versions', first.version.id))).toEqual(
    ['extracted.txt', 'import.json', 'original.tex'])
  expect(await readFile(join(workspace.directory, 'resumes', first.meta.id, 'versions', first.version.id, 'original.tex'), 'utf8')).toBe(updated)
  const secondFile = join(workspace.directory, 'updated-again.tex')
  await writeAtomic(secondFile, updated + '\n% reviewed\n')
  const second = await importer.upload(secondFile, { resumeId: first.meta.id })
  expect(second.approval).toMatchObject({ applied: [], sha: null })
  expect(second.meta.versions.map(({ id }) => id)).toEqual([first.version.id, second.version.id])
  expect(second.diff).toContain('+% reviewed')
  expect(calls[1].options.appendix).toContain('Changes since the previous version')
  expect(await store.listPending()).toEqual([])
  expect(first.approval.rejectedAsInvalid).toEqual([])
  const [commit] = await workspace.git.log()
  expect(commit).toMatchObject({ sha: first.approval.sha, message: 'Imported updated.tex: 1 facts, identity, 0 skills' })
  expect((await workspace.read('profile/identity.json')).education.gpa).toBe('3.84')
  const { facts } = await workspace.read('profile/profile.json')
  expect(facts.find(({ id }) => id === 'O12')?.text).toContain('29%')
  expect(facts.find(({ id }) => id === 'O12')?.text).toContain('Always qualify')
  expect(facts.find(({ id }) => id === 'S5')?.status).toBe('active')
  await store.undo(first.approval.sha!)
  expect((await workspace.read('profile/identity.json')).education.gpa).toBe('3.71')
})

it('extracts PDFs through the existing PDF text pipeline', async () => {
  const text = await extractResumeText(templatePath('resume_baseline_reference.pdf'))
  expect(text).toContain('Education')
  expect(text).toContain('3.71')
})

it('saves answers and dismisses questions for only the selected version', async () => {
  await seedWorkspace(workspace)
  const store = new ProposalStore(workspace)
  const question = 'Can you confirm the scope of this result?'
  const followup = 'Should this be shown on the one page resume?'
  const fixtureOutput = await fixture<StoredResumeImport>('import_resume.json')
  let fail = false
  const { models, calls } = fakeModel(({ options }) => {
    if (fail) throw new Error('Mock importer failed.')
    const answered = options.appendix?.includes('Confirmed scope')
    return { ...fixtureOutput, proposals: fixtureOutput.proposals.map((proposal) => proposal.target === 'fact:O12' ?
      { ...proposal, summary: answered ? 'Confirmed proposal' : proposal.summary, questions: answered ? [followup] : [question] } : proposal) }
  })
  const importer = new ResumeImporter(workspace, models, store)
  const source = (await fixtureText('resume_baseline_full.tex')).replace('3.71', '3.84')
    .replace('February 2026 to October 2026', 'February 2026 to November 2026').replace('24\\%', '29\\%')
  const file = join(workspace.directory, 'resume.tex')
  await writeAtomic(file, source)
  const first = await importer.upload(file, { isBase: true })
  expect(first.questions).toEqual([question])
  expect(first.approval.applied).not.toHaveLength(0)
  const second = await importer.upload(file, { resumeId: first.meta.id })
  expect(await store.listPending()).toEqual([])

  await expect(importer.answer(first.meta.id, undefined, 'Unknown question', 'Answer')).rejects.toThrow('does not belong')
  fail = true
  await expect(importer.answer(first.meta.id, first.version.id, question, 'Confirmed scope')).rejects.toThrow('Mock importer failed.')
  expect((await importer.getVersion(first.meta.id, first.version.id))?.answers).toEqual([{ question, answer: 'Confirmed scope' }])
  fail = false

  const refreshed = await importer.answer(first.meta.id, first.version.id, question, 'Confirmed scope')
  expect(refreshed.version.id).toBe(first.version.id)
  expect(refreshed.meta.versions).toHaveLength(2)
  expect(refreshed.questions).toEqual([followup])
  expect(refreshed.approval).toMatchObject({ applied: [], rejectedAsInvalid: [], sha: null })
  expect(await store.listPending()).toEqual([])

  await importer.answer(first.meta.id, first.version.id, followup, 'Keep the current scope')
  const appendix = calls.at(-1)?.options.appendix
  expect(appendix).toContain('Confirmed scope')
  expect(appendix).toContain('Keep the current scope')
  await importer.dismissQuestions(first.meta.id, first.version.id)
  expect((await importer.getVersion(first.meta.id, first.version.id))?.questions).toEqual([])
  expect((await importer.getVersion(first.meta.id, second.version.id))?.questions).toEqual([question])
  expect((await importer.getVersion(first.meta.id, second.version.id))?.answers).toBeUndefined()
}, 30_000)

it('extracts DOCX source text through Mammoth', async () => {
  const archive = new JSZip()
  archive.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  archive.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body><w:p><w:r><w:t>Fixture resume text</w:t></w:r></w:p></w:body></w:document>')
  const file = join(workspace.directory, 'fixture.docx')
  await writeAtomic(file, await archive.generateAsync({ type: 'nodebuffer' }))
  expect((await extractResumeText(file)).trim()).toBe('Fixture resume text')
})

it('stores remapped approved base IDs and omits rejected or archived base bullets with a warning', async () => {
  await seedWorkspace(workspace)
  const fixtureOutput = await fixture<StoredResumeImport>('import_resume.json')
  const [first, second] = fixtureOutput.base_body.experience[0].bullets
  const makeFact = (id: string, text: string, quote: string) => ({
    id, action: 'add_fact' as const, target: 'fact:new', before: null, after: text,
    summary: text, reason: 'From the resume', confidence: 'high' as const, questions: [],
    fact: { id_suggestion: id, section: 'Experience', text, numbers: [],
      source: { type: 'resume' as const, ref: '', quote } }
  })
  const approvedText = first.text
  const rejectedQuote = 'Conceived and built PipeSketch'
  first.facts = ['O1', 'MISSING42']
  second.facts = ['O2']
  fixtureOutput.proposals = [makeFact('O1', approvedText, approvedText), makeFact('O2', rejectedQuote + ' with 90001 test cases', rejectedQuote)]
  const store = new ProposalStore(workspace)
  const importer = new ResumeImporter(workspace, fakeModel(() => fixtureOutput).models, store)
  const imported = await importer.upload(templatePath('resume_baseline_full.tex'), { isBase: true })
  const result = imported.approval
  const approved = result.applied.find(({ action }) => action === 'add_fact')
  expect(approved?.fact?.id_suggestion).toBe('O1')
  expect(result.rejectedAsInvalid).toMatchObject([{ reasons: [expect.stringContaining('90001')] }])
  const assigned = approved?.appliedDiff?.factId
  expect(assigned).toBeTruthy()
  expect(assigned).not.toBe('O1')
  const stored = await readJson<ResumeBody>(join(workspace.directory, versionPath(imported.meta.id, imported.version.id), 'base_body.json'))
  expect(stored.experience[0].bullets[0].facts).toContain(assigned)
  expect(stored.experience[0].bullets[1].facts).toEqual([])
  const warnings: string[] = []
  const baseline = await loadBaseline(workspace, warnings, true)
  expect(baseline.experience[0].bullets[0].facts).toEqual([assigned])
  expect(baseline.experience[0].bullets.find(({ text }) => text.startsWith(rejectedQuote))).toBeUndefined()
  expect(warnings).toContainEqual(expect.stringContaining('experience[0].bullets[1]'))
  const { facts } = await workspace.read('profile/profile.json')
  await workspace.write('profile/profile.json', { facts: facts.map((fact) =>
    fact.id === assigned ? { ...fact, status: 'archived' } : fact) })
  expect((await loadBaseline(workspace, [], true)).experience[0].bullets.find(({ text }) => text === approvedText)).toBeUndefined()
  expect((await loadBaseline(workspace)).experience[0].bullets.find(({ text }) => text.startsWith(rejectedQuote))).toBeDefined()
  expect(await importer.getVersion(imported.meta.id, imported.version.id)).toBeDefined()
}, 35_000)

it('uses the imported DOCX header and footer when setting Base and repairs the old sample header at startup', async () => {
  const name = 'Morgan Fixture'
  const contact = ['Kingston, ON', 'morgan@example.test | +1 (613) 555-0101',
    'linkedin.com/in/morgan-fixture | github.com/morgan-fixture | example.test/portfolio', 'Open to relocation']
  const footer = ['Available for Co-op: Winter 2028']
  const source = [name, ...contact, ...footer]
  const archive = new JSZip()
  archive.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  archive.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body>' + source.map((line) => '<w:p><w:r><w:t>' + line + '</w:t></w:r></w:p>').join('') + '</w:body></w:document>')
  const file = join(workspace.directory, 'fixture-resume.docx')
  await writeAtomic(file, await archive.generateAsync({ type: 'nodebuffer' }))
  const json = await fixture<StoredResumeImport>('import_resume.json')
  const identity = { name, education: { school: '', degree: '', gpa: '', graduation: '' }, roles: [] }
  const { models } = fakeModel(() => ({ ...json, identity, header: { name, contact_lines: contact }, footer_lines: footer, proposals: [] }))
  const importer = new ResumeImporter(workspace, models)
  const sample = await workspace.readText('template/resume_template.tex')
  expect(() => assertTemplateHeader(sample, name)).toThrow(
    'Your template header shows Jordan Lee but your profile name is Morgan Fixture. Upload your resume as Base again or fix the template in Settings.')
  const { meta, approval } = await importer.upload(file, { isBase: true })
  expect(meta.is_base).toBe(true)
  expect(approval.rejectedAsInvalid).toEqual([])
  expect(await workspace.git.log()).toHaveLength(2)
  expect(await workspace.read('profile/identity.json')).toEqual({
    ...identity, contact: { email: 'morgan@example.test', phone: '+1 (613) 555-0101' }
  })
  const updated = await workspace.readText('template/resume_template.tex')
  expect(() => assertTemplateHeader(updated, ' MORGAN  fixture ')).not.toThrow()
  expect(splitTemplate(updated).header.split('\\begin{document}')[1]).not.toContain('Jordan Lee')
  expect(updated).not.toContain('Fall 2027')
  for (const value of ['faMapMarker', 'faPhone', 'faEnvelope', 'faLinkedin', 'faGithub', 'faGlobe', footer[0], 'Open to relocation']) {
    expect(updated).toContain(value)
  }
  expect(updated.match(/% @knob:[a-z_]+/g)).toEqual(sample.match(/% @knob:[a-z_]+/g))
  expect(splitTemplate(updated).body).toBe(splitTemplate(sample).body)

  await workspace.writeText('template/resume_template.tex', sample)
  await workspace.git.commit('Fixture of legacy sample header', ['template/resume_template.tex'])
  const repaired = await repairBaseTemplate(workspace)
  expect((await workspace.git.log())[0]).toMatchObject({ sha: repaired, message: 'Rebuilt template header from fixture-resume.docx' })
  expect(await workspace.readText('template/resume_template.tex')).toBe(updated)
  expect(await repairBaseTemplate(workspace)).toBeUndefined()
}, 30_000)

it('removes an existing QR code when there is no website and repoints it when there is one', async () => {
  const sample = (await workspace.readText('template/resume_template.tex'))
    .replace('\\vspace{-9pt}', '\\qrcode[height=0.3in]{https://old.example.test}\\vspace{-9pt}')
  const withoutSite = rebuildTemplateHeader(sample, { name: 'Morgan Fixture', contact_lines: [] }, [])
  expect(withoutSite).not.toContain('\\qrcode')
  const withSite = rebuildTemplateHeader(sample,
    { name: 'Morgan Fixture', contact_lines: ['https://morgan.example.test/portfolio'] }, [])
  expect(withSite).not.toContain('old.example.test')
  expect(withSite).toContain('\\qrcode[height=0.3in]{https://morgan.example.test/portfolio}')
})
