import type { Skill, Skills } from '../../shared/types'
import type { Workspace } from '../workspace'

export type PromptContext = {
  PROFILE_FACTS: string
  IDENTITY_JSON: string
  SKILLS_INVENTORY: string
  MY_RULES: string
  STYLE_RULES: string
  ATS_RULES_TEXT: string
  FIXED_CHECKS_JSON: string
  SETTINGS_JSON: string
}

function renderSkills(skills: Skills): string {
  function evidence(ids: string[]): string {
    return ids.length ? ` (evidence: ${ids.join(', ')})` : ''
  }

  function skillLine({ skill, category, evidence: ids }: Skill): string {
    return `${skill}${category ? ` [${category}]` : ''}${evidence(ids)}`
  }

  const sections: [string, string[]][] = [
    ['Verified', skills.verified.map(skillLine)],
    ['Comfortable', skills.comfortable.map(skillLine)],
    ['Never claim', skills.never_claim],
    ['Soft skills', skills.soft.map(({ competency, evidence: ids }) => competency + evidence(ids))]
  ]
  return sections.map(([title, entries]) =>
    `### ${title}\n${entries.length ? entries.map((entry) => '- ' + entry).join('\n') : '- None'}`
  ).join('\n\n')
}

export async function buildPromptContext(workspace: Workspace): Promise<PromptContext> {
  const [profile, identity, skills, myRules, styleRules, atsRules, checks, settings] = await Promise.all([
    workspace.read('profile/profile.json'),
    workspace.read('profile/identity.json'),
    workspace.read('profile/skills.json'),
    workspace.readText('rules/my_rules.md'),
    workspace.readText('rules/style_rules.md'),
    workspace.readText('rules/ats_rules.md'),
    workspace.read('rules/ats_checks.json'),
    workspace.read('settings.json')
  ])

  return {
    PROFILE_FACTS: profile.facts.filter(({ status }) => status === 'active')
      .map(({ id, section, text }) => `${id} [${section}]: ${text.replace(/\r?\n/g, ' ')}`).join('\n'),
    IDENTITY_JSON: JSON.stringify(identity, null, 2),
    SKILLS_INVENTORY: renderSkills(skills),
    MY_RULES: myRules,
    STYLE_RULES: styleRules,
    ATS_RULES_TEXT: atsRules,
    FIXED_CHECKS_JSON: JSON.stringify(checks, null, 2),
    SETTINGS_JSON: JSON.stringify(settings, null, 2)
  }
}
