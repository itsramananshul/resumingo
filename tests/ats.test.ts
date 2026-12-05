import { scoreJobMatch } from '../src/core/ats/match'
import { parseMonthYear } from '../src/core/ats/window'
import { beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { extractPdf } from '../src/core/pdf'
import { loadSeed } from '../src/core/import/seed'
import { loadDefaultSettings } from '../src/core/workspace/settings'
import { readJson } from '../src/core/workspace/storage'
import { lint } from '../src/core/lint'
import {
  classifyKeyword,
  computeScore,
  compareReports,
  expandKeyword,
  graduationMeets,
  graduationWindowSuggestion,
  matchJobTitle,
  matchesPhrase,
  matchesWord,
  normalize,
  parseGraduationWindow,
  scoreResume
} from '../src/core/ats'
import type { AtsChecks, JobDescription, MyRules, Skills } from '../src/shared/types'
import type { ScoredCheck, ScoredReport } from '../src/core/ats/types'
import { baselineBody, packageDir } from './fixtures'

const jobPath = fileURLToPath(new URL('../mock/fixtures/job_tql.json', import.meta.url))
const myRulesPath = join(packageDir, 'data', 'my_rules.json')
const checksPath = join(packageDir, 'config', 'ats_fixed_checks.json')
const referencePdf = join(packageDir, 'templates', 'resume_baseline_reference.pdf')

describe('keyword normalization and aliases', () => {
  it('normalizes case, punctuation and keeps C# and C++ markers', () => {
    expect(normalize('  RESTful  APIs ')).toBe('restful apis')
    expect(normalize('C#')).toBe('c#')
    expect(normalize('C++')).toBe('c++')
    expect(normalize('Node.js')).toBe('nodejs')
    expect(normalize("GitHub's")).toBe('githubs')
  })

  it('expands the built in alias table', () => {
    expect(expandKeyword('CI/CD', [])).toEqual(expect.arrayContaining(['ci cd', 'continuous integration', 'cicd']))
    expect(expandKeyword('Kubernetes', [])).toContain('k8s')
    expect(expandKeyword('JavaScript', [])).toContain('js')
    expect(expandKeyword('PostgreSQL', [])).toContain('postgres')
    expect(expandKeyword('REST APIs', ['REST', 'RESTful APIs', 'Web API']))
      .toEqual(expect.arrayContaining(['rest apis', 'rest', 'restful apis', 'web api']))
  })

  it('matches phrases with plural tolerance', () => {
    expect(matchesPhrase('Design test cases', 'test case')).toBe(true)
    expect(matchesPhrase('Automated tests back the editor', 'automated test')).toBe(true)
    expect(matchesPhrase('No matching words here', 'test case')).toBe(false)
  })

  it('matches single words with light morphology', () => {
    expect(matchesWord('automated testing', 'testing')).toBe(true)
    expect(matchesWord('debugging and tracing', 'debug')).toBe(true)
    expect(matchesWord('building systems', 'test')).toBe(false)
  })
})

describe('keyword classification', () => {
  let skills: Skills

  beforeAll(async () => {
    skills = (await loadSeed(packageDir)).skills
  })

  it('marks a skill missing from the resume and inventory as a gap', () => {
    const result = classifyKeyword(
      { term: 'C#', aliases: ['C Sharp'], importance: 'required', frequency: 3 },
      'We built REST APIs in Python.', [{ name: 'Technical Skills', text: 'Python, REST' }], skills
    )
    expect(result.status).toBe('gap')
  })

  it('marks an inventory skill that is not in the resume as addable', () => {
    const result = classifyKeyword(
      { term: 'REST APIs', aliases: ['REST', 'RESTful APIs'], importance: 'required', frequency: 3 },
      'Built a Python service.', [{ name: 'Technical Skills', text: 'Python' }], skills
    )
    expect(result.status).toBe('addable')
  })

  it('marks a skill present in the resume text as matched with a location', () => {
    const result = classifyKeyword(
      { term: 'Docker', aliases: ['containers'], importance: 'preferred', frequency: 2 },
      'Containerized deployments run on Docker.',
      [{ name: 'Technical Skills', text: 'Docker, Linux' }], skills
    )
    expect(result.status).toBe('matched')
    expect(result.where).toContain('Technical Skills')
  })
})

describe('graduation window parser', () => {
  it('parses "between X and Y", "from X to Y", "expected graduation of" and "Class of"', () => {
    expect(parseGraduationWindow('Graduation between December 2027 and May 2028')).toMatchObject({
      kind: 'between', start: { year: 2027, month: 12 }, end: { year: 2028, month: 5 }
    })
    expect(parseGraduationWindow('from December 2027 to May 2028')).toMatchObject({
      kind: 'between', start: { year: 2027, month: 12 }, end: { year: 2028, month: 5 }
    })
    expect(parseGraduationWindow('expected graduation of May 2028')).toMatchObject({
      kind: 'single', date: { year: 2028, month: 5 }
    })
    expect(parseGraduationWindow('Class of 2028')).toMatchObject({ kind: 'class_of', year: 2028 })
    expect(parseGraduationWindow('')).toBeNull()
  })

  it('compares a graduation date against a window', () => {
    const window = parseGraduationWindow('Graduation between December 2027 and May 2028')!
    expect(graduationMeets({ year: 2030, month: 5 }, window)).toBe(false)
    expect(graduationMeets({ year: 2028, month: 5 }, window)).toBe(true)
    expect(graduationMeets({ year: 2027, month: 12 }, window)).toBe(true)
    expect(graduationMeets({ year: 2027, month: 11 }, window)).toBe(false)
  })

  it('suggests the latest month and preserves the profile format', () => {
    expect(graduationWindowSuggestion('Expected May 2029', 'Between December 2027 and May 2028')).toBe('Expected May 2028')
    expect(graduationWindowSuggestion('Expected JUN., 2029', 'Class of 2028')).toBe('Expected DEC., 2028')
    expect(graduationWindowSuggestion('Expected May 2029', 'Expected graduation of April 2028')).toBe('Expected April 2028')
    expect(graduationWindowSuggestion('Expected May 2029', 'Between June 2029 and May 2029')).toBeNull()
  })
})

describe('job title match', () => {
  it('scores exact, close variant and absent', () => {
    expect(matchJobTitle('Software Development Intern at TQL', 'Software Development Intern')).toBe('good')
    expect(matchJobTitle('Software Engineering Intern at TQL', 'Software Development Intern')).toBe('almost')
    expect(matchJobTitle('Nothing relevant here', 'Software Development Intern')).toBe('needs_work')
  })
})

describe('scoring', () => {
  const check = (id: string, status: ScoredCheck['status'], weight: number, blocking = false): ScoredCheck => ({
    id, label: id, method: 'deterministic', weight, blocking, status, reason: '', evidence: [], fixes: [], source: 'deterministic'
  })

  it('computes a weighted average of non blocking checks', () => {
    const { score, blocked } = computeScore([check('a', 'good', 50), check('b', 'almost', 50)])
    expect(blocked).toBe(false)
    expect(score).toBe(83) // (100*50 + 65*50) / 100 = 82.5 -> 83
  })

  it('returns Blocked when a blocking check fails', () => {
    const { score, blocked, blockedReasons } = computeScore([
      check('parse', 'blocked', 0, true), check('a', 'good', 100)
    ])
    expect(blocked).toBe(true)
    expect(score).toBeNull()
    expect(blockedReasons.length).toBe(1)
  })
})

describe('acceptance 10: deterministic core on the TQL posting', () => {
  let pdf: Awaited<ReturnType<typeof extractPdf>>
  let body: Awaited<ReturnType<typeof baselineBody>>
  let job: JobDescription
  let identity: Awaited<ReturnType<typeof loadSeed>>['identity']
  let skills: Awaited<ReturnType<typeof loadSeed>>['skills']
  let settings: Awaited<ReturnType<typeof loadDefaultSettings>>
  let checks: AtsChecks
  let lintResult: ReturnType<typeof lint>

  beforeAll(async () => {
    ;[pdf, body, job, settings, checks] = await Promise.all([
      extractPdf(referencePdf),
      baselineBody(),
      readJson<JobDescription>(jobPath),
      loadDefaultSettings(packageDir),
      readJson<AtsChecks>(checksPath)
    ])
    const seed = await loadSeed(packageDir)
    identity = seed.identity
    skills = seed.skills
    const rules = await readJson<MyRules>(myRulesPath)
    lintResult = lint(body, { facts: seed.facts, skills: seed.skills, identity: seed.identity, rules })
  })

  const input = () => ({ pdf, body, job, identity, skills, settings, checks, lintResult })

  it('warns about orphan lines and gives blocking reasons for major lint and knob ranges', () => {
    const format = (overrides: Partial<Parameters<typeof scoreResume>[0]> = {}) =>
      scoreResume({ ...input(), ...overrides }).checks.find(({ id }) => id === 'format_readability')!
    expect(format().status).toBe('good')
    const path = 'experience[0].bullets[1]'
    const orphans = [{ path, page: 1, line: 'last word', words: 2 }]
    const orphan = format({ layout: { ok: false, pageCount: 1, overflowLines: 0, orphans, freeLinesAtBottom: [] } })
    expect(orphan.status).toBe('good')
    expect(orphan.reason).toContain(path)
    expect(orphan.reason).toContain('last word')
    expect(format({ lintResult: [{ severity: 'major', rule: 'banned_phrase', where: path, detail: 'Robust' }] }).reason)
      .toContain('banned_phrase')
    expect(format({ knobs: { line_spacing: 10 } }).reason).toContain('line_spacing is outside its layout range')
    expect(format({ pdf: { ...pdf, pageCount: 2 } }).status).toBe('blocked')
  })

  it('flags the graduation window, gaps C#/.NET/Angular, and matches Lakeview', () => {
    const report = scoreResume(input())

    // Graduation window eligibility warning, never a suggested date change.
    const education = report.checks.find(({ id }) => id === 'education_match')!
    expect(education.status).toBe('needs_work')
    expect(education.eligibility).toEqual(expect.arrayContaining([
      expect.objectContaining({ meets: 'no', note: expect.stringContaining('Never change the date') })
    ]))
    expect(report.fit_warning).toContain('Graduation')
    expect(report.eligibility).toEqual(expect.arrayContaining([
      expect.objectContaining({ requirement: expect.stringContaining('December 2027'), meets: 'no' })
    ]))

    // C#, .NET and Angular are gaps, listed in skills_to_learn, and never matched or addable.
    for (const term of ['C#', '.NET', 'Angular']) {
      const keyword = report.keywords.find(({ term: t }) => t === term)!
      expect(keyword.status).toBe('gap')
      expect(report.skills_to_learn.map(({ skill }) => skill)).toContain(term)
    }

    // Lakeview location matches.
    expect(report.checks.find(({ id }) => id === 'location_match')!.status).toBe('good')

    // The header icon junk is a warning, not a failure: parse_integrity stays good.
    const integrity = report.checks.find(({ id }) => id === 'parse_integrity')!
    expect(integrity.status).toBe('good')
    expect(integrity.fixes.join(' ')).toContain('ATS safe')

    // A numeric score is produced (format and parse are not blocking on the baseline).
    expect(report.blocked).toBe(false)
    expect(report.score).toBeTypeOf('number')
  })

  it('lets deterministic results override the evaluator model', () => {
    const llm = {
      fit_warning: 'The evaluator model missed the window.',
      checks: [
        { id: 'education_match', status: 'good', reason: 'LLM says fine', evidence: [], fixes: [] },
        { id: 'hard_skills_keywords', status: 'good', reason: 'LLM says fine', evidence: [], fixes: [] }
      ],
      keywords: [
        { term: 'C#', importance: 'required', status: 'matched', where: 'LLM claimed a match' }
      ],
      top_changes: ['LLM suggested change'],
      skills_to_learn: [],
      eligibility: [],
      employer_views: { workday_grade: 'A', greenhouse_tier: 'Strong', match_rate_percent: 90 }
    } as unknown as import('../src/shared/types').AtsReport

    const report = scoreResume({ ...input(), llm })

    // Deterministic keyword status wins over the LLM's "matched".
    expect(report.keywords.find(({ term }) => term === 'C#')!.status).toBe('gap')
    // Deterministic education status wins over the LLM's "good".
    expect(report.checks.find(({ id }) => id === 'education_match')!.status).toBe('needs_work')
    // Every gap keyword is in skills_to_learn regardless of the LLM.
    expect(report.skills_to_learn.map(({ skill }) => skill)).toContain('C#')
    // The LLM still contributes the employer views.
    expect(report.employer_views.workday_grade).toBe('A')
  })
})

describe('compareReports', () => {
  it('reports per check before/after with a points delta', () => {
    const before = { checks: [{ id: 'a', label: 'A', status: 'needs_work' }] } as unknown as ScoredReport
    const after = { checks: [{ id: 'a', label: 'A', status: 'good' }] } as unknown as ScoredReport
    const [row] = compareReports(before, after)
    expect(row).toMatchObject({ before: 'needs_work', after: 'good', beforePoints: 25, afterPoints: 100, delta: 75 })
  })
})

it.each([
  'Current student graduating between December 2027 to May 2028',
  'Current student graduating between December 2027 and May 2028',
  'December 2027 - May 2028',
  'December 2027 through May 2028'
])('treats both ends of %s as inclusive', (text) => {
  const window = parseGraduationWindow(text)!
  expect(window.kind).toBe('between')
  expect(graduationMeets(parseMonthYear('Expected December 2027')!, window)).toBe(true)
  expect(graduationMeets(parseMonthYear('Expected May 2028')!, window)).toBe(true)
  expect(graduationMeets(parseMonthYear('November 2027')!, window)).toBe(false)
  expect(graduationMeets(parseMonthYear('June 2028')!, window)).toBe(false)
})

it('estimates the TQL match from weighted job skills and excludes generic recruiting language', async () => {
  const [job, body, seed, pdf] = await Promise.all([
    readJson<JobDescription>(jobPath), baselineBody(), loadSeed(packageDir), extractPdf(referencePdf)
  ])
  const base = { job, body, identity: seed.identity, resumeText: pdf.text,
    material: pdf.text + '\n' + seed.facts.map(({ text }) => text).join('\n'),
    strictness: 'own_facts' as const, target: 85, weak: [] }
  const match = scoreJobMatch(base)
  expect(match.rate).toBeGreaterThan(10)
  expect(match.best).toBeGreaterThanOrEqual(match.rate)
  expect(match.best).toBeLessThan(85)
  expect(match.gaps.slice(0, 3).map(({ term }) => term)).toEqual(expect.arrayContaining(['C#', '.NET']))
  const generic = ['Intern', 'Software Development', 'Engineering', job.company].map((term) => ({
    term, aliases: [], importance: 'required' as const, frequency: 9
  }))
  expect(scoreJobMatch({ ...base, job: { ...job, hard_skills: [...job.hard_skills, ...generic] } })).toEqual(match)
  const allowed = scoreJobMatch({ ...base, allowed: ['C#'], resumeText: pdf.text + '\nC Sharp' })
  expect(allowed.rate).toBeGreaterThan(match.rate)
  expect(allowed.best).toBeGreaterThan(match.best)
  expect(scoreJobMatch({ ...base, strictness: 'none' }).best).toBe(100)
})
