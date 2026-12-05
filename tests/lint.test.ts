import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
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
    expect((await lintWorkspace(baseline, workspace)).filter(({ severity }) => severity !== 'minor')).toEqual([])
    const seed = await loadSeed(packageDir)
    expect(seed.facts.length).toBeGreaterThanOrEqual(50)
    expect(seed.facts.find(({ id }) => id === 'O9')?.sources[0]).toMatchObject({ type: 'seed', quote: expect.stringContaining('320') })
    expect(seed.skills.verified.find(({ skill }) => skill === 'TypeScript')?.evidence).toEqual(['B3', 'V4'])
    expect(seed.skills.never_claim).toContain('Scrum')
  })

  const cases: [string, (body: ResumeBody) => void][] = [
    ['title_mismatch', (body) => { body.experience[0].title = 'Systems Engineer' }],
    ['dates_mismatch', (body) => { body.experience[0].dates = 'Present' }],
    ['gpa_mismatch', (body) => { body.education.degree_line = body.education.degree_line.replace(/[\d.]+$/, '4.00') }],
    ['banned_title', (body) => { body.experience[0].title = 'Engineering Lead' }],
    ['no_dashes', (body) => { body.experience[0].bullets[0].text += ' \u2014 more' }],
    ['never_claim_skill', (body) => { body.skills[0].items += ', C#' }],
    ['never_claim_skill', (body) => { body.skills[0].items += ', Scrum' }],
    ['unknown_number', (body) => { body.experience[0].bullets[0].text += ' 89673152' }]
  ]
  it.each(cases)('blocks %s', async (rule, change) => {
    const body = structuredClone(baseline)
    change(body)
    expect(await lintWorkspace(body, workspace)).toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: 'blocking', rule })
    ]))
  })

  it('ignores a season followed immediately by a year and rejects archived fact IDs', async () => {
    expect((await lintWorkspace(baseline, workspace)).filter(({ rule }) => rule === 'never_claim_skill')).toEqual([])
    const original = await workspace.read('profile/profile.json')
    try {
      const id = baseline.experience[0].bullets[0].facts[0]
      const facts = original.facts.map((fact) =>
        fact.id === id ? { ...fact, status: 'archived' as const } : fact)
      await workspace.write('profile/profile.json', { facts })
      expect(await lintWorkspace(baseline, workspace)).toContainEqual(expect.objectContaining({
        rule: 'unknown_fact_ids', severity: 'blocking', detail: id
      }))
    } finally {
      await workspace.write('profile/profile.json', original)
    }
  })

  it('matches compound inventory entries and ATS aliases and blocks unapproved skills', async () => {
    const body = structuredClone(baseline)
    body.skills[0].items = 'Go, Vue, SwiftUI, Jetpack Compose, Docker, Git, CI/CD, OAuth 2.0, semantic retrieval, MCP, JSON, JS, Postgres, CICD'
    expect((await lintWorkspace(body, workspace)).filter(({ rule }) => rule === 'skill_not_in_inventory')).toEqual([])
    body.skills[0].items += ', Unlisted Framework, OAuth 20'
    const violations = await lintWorkspace(body, workspace)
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
    const unknown = (await lintWorkspace(body, workspace, { baselineBody: base })).filter(({ rule }) => rule === 'unknown_number')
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
    const violations = await lintWorkspace(body, workspace)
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
    const violations = await lintWorkspace(body, workspace, { job })
    expect(violations.filter(({ rule }) => rule === 'show_scholarship_amounts').map(({ where }) => where).sort())
      .toEqual(['awards[0].text', 'education.bullets[0]'])
    expect(violations).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: 'max_keyword_repeats', severity: 'major', detail: expect.stringContaining('Bash') }),
      expect.objectContaining({ rule: 'max_keyword_repeats', severity: 'major', detail: expect.stringContaining('release notes') }),
      expect.objectContaining({ rule: 'protected_terms', severity: 'major', detail: expect.stringContaining('regional utility client') })
    ]))
  })
})
