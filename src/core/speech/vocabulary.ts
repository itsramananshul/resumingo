import type { Workspace } from '../workspace'

export interface VocabularySource {
  name: string
  orgs: string[]
  projectNames: string[]
  factTerms: string[]
  skills: string[]
}

const ALWAYS = ['GPA', 'LaTeX', 'Codex']
const MAX_TOKENS = 200
const GENERIC_SECTIONS = new Set([
  'identity facts', 'education', 'experience', 'projects', 'awards', 'skills',
  'technical skills', 'leadership', 'community', 'other', 'other software projects'
])

/** Whisper's base.en initial prompt is capped at 224 tokens; estimate roughly 4 chars per token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

/** Build the initial prompt fed to whisper so names and tech terms come out right. */
export function buildVocabularyPrompt(source: VocabularySource): string {
  const groups = [
    ALWAYS,
    source.name ? [source.name] : [],
    source.orgs,
    source.projectNames,
    source.factTerms,
    source.skills
  ]
  const seen = new Set<string>()
  const terms: string[] = []
  for (const group of groups) {
    for (const raw of group) {
      const term = String(raw).replace(/\s+/g, ' ').trim()
      if (!term || term.length > 40 || !/\p{L}/u.test(term)) continue
      const key = term.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      terms.push(term)
    }
  }
  let prompt = ''
  for (const term of terms) {
    const candidate = prompt ? prompt + ', ' + term : term
    if (estimateTokens(candidate) > MAX_TOKENS) break
    prompt = candidate
  }
  return prompt
}

/** Read the workspace profile and build the vocabulary from identity, facts and skills. */
export async function buildVocabularyPromptFromWorkspace(workspace: Workspace): Promise<string> {
  const [identity, skills, profile] = await Promise.all([
    workspace.read('profile/identity.json'),
    workspace.read('profile/skills.json'),
    workspace.read('profile/profile.json')
  ])
  const orgs = identity.roles.map(({ org }) => org)
  const factTerms: string[] = []
  const projectNames: string[] = []
  for (const fact of profile.facts) {
    const segments = fact.section.split('/').map((segment) => segment.trim()).filter(Boolean)
    for (const segment of segments) {
      const key = segment.toLowerCase().replace(/\s*\(.*\)\s*$/, '')
      if (!key || GENERIC_SECTIONS.has(key)) continue
      if (fact.section.includes('/')) projectNames.push(segment)
      else factTerms.push(segment)
    }
  }
  const skillNames = [...skills.verified, ...skills.comfortable].map(({ skill }) => skill)
  return buildVocabularyPrompt({
    name: identity.name,
    orgs: [...new Set(orgs)],
    projectNames: [...new Set(projectNames)],
    factTerms: [...new Set(factTerms)],
    skills: skillNames
  })
}
