import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { JobDescription, ResumeBody } from '../src/shared/types'
import { readJson } from '../src/core/workspace/storage'
import { loadSeed } from '../src/core/import/seed'
import { lintWorkspace } from '../src/core/lint'
import { openWorkspace, type Workspace } from '../src/core/workspace'
import { baselineBody, packageDir } from './fixtures'

let temp: string
let workspace: Workspace
let baseline: ResumeBody

beforeAll(async () => {
  temp = await mkdtemp(join(tmpdir(), 'resume-tailor-lint-test-'))
  const seed = await loadSeed(packageDir)
  const opened = await openWorkspace(temp, packageDir)
  workspace = opened.workspace
  await Promise.all([
    workspace.write('profile/profile.json', { facts: seed.facts }),
    workspace.write('profile/skills.json', seed.skills),
    workspace.write('profile/identity.json', seed.identity)
  ])
  baseline = await baselineBody()
})
afterAll(async () => { await rm(temp, { recursive: true, force: true }) })

describe('workspace linter', () => {
  it('accepts the baseline and carries fact quotes and skill evidence from seed', async () => {
    expect((await lintWorkspace(baseline, workspace, { strictness: 'strict' })).filter(({ severity }) => severity !== 'minor')).toEqual([])
    const seed = await loadSeed(packageDir)
    expect(seed.facts.length).toBeGreaterThanOrEqual(50)
    expect(seed.facts.find(({ id }) => id === 'O9')?.sources[0]).toMatchObject({ type: 'seed', quote: expect.stringContaining('320') })
    expect(seed.skills.verified.find(({ skill }) => skill === 'TypeScript')?.evidence).toEqual(['B3', 'V4'])
  })

  const cases: [string, (body: ResumeBody) => void][] = [
    ['title_mismatch', (body) => { body.experience[0].title = 'Systems Engineer' }],
    ['dates_mismatch', (body) => { body.experience[0].dates = 'Present' }],
    ['gpa_mismatch', (body) => { body.education.degree_line = body.education.degree_line.replace(/[\d.]+$/, '4.00') }],
    ['banned_title', (body) => { body.experience[0].title = 'Engineering Lead' }],
    ['no_dashes', (body) => { body.experience[0].bullets[0].text += ' \u2014 more' }],
    ['skill_not_in_inventory', (body) => { body.skills[0].items += ', C#' }],
    ['unknown_number', (body) => { body.experience[0].bullets[0].text += ' 89673152' }]
  ]
  it.each(cases)('blocks %s', async (rule, change) => {
    const body = structuredClone(baseline)
    change(body)
    expect(await lintWorkspace(body, workspace, { strictness: 'strict' })).toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: 'blocking', rule })
    ]))
  })

  it('rejects archived fact IDs', async () => {
    const original = await workspace.read('profile/profile.json')
    try {
      const id = baseline.experience[0].bullets[0].facts[0]
      const facts = original.facts.map((fact) =>
        fact.id === id ? { ...fact, status: 'archived' as const } : fact)
      await workspace.write('profile/profile.json', { facts })
      expect(await lintWorkspace(baseline, workspace, { strictness: 'strict' })).toContainEqual(expect.objectContaining({
        rule: 'unknown_fact_ids', severity: 'blocking', detail: id
      }))
    } finally {
      await workspace.write('profile/profile.json', original)
    }
  })

  it('matches compound inventory entries and ATS aliases and blocks unapproved skills', async () => {
    const body = structuredClone(baseline)
    body.skills[0].items = 'Go, Vue, SwiftUI, Jetpack Compose, Docker, Git, CI/CD, OAuth 2.0, semantic retrieval, MCP, JSON, JS, Postgres, CICD'
    expect((await lintWorkspace(body, workspace, { strictness: 'strict' })).filter(({ rule }) => rule === 'skill_not_in_inventory')).toEqual([])
    body.skills[0].items += ', Unlisted Framework, OAuth 20'
    const violations = await lintWorkspace(body, workspace, { strictness: 'strict' })
    expect(violations).toContainEqual(expect.objectContaining({
      rule: 'skill_not_in_inventory', severity: 'blocking', detail: expect.stringContaining('Unlisted Framework')
    }))
    expect(violations).toContainEqual(expect.objectContaining({ rule: 'unknown_number', detail: expect.stringContaining('20') }))
  })

  it('checks award and skill numbers, identity-approved numbers, and years in the base dates', async () => {
    const body = structuredClone(baseline)
    const base = structuredClone(baseline)
    base.projects[0].date = 'April 2092'
    body.projects[0].date = 'March 2092'
    body.projects[1].date = 'June 2093'
    body.awards[0].text += ' in 2029 with 9458 votes.'
    body.skills[0].items += ', Unknown 9459'
    body.education.bullets[0].text += ' Award 9460.'
    const unknown = (await lintWorkspace(body, workspace, { baselineBody: base, strictness: 'strict' })).filter(({ rule }) => rule === 'unknown_number')
    expect(unknown.map(({ where }) => where).sort()).toEqual([
      'awards[0].text', 'education.bullets[0]', 'projects[1].date', 'skills[0].items'
    ])
  })

  it('checks banned phrases across rendered fields and matches standalone first-person words in either case', async () => {
    const body = structuredClone(baseline)
    body.projects[0].subtitle = 'Robust engineering'
    body.education.bullets[0].text = 'Engineering Design Thinking II'
    body.awards[0].label = 'My award'
    body.awards[1].text = 'Me and the team'
    body.awards[2].text = 'I built a demo'
    const violations = await lintWorkspace(body, workspace, { strictness: 'strict' })
    expect(violations).toContainEqual(expect.objectContaining({ rule: 'banned_phrase', where: 'projects[0].subtitle' }))
    expect(violations.filter(({ rule }) => rule === 'first_person').map(({ where }) => where)).toEqual([
      'awards[0].label', 'awards[1].text', 'awards[2].text'
    ])
  })

  it('enforces scholarship amounts, keyword repeats, and verbatim protected wording', async () => {
    const body = structuredClone(baseline)
    const job = await readJson<JobDescription>(join(packageDir, '..', 'mock', 'fixtures', 'job_tql.json'))
    job.other_keywords.push('release notes')
    body.awards[0].text += ' $3 Bash Bash Bash release notes release notes release notes release notes.'
    body.education.bullets[0].text += ' Received $3.'
    const protectedBullet = body.experience[0].bullets.find(({ facts }) => facts.includes('O21'))!
    protectedBullet.text = protectedBullet.text.replace('regional utility client', 'enterprise client')
    const violations = await lintWorkspace(body, workspace, { job, strictness: 'strict' })
    expect(violations.filter(({ rule }) => rule === 'show_scholarship_amounts').map(({ where }) => where).sort())
      .toEqual(['awards[0].text', 'education.bullets[0]'])
    expect(violations).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: 'max_keyword_repeats', severity: 'major', detail: expect.stringContaining('Bash') }),
      expect.objectContaining({ rule: 'max_keyword_repeats', severity: 'major', detail: expect.stringContaining('release notes') }),
      expect.objectContaining({ rule: 'protected_terms', severity: 'major', detail: expect.stringContaining('regional utility client') })
    ]))
  })
})

