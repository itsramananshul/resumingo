import type { JobDescription, JobHardSkill, ResumeBody, Skills } from '../../shared/types'
import type { KeywordResult } from './types'
import {
  clusterWords,
  countPhraseOccurrences,
  expandKeyword,
  matchesPhrase,
  matchesWord,
  normalize,
  stem
} from './normalize'

export interface ResumeSection {
  name: string
  text: string
}

/** Break the resume into named sections so a matched keyword can report where it matched. */
export function resumeSections(body: ResumeBody, headerText: string): ResumeSection[] {
  const sections: ResumeSection[] = [
    { name: 'Header', text: headerText },
    { name: 'Summary', text: body.summary?.text ?? '' },
    {
      name: 'Education',
      text: [body.education.school, body.education.location, body.education.degree_line, body.education.date,
        ...body.education.bullets.map((bullet) => bullet.text)].join('\n')
    },
    ...body.experience.map((entry) => ({
      name: entry.org,
      text: [entry.title, entry.dates, ...entry.bullets.map((bullet) => bullet.text)].join('\n')
    })),
    ...body.projects.map((project) => ({
      name: project.name.split(/[|/]/)[0]?.trim() || project.name,
      text: [project.name, project.subtitle, ...project.bullets.map((bullet) => bullet.text)].join('\n')
    })),
    { name: 'Technical Skills', text: body.skills.map((section) => section.items).join('\n') },
    { name: 'Awards', text: body.awards.map((award) => award.text).join('\n') }
  ]
  return sections.filter((section) => section.text.trim())
}

function findSection(sections: ResumeSection[], forms: string[]): string {
  const names: string[] = []
  for (const section of sections) {
    if (forms.some((form) => matchesPhrase(section.text, form))) names.push(section.name)
  }
  return names.length ? [...new Set(names)].join(', ') : 'Resume'
}

/** True when the keyword (term or any alias form) is a "never claim" skill. */
export function isNeverClaim(term: string, aliases: string[], neverClaim: string[]): boolean {
  const forms = expandKeyword(term, aliases)
  const forbidden = neverClaim.map(normalize).filter(Boolean)
  return forms.some((form) => forbidden.includes(form))
}

/** True when the keyword can be found in the verified or comfortable inventory. */
export function inInventory(forms: string[], skills: Skills): boolean {
  const inventory = [...skills.verified, ...skills.comfortable]
    .map((skill) => normalize(skill.skill))
    .filter(Boolean)
  return forms.some((form) => inventory.some((entry) => matchesPhrase(entry, form)))
}

/** Classify one hard skill as matched, addable (from the inventory) or gap. */
export function classifyKeyword(
  skill: JobHardSkill,
  resumeText: string,
  sections: ResumeSection[],
  skills: Skills
): KeywordResult {
  const forms = expandKeyword(skill.term, skill.aliases)
  if (isNeverClaim(skill.term, skill.aliases, skills.never_claim)) {
    return { term: skill.term, importance: skill.importance, status: 'gap', where: 'not on resume, not in inventory' }
  }
  const matched = forms.filter((form) => matchesPhrase(resumeText, form))
  if (matched.length) {
    return {
      term: skill.term,
      importance: skill.importance,
      status: 'matched',
      where: findSection(sections, matched),
      matchedPhrases: matched,
      occurrences: matched.reduce((sum, form) => sum + countPhraseOccurrences(resumeText, form), 0)
    }
  }
  if (inInventory(forms, skills)) {
    return { term: skill.term, importance: skill.importance, status: 'addable', where: 'in profile, not on resume' }
  }
  return { term: skill.term, importance: skill.importance, status: 'gap', where: 'not on resume, not in inventory' }
}

export interface HardSkillsResult {
  keywords: KeywordResult[]
  coverage: number
  status: 'good' | 'almost' | 'needs_work'
  repeatViolations: string[]
}

/** Evaluate keyword coverage with required keywords counting double. */
export function evaluateHardSkills(
  job: JobDescription,
  resumeText: string,
  sections: ResumeSection[],
  skills: Skills,
  options: { maxRepeats: number; good: number; almost: number }
): HardSkillsResult {
  const keywords = job.hard_skills.map((skill) => classifyKeyword(skill, resumeText, sections, skills))
  let covered = 0
  let total = 0
  for (const keyword of keywords) {
    const weight = keyword.importance === 'required' ? 2 : 1
    total += weight
    if (keyword.status !== 'gap') covered += weight
  }
  const coverage = total ? covered / total : 0
  const status: HardSkillsResult['status'] = coverage >= options.good
    ? 'good' : coverage >= options.almost ? 'almost' : 'needs_work'
  const repeatViolations = keywords
    .filter((keyword) => (keyword.occurrences ?? 0) > options.maxRepeats)
    .map((keyword) => keyword.term + ' appears ' + keyword.occurrences + ' times')
  return { keywords, coverage, status, repeatViolations }
}

/** Match the target job title against resume text: exact, close variant, or absent. */
export function matchJobTitle(resumeText: string, title: string): 'good' | 'almost' | 'needs_work' {
  const hay = normalize(resumeText)
  const needle = normalize(title)
  if (!needle) return 'needs_work'
  if (matchesPhrase(hay, needle)) return 'good'

  // Known cross-variant spellings, e.g. "Software Engineering Intern" vs "Software Development Intern".
  const variants: [string, string][] = [['engineering', 'development'], ['developer', 'engineer']]
  for (const [a, b] of variants) {
    for (const [from, to] of [[a, b], [b, a]] as [string, string][]) {
      const swapped = needle.replace(new RegExp('\\b' + from + '\\b', 'i'), to)
      if (swapped !== needle && matchesPhrase(hay, swapped)) return 'almost'
    }
  }

  // Close variant: a contiguous window of the same length with exactly one word different.
  const titleWords = needle.split(/\s+/).filter(Boolean)
  const hayWords = hay.split(/\s+/).filter(Boolean)
  if (titleWords.length >= 2 && hayWords.length >= titleWords.length) {
    for (let index = 0; index <= hayWords.length - titleWords.length; index += 1) {
      let differences = 0
      for (let offset = 0; offset < titleWords.length; offset += 1) {
        if (stem(hayWords[index + offset]) !== stem(titleWords[offset])) differences += 1
      }
      if (differences === 1) return 'almost'
    }
  }
  return 'needs_work'
}

/** True when any meaningful cluster word is evidenced in the resume text. */
export function clusterEvidenced(cluster: string, resumeText: string): string[] {
  return clusterWords(cluster).filter((word) => matchesWord(resumeText, word))
}
