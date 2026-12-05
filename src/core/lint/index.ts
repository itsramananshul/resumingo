import type { Fact, Identity, JobDescription, MyRules, ResumeBody, Skills } from '../../shared/types'
import { expandKeyword, normalize, phraseRegex } from '../ats/normalize'
import { extractNumbers } from '../import/seed'
import { bodyBullets } from '../resume/body-paths'
import type { Workspace } from '../workspace'

export interface LintViolation {
  severity: 'blocking' | 'major' | 'minor'
  where: string
  rule: string
  detail: string
}

export interface LintContext {
  facts: readonly Fact[]
  skills: Skills
  identity: Identity
  rules: MyRules
  job?: JobDescription
  baselineBody?: ResumeBody
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&')

function renderableStrings(body: ResumeBody, bullets: ReturnType<typeof bodyBullets>): [string, string][] {
  return [
    ...Object.entries(body.education).flatMap(([key, value]): [string, string][] =>
      typeof value === 'string' ? [['education.' + key, value]] : []),
    ...body.experience.flatMap(({ org, location, title, dates }, index): [string, string][] =>
      [['org', org], ['location', location], ['title', title], ['dates', dates]].map(([key, value]) => ['experience[' + index + '].' + key, value])),
    ...body.projects.flatMap(({ name, subtitle, date }, index): [string, string][] =>
      [['name', name], ['subtitle', subtitle], ['date', date]].map(([key, value]) => ['projects[' + index + '].' + key, value])),
    ...body.awards.flatMap(({ label, text }, index): [string, string][] =>
      [['awards[' + index + '].label', label], ['awards[' + index + '].text', text]]),
    ...body.skills.flatMap(({ label, items }, index): [string, string][] =>
      [['skills[' + index + '].label', label], ['skills[' + index + '].items', items]]),
    ...bullets.map(({ where, text }): [string, string] => [where, text])
  ]
}

function inventoryTerms(skills: Skills): string[] {
  return [...skills.verified, ...skills.comfortable].flatMap(({ skill }) =>
    skill.replace(/\s*\([^)]*\)/g, '').split(',').flatMap((item) =>
      /^\s*CI\/CD\s*$/i.test(item) ? [item.trim()] : item.split('/').map((part) => part.trim())
    ).filter(Boolean))
}

export function approvedSkillMatcher(skills: Skills): (text: string) => boolean {
  const allowed = new Set([...inventoryTerms(skills), ...[...skills.verified, ...skills.comfortable].flatMap(({ skill }) =>
    skill.split(',').flatMap((item) => [item, ...item.split('/')]))].flatMap((term) => expandKeyword(term)))
  return (text) => expandKeyword(text).some((form) => allowed.has(form))
}