describe('resume strictness', () => {
  it('uses resume text and notes while excluding raw chat from own_facts evidence', async () => {
    const resume = join(temp, 'resumes', 'earlier', 'versions', 'v1')
    await mkdir(resume, { recursive: true })
    await Promise.all([
      writeFile(join(resume, 'extracted.txt'), 'Originally built for 4321 users.'),
      writeFile(join(temp, 'notes', 'added.md'), '---\ntitle: "Note"\ndate: 2099-01-01\n---\nProcessed 643 orders.'),
      writeFile(join(temp, 'chat', 'added.jsonl'), '{"role":"user","text":"Logged 2135 jobs."}\n{"role":"assistant","text":"Maybe 98632 jobs."}\n')
    ])
    const body = structuredClone(baseline)
    body.experience[0].bullets[0] = { text: 'Built a service that handled 4321 users and 643 orders.', facts: [] }
    body.skills[0].items += ', C#'
    expect(await lintWorkspace(body, workspace, { baselineBody: baseline })).toEqual([])
    body.experience[0].bullets[0].text += ' Logged 2135 jobs and filled 98632 requests.'
    body.experience[0].org = 'Invented Company'
    body.education.school = 'Invented School'
    body.education.degree_line = 'Doctorate in Chemistry'
    const violations = await lintWorkspace(body, workspace, { baselineBody: baseline })
    expect(violations.filter(({ rule }) => rule === 'unknown_number').map(({ detail }) => detail)).toEqual([
      'Number 2135 is not supported by your material.', 'Number 98632 is not supported by your material.'
    ])
    expect(violations.map(({ rule }) => rule)).toEqual(expect.arrayContaining(['title_mismatch', 'unknown_school', 'unknown_degree']))
  })

  it('requires fact IDs only under strict checking', async () => {
    const body = structuredClone(baseline)
    body.experience[0].bullets[0].facts = []
    expect(await lintWorkspace(body, workspace, { strictness: 'strict' })).toContainEqual(
      expect.objectContaining({ rule: 'missing_fact_ids', where: 'experience[0].bullets[0]' }))
    expect(await lintWorkspace(body, workspace, { strictness: 'own_facts' })).toEqual([])
  })

  it('allows close rounding and a two-number total in loose mode', async () => {
    const source = structuredClone(baseline)
    source.summary = { text: 'Handled 13771 tickets and processed 27943 orders.', facts: [] }
    const body = structuredClone(baseline)
    body.experience[0].bullets[0] = { text: 'Handled 14000 tickets and processed 41714 items overall.', facts: [] }
    expect((await lintWorkspace(body, workspace, { baselineBody: source })).filter(({ rule }) => rule === 'unknown_number')).toHaveLength(2)
    expect(await lintWorkspace(body, workspace, { baselineBody: source, strictness: 'loose' })).toEqual([])
  })

  it('checks only My Rules in none mode', async () => {
    const body = structuredClone(baseline)
    body.experience[0].org = 'Invented Company'
    body.experience[0].title = 'Systems Engineer'
    body.education.degree_line = 'Doctorate in Chemistry | GPA: 8.74'
    body.experience[0].bullets[0] = { text: 'Built 678987 tools using C#.', facts: [] }
    expect(await lintWorkspace(body, workspace, { strictness: 'none' })).toEqual([])
    body.experience[0].bullets[0].text += ' Robust results.'
    expect(await lintWorkspace(body, workspace, { strictness: 'none' })).toEqual([
      expect.objectContaining({ rule: 'banned_phrase' })
    ])
  })

  it('applies keyword repeats only in strict mode and excludes identity, locations, organizations and dates', async () => {
    const body = structuredClone(baseline)
    const job = await readJson<JobDescription>(join(packageDir, '..', 'mock', 'fixtures', 'job_tql.json'))
    const { name } = await workspace.read('profile/identity.json')
    body.education.location = 'Lakeview, OR'
    for (const term of ['Lakeview', body.education.school, body.experience[0].org, name, '2029', 'release notes']) {
      job.other_keywords.push(term)
      body.experience[0].bullets[0].text += ' ' + (term + ' ').repeat(4)
    }
    const repeats = (strictness: 'strict' | 'own_facts') => lintWorkspace(body, workspace, { job, strictness })
      .then((issues) => issues.filter(({ rule }) => rule === 'max_keyword_repeats'))
    expect(await repeats('own_facts')).toEqual([])
    expect(await repeats('strict')).toEqual([expect.objectContaining({ detail: expect.stringContaining('release notes') })])
  })
})
