import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createModelService } from '../src/core/models'
import { buildPromptContext, fillPrompt } from '../src/core/prompts'
import { openWorkspace } from '../src/core/workspace'
import type { Fact } from '../src/shared/types'
import { packageDir } from './fixtures'

let directory: string
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'resume-tailor-prompt-test-')) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

it('fills repeated and empty variables and appends app notes without substituting user text', () => {
  expect(fillPrompt('A {{VALUE}}, B {{EMPTY}}, C {{VALUE}}.\n', { VALUE: '{{FROM_INPUT}}', EMPTY: '' }, 'A note.'))
    .toBe('A {{FROM_INPUT}}, B , C {{FROM_INPUT}}.\n\n## App notes\n\nA note.\n')
  expect(fillPrompt('Line\n', {})).toBe('Line\n')
  expect(() => fillPrompt('{{MISSING}} {{MISSING}} {{ALSO_MISSING}}', {}))
    .toThrow('Missing prompt variables: MISSING, ALSO_MISSING')
})

it('reports unfilled template placeholders from the model service', async () => {
  const { workspace } = await openWorkspace(directory, packageDir)
  const mockSettings = { ...await workspace.read('settings.json'), mock_mode: true }
  await workspace.write('settings.json', mockSettings)
  const settings = await workspace.read('settings.json')
  const models = createModelService({ workspace, packageDir, settings })
  await expect(models.runRole('job_extractor', '01_extract_job', { APPLY_URL: '' }, { cwd: directory }))
    .rejects.toThrow('Missing prompt variables: JOB_DESCRIPTION')
})

it('builds the shared prompt values from the current workspace files', async () => {
  const { workspace } = await openWorkspace(directory, packageDir)
  const fact: Fact = { id: 'F1', section: 'Work', text: 'Fixed a bug.', numbers: [], sources: [], status: 'active', created: '', updated: '' }
  const identity = await workspace.read('profile/identity.json')
  identity.education.gpa = '3.70'
  const checks = await workspace.read('rules/ats_checks.json')
  checks.checks[0].weight = 17
  const settings = await workspace.read('settings.json')
  settings.resume.bullet_budget = 10
  await Promise.all([
    workspace.write('profile/profile.json', { facts: [fact, { ...fact, id: 'F2', status: 'archived' }] }),
    workspace.write('profile/identity.json', identity),
    workspace.write('profile/skills.json', {
      verified: [{ skill: 'TypeScript', category: 'Languages', evidence: ['F1'] }],
      comfortable: [{ skill: 'Git', category: 'Tools', evidence: [] }],
      never_claim: ['COBOL'],
      soft: [{ competency: 'Mentoring', evidence: ['F1'] }]
    }),
    workspace.writeText('rules/my_rules.md', 'My current rules.\n'),
    workspace.writeText('rules/style_rules.md', 'Current style rules.\n'),
    workspace.writeText('rules/ats_rules.md', 'Current ATS rules.\n'),
    workspace.write('rules/ats_checks.json', checks),
    workspace.write('settings.json', settings)
  ])
  const context = await buildPromptContext(workspace)
  expect(context.PROFILE_FACTS).toBe('F1 [Work]: Fixed a bug.')
  expect(JSON.parse(context.IDENTITY_JSON)).toEqual(identity)
  expect(context.SKILLS_INVENTORY).toBe([
    '### Verified\n- TypeScript [Languages] (evidence: F1)',
    '### Comfortable\n- Git [Tools]',
    '### Never claim\n- COBOL',
    '### Soft skills\n- Mentoring (evidence: F1)'
  ].join('\n\n'))
  expect(context).toMatchObject({ MY_RULES: 'My current rules.\n', STYLE_RULES: 'Current style rules.\n', ATS_RULES_TEXT: 'Current ATS rules.\n' })
  expect(JSON.parse(context.FIXED_CHECKS_JSON)).toEqual(checks)
  expect(JSON.parse(context.SETTINGS_JSON)).toEqual(settings)
})