function forbiddenTerms(skill: string): string[] {
  if (!skill.includes('/')) return [skill]
  const parts = skill.split('/').flatMap((part) =>
    part.match(/\p{Lu}[\p{L}\p{N}+#.]*(?:\s+\p{Lu}[\p{L}\p{N}+#.]*)*/gu) ?? []
  )
  return [...new Set([skill, ...parts])]
}

export function lint(body: ResumeBody, { facts, skills, identity, rules, job, baselineBody }: LintContext): LintViolation[] {
  const violations: LintViolation[] = []
  const add = (severity: LintViolation['severity'], where: string, rule: string, detail: string): void => {
    violations.push({ severity, where, rule, detail })
  }
  const bullets = bodyBullets(body)
  if (body.summary?.text) bullets.unshift({ where: 'summary', ...body.summary })
  const fields = renderableStrings(body, bullets).map(([where, text]) => [where, text.replace(/\*\*/g, '')] as const)
  const allText = fields.map(([, text]) => text).join('\n')
  if (/[\u2013\u2014]|--/.test(allText)) {
    add('blocking', 'body', 'no_dashes', 'Em dash, en dash or -- found.')
  }

  const allow = new RegExp((rules.hyphen_allow ?? []).map(escapeRegex).join('|') || '$^', 'g')
  const activeFacts = facts.filter(({ status }) => status === 'active')
  const approvedNumbers = new Set([...activeFacts.flatMap(({ text }) => extractNumbers(text)), ...extractNumbers(JSON.stringify(identity))])
  const baseDates = [...(baselineBody?.projects.map(({ date }) => date) ?? []),
    ...(baselineBody?.experience.map(({ dates }) => dates) ?? [])]
  const baseYears = new Set(baseDates.flatMap(extractNumbers).filter((number) => /^\d{4}$/.test(number)))
  const checkNumbers = (text: string, where: string, skillNumbers: string[] = []) => {
    for (const number of new Set(extractNumbers(text))) {
      // A version number can be part of the approved spelling of a skill, such as OAuth 2.0.
      if (!approvedNumbers.has(number) && !baseYears.has(number) && !skillNumbers.includes(number)) {
        add('blocking', where, 'unknown_number', 'Number ' + number + ' is not in the approved facts, identity or base dates.')
      }
    }
  }
  const activeById = new Map(activeFacts.map((fact) => [fact.id, fact]))
  const verbs = new Map<string, number>()
  for (const bullet of bullets) {
    const { where, text } = bullet
    const compounds = text.replace(allow, '').match(/\b[A-Za-z]+-[A-Za-z]+\b/g)
    if (compounds) add('blocking', where, 'no_hyphen_compounds', compounds.join(', '))
    checkNumbers(text, where)
    if (!bullet.facts?.length) add('blocking', where, 'missing_fact_ids', 'Bullet has no fact IDs.')
    const unknownFacts = bullet.facts?.filter((id) => !activeById.has(id))
    if (unknownFacts?.length) add('blocking', where, 'unknown_fact_ids', unknownFacts.join(', '))
    for (const term of Object.keys(rules.protected_terms ?? {})) {
      if (bullet.facts?.some((id) => activeById.get(id)?.text.includes(term)) &&
          !text.replace(/\*\*/g, '').includes(term)) add('major', where, 'protected_terms', 'Use the protected wording ' + term + '.')
    }
    const verb = text.split(/\s+/)[0]
    verbs.set(verb, (verbs.get(verb) ?? 0) + 1)
  }

  const inInventory = approvedSkillMatcher(skills)
  const numericSkillNames = inventoryTerms(skills).filter((term) => /\d/.test(term))
  body.skills.forEach(({ items }, index) => {
    const where = 'skills[' + index + '].items'
    for (const item of items.split(',').map((part) => part.trim()).filter(Boolean)) {
      const approved = inInventory(item)
      if (!approved) add('blocking', where, 'skill_not_in_inventory', item + ' is not a verified or comfortable skill.')
      const versionNumbers = numericSkillNames.filter((term) => normalize(term) === normalize(item)).flatMap(extractNumbers)
      checkNumbers(item, where, versionNumbers)
    }
  })
  for (const [where, text] of fields) {
    if (/^awards\[\d+\]\.text$|^projects\[\d+\]\.date$/.test(where)) checkNumbers(text, where)
    if (rules.show_scholarship_amounts === false && /^(?:education\.bullets|awards)\[/.test(where) && /\$\s*\d/.test(text)) {
      add('blocking', where, 'show_scholarship_amounts', 'Remove the dollar amount.')
    }
    for (const phrase of rules.banned_phrases ?? []) {
      if (phrase && new RegExp('\\b' + escapeRegex(phrase) + '\\b', 'i').test(text)) add('major', where, 'banned_phrase', phrase)
    }
    if (/\b(?:I|my|me)\b/i.test(text)) add('major', where, 'first_person', text)
  }
  if (rules.max_keyword_repeats !== undefined) {
    const keywords = new Map(inventoryTerms(skills).map((term) => [normalize(term), { term, aliases: [] as string[] }]))
    for (const item of [...(job?.hard_skills ?? []), ...(job?.other_keywords ?? []).map((term) => ({ term, aliases: [] }))]) {
      keywords.set(normalize(item.term), item)
    }
    for (const { term, aliases } of keywords.values()) {
      const forms = [...new Set([term, ...aliases].map(normalize).filter(Boolean))].sort((a, b) => b.length - a.length)
      if (!forms.length) continue
      const pattern = new RegExp(forms.map((form) => phraseRegex(form).source).join('|'), 'gu')
      const count = fields.reduce((total, [, text]) => total + (normalize(text).match(pattern)?.length ?? 0), 0)
      if (count > rules.max_keyword_repeats) add('major', 'body', 'max_keyword_repeats',
        term + ' appears ' + count + ' times (limit ' + rules.max_keyword_repeats + ').')
    }
  }

  const gpa = body.education.degree_line.match(/GPA:?\s*([\d.]+)/i)
  if (gpa && identity.education.gpa && gpa[1] !== identity.education.gpa) {
    add('blocking', 'education', 'gpa_mismatch', 'GPA ' + gpa[1] + ' does not match the profile (' + identity.education.gpa + ')')
  }
  if (identity.education.graduation && body.education.date !== identity.education.graduation) {
    add('blocking', 'education', 'graduation_mismatch', body.education.date + ' vs profile ' + identity.education.graduation)
  }
  for (const entry of body.experience) {
    const roles = identity.roles.filter((role) => role.org === entry.org)
    const titles = roles.filter((role) => role.title === entry.title)
    if (!titles.length) {
      add('blocking', entry.org, 'title_mismatch', entry.title + ' vs profile ' +
        (roles.map((role) => role.title).join(', ') || '(no approved role for this organization)'))
    }
    const eligibleDates = (titles.length ? titles : roles).map((role) => role.dates)
    if (eligibleDates.length && !eligibleDates.includes(entry.dates)) {
      add('blocking', entry.org, 'dates_mismatch', entry.dates + ' vs profile ' + eligibleDates.join(', '))
    }
  }
  for (const title of rules.banned_titles ?? []) {
    if (new RegExp('\\b' + escapeRegex(title) + '\\b', 'i').test(allText)) {
      add('blocking', 'body', 'banned_title', title)
    }
  }
  for (const skill of skills.never_claim) {
    const found = forbiddenTerms(skill).find((term) => term && new RegExp(
      '(?<![\\p{L}\\p{N}])' + escapeRegex(term) + '(?![\\p{L}\\p{N}]|[^\\S\\n]+\\d{4}\\b)', 'iu'
    ).test(allText))
    if (found) add('blocking', 'body', 'never_claim_skill', found)
  }
  const maxVerbs = rules.max_bullets_per_opening_verb ?? 2
  for (const [verb, count] of verbs) {
    if (count > maxVerbs) add('minor', 'body', 'verb_repeat', verb + ' starts ' + count + ' bullets')
  }
  return violations
}

export async function lintWorkspace(body: ResumeBody, workspace: Workspace,
  context: Pick<LintContext, 'job' | 'baselineBody'> = {}): Promise<LintViolation[]> {
  const [profile, skills, identity, rules] = await Promise.all([
    workspace.read('profile/profile.json'),
    workspace.read('profile/skills.json'),
    workspace.read('profile/identity.json'),
    workspace.read('rules/my_rules.json')
  ])
  return lint(body, { facts: profile.facts, skills, identity, rules, ...context })
}
