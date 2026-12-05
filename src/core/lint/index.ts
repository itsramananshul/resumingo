import type { Fact, Identity, JobDescription, MyRules, ResumeBody, ResumeStrictness, Skills } from '../../shared/types'
import type { AppliedGraduationOverride, RunOptions, RunRequirement } from '../../shared/run'
import { expandKeyword, normalize, phraseRegex } from '../ats/normalize'
import { extractNumbers } from '../import/seed'
import { bodyBullets } from '../resume/body-paths'
import type { Workspace } from '../workspace'
import { materialQuotes, readTailoringMaterial } from './material'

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
  graduationOverride?: AppliedGraduationOverride
  strictness?: ResumeStrictness
  requirements?: RunRequirement[]
  gapChoices?: string[]
  material?: Awaited<ReturnType<typeof readTailoringMaterial>>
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

export function lint(body: ResumeBody, context: LintContext): LintViolation[] {
  const { facts, skills, identity, rules, job, baselineBody, graduationOverride,
    strictness = 'own_facts', requirements, material, gapChoices = [] } = context
  const strict = strictness === 'strict'
  const includedTerms = new Set(gapChoices.map(normalize))
  const factChecks = strictness !== 'none'
  const sources = [...(material?.bodies ?? []), ...(baselineBody ? [baselineBody] : [])]
  const userText = [...(material?.texts ?? []), ...facts.flatMap(({ text, sources }) => [text, ...materialQuotes(sources)]),
    ...sources.flatMap((source) => renderableStrings(source, bodyBullets(source)).map(([, text]) => text)),
    ...sources.flatMap(({ summary }) => summary ? [summary.text] : []), ...inventoryTerms(skills)].join('\n')
  const protectedClaims = [...facts.map(({ text }) => text),
    ...sources.flatMap((source) => bodyBullets(source).map(({ text }) => text))]
  const gpaAnswer = requirements?.find(({ kind }) => kind === 'gpa')?.answer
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
  if (gpaAnswer?.value) extractNumbers(gpaAnswer.value).forEach((number) => approvedNumbers.add(number))
  if (graduationOverride) extractNumbers(graduationOverride.value).forEach((number) => approvedNumbers.add(number))
  const canonicalNumber = (number: string) => number.replaceAll(',', '')
  const ownNumbers = new Set([...approvedNumbers, ...extractNumbers(userText)].map(canonicalNumber))
  const numericValues = [...ownNumbers].map(Number).filter(Number.isFinite).sort((a, b) => a - b)
  const near = (value: number, target: number) => Math.abs(value - target) <= Math.abs(target) * 0.1 + Number.EPSILON
  const supportedNumber = (number: string): boolean => {
    const key = canonicalNumber(number)
    if (ownNumbers.has(key)) return true
    if (strictness !== 'loose') return false
    const value = Number(key)
    if (!Number.isFinite(value)) return false
    if (numericValues.some((target) => near(value, target))) return true
    for (let left = 0, right = numericValues.length - 1; left < right;) {
      const total = numericValues[left] + numericValues[right]
      if (near(value, total)) return true
      if (total < value) left += 1
      else right -= 1
    }
    return false
  }
  const baseDates = [...(baselineBody?.projects.map(({ date }) => date) ?? []),
    ...(baselineBody?.experience.map(({ dates }) => dates) ?? [])]
  const baseYears = new Set(baseDates.flatMap(extractNumbers).filter((number) => /^\d{4}$/.test(number)))
  const checkNumbers = (text: string, where: string, skillNumbers: string[] = []) => {
    if (!factChecks) return
    for (const number of new Set(extractNumbers(text))) {
      // A version number can be part of the approved spelling of a skill, such as OAuth 2.0.
      const supported = strict ? approvedNumbers.has(number) || baseYears.has(number) || skillNumbers.includes(number)
        : supportedNumber(number)
      if (!supported && !gapChoices.some((term) => includesPhrase(text, term) && extractNumbers(term).includes(number))) {
        add('blocking', where, 'unknown_number', 'Number ' + number + (strict ? ' is not in the approved facts, identity or base dates.' : ' is not supported by your material.'))
      }
    }
  }
  const activeById = new Map(activeFacts.map((fact) => [fact.id, fact]))
  const verbs = new Map<string, number>()
  for (const bullet of bullets) {
    const { where, text } = bullet
    const compounds = text.replace(allow, '').match(/\b[A-Za-z]+-[A-Za-z]+\b/g)
    if (compounds) add('blocking', where, 'no_hyphen_compounds', compounds.join(', '))
    if (strict) checkNumbers(text, where)
    if (strict && !bullet.facts?.length) add('blocking', where, 'missing_fact_ids', 'Bullet has no fact IDs.')
    const unknownFacts = bullet.facts?.filter((id) => !activeById.has(id))
    if (strict && unknownFacts?.length) add('blocking', where, 'unknown_fact_ids', unknownFacts.join(', '))
    for (const term of Object.keys(rules.protected_terms ?? {})) {
      if ((bullet.facts?.some((id) => activeById.get(id)?.text.includes(term)) ||
          (!strict && protectedClaims.some((source) => source.includes(term) && similarClaim(source.replace(term, ''), text)))) &&
          !text.replace(/\*\*/g, '').includes(term)) add('major', where, 'protected_terms', 'Use the protected wording ' + term + '.')
    }
    const verb = text.split(/\s+/)[0]
    verbs.set(verb, (verbs.get(verb) ?? 0) + 1)
  }

  const inInventory = approvedSkillMatcher(skills)
  const numericSkillNames = inventoryTerms(skills).filter((term) => /\d/.test(term))
  if (strict) body.skills.forEach(({ items }, index) => {
    const where = 'skills[' + index + '].items'
    for (const item of items.split(',').map((part) => part.trim()).filter(Boolean)) {
      const approved = inInventory(item) || includedTerms.has(normalize(item))
      if (!approved) add('blocking', where, 'skill_not_in_inventory', item + ' is not a verified or comfortable skill.')
      const versionNumbers = numericSkillNames.filter((term) => normalize(term) === normalize(item)).flatMap(extractNumbers)
      checkNumbers(item, where, versionNumbers)
    }
  })
  for (const [where, text] of fields) {
    if (!strict && factChecks) checkNumbers(text, where)
    if (strict && /^awards\[\d+\]\.text$|^projects\[\d+\]\.date$/.test(where)) checkNumbers(text, where)
    if (rules.show_scholarship_amounts === false && /^(?:education\.bullets|awards)\[/.test(where) && /\$\s*\d/.test(text)) {
      add('blocking', where, 'show_scholarship_amounts', 'Remove the dollar amount.')
    }
    for (const phrase of rules.banned_phrases ?? []) {
      if (phrase && new RegExp('\\b' + escapeRegex(phrase) + '\\b', 'i').test(text)) add('major', where, 'banned_phrase', phrase)
    }
    if (strict && /\b(?:I|my|me)\b/i.test(text)) add('major', where, 'first_person', text)
  }
  if (strict && rules.max_keyword_repeats !== undefined) {
    const keywords = new Map(inventoryTerms(skills).map((term) => [normalize(term), { term, aliases: [] as string[] }]))
    for (const item of [...(job?.hard_skills ?? []), ...(job?.other_keywords ?? []).map((term) => ({ term, aliases: [] }))]) {
      keywords.set(normalize(item.term), item)
    }
    const excluded = excludedKeywords(body, identity, job)
    for (const { term, aliases } of keywords.values()) {
      if (excluded(term)) continue
      const forms = [...new Set([term, ...aliases].filter((alias) => !excluded(alias)).map(normalize).filter(Boolean))].sort((a, b) => b.length - a.length)
      if (!forms.length) continue
      const pattern = new RegExp(forms.map((form) => phraseRegex(form).source).join('|'), 'gu')
      const count = fields.filter(([where]) => !/\.(?:date|dates|location|org|school)$/.test(where))
        .reduce((total, [, text]) => total + (normalize(text).match(pattern)?.length ?? 0), 0)
      if (count > rules.max_keyword_repeats) add('major', 'body', 'max_keyword_repeats',
        term + ' appears ' + count + ' times (limit ' + rules.max_keyword_repeats + ').')
    }
  }

  if (factChecks) {
    const gpa = body.education.degree_line.match(/\bGPA\s*:?\s*(\d+(?:\.\d+)?)/i)?.[1]
    const expectedGpa = gpaAnswer?.value ?? identity.education.gpa
    const matchesGpa = strict && !gpaAnswer ? gpa === expectedGpa : Number(gpa) === Number(expectedGpa)
    if ((gpa && expectedGpa && !matchesGpa) ||
        (gpa && gpaAnswer && !expectedGpa) || (!gpa && gpaAnswer && expectedGpa)) {
      add('blocking', 'education', 'gpa_mismatch', 'GPA ' + (gpa ?? '(missing)') + ' does not match ' +
        (gpaAnswer ? 'your answer' : 'the profile') + ' (' + (expectedGpa || 'no GPA') + ').')
    }
    const graduationAnswer = requirements?.find(({ kind }) => kind === 'graduation')?.answer
    const graduation = graduationOverride?.value ?? graduationAnswer?.value ?? identity.education.graduation
    if (graduation && body.education.date !== graduation) {
      add('blocking', 'education', 'graduation_mismatch', body.education.date + ' vs ' +
        (graduationOverride || graduationAnswer ? 'run date ' : 'profile ') + graduation)
    }
    if (!strict) {
      const school = body.education.school
      const degree = body.education.degree_line.split(/\s*(?:\||,)?\s*\bGPA\b/i)[0].trim()
      if (school && !hasClaim(school, [identity.education.school, ...sources.map(({ education }) => education.school)], userText)) {
        add('blocking', 'education.school', 'unknown_school', school + ' is missing from your material.')
      }
      if (degree && !hasClaim(degree, [identity.education.degree, ...sources.map(({ education }) =>
        education.degree_line.split(/\s*\|\s*GPA\b/i)[0])], userText)) {
        add('blocking', 'education.degree_line', 'unknown_degree', degree + ' is missing from your material.')
      }
    }
    for (const entry of body.experience) {
      const same = (a: string, b: string) => strict ? a === b : normalize(a) === normalize(b)
      const knownRoles = [...identity.roles, ...(!strict ? sources.flatMap(({ experience }) => experience) : [])]
      const roles = knownRoles.filter((role) => same(role.org, entry.org))
      const titles = roles.filter((role) => same(role.title, entry.title))
      const textEvidence = !strict && userText.split(/\r?\n/).some((line) =>
        includesPhrase(line, entry.org) && includesPhrase(line, entry.title))
      if (!titles.length && !textEvidence) {
        add('blocking', entry.org, 'title_mismatch', entry.title + ' vs ' +
          (strict ? 'profile ' : 'your material ') +
          (roles.map((role) => role.title).join(', ') || '(no role for this organization)'))
      }
      const eligibleDates = (titles.length ? titles : roles).map((role) => role.dates).filter((date) => strict || date)
      if (eligibleDates.length && !eligibleDates.some((date) => same(date, entry.dates)) &&
          !(textEvidence && includesPhrase(userText, entry.dates))) {
        add('blocking', entry.org, 'dates_mismatch', entry.dates + ' vs ' + eligibleDates.join(', '))
      }
    }
  }
  for (const title of rules.banned_titles ?? []) {
    if (new RegExp('\\b' + escapeRegex(title) + '\\b', 'i').test(allText)) {
      add('blocking', 'body', 'banned_title', title)
    }
  }
  const maxVerbs = rules.max_bullets_per_opening_verb ?? 2
  for (const [verb, count] of verbs) {
    if (strict && count > maxVerbs) add('minor', 'body', 'verb_repeat', verb + ' starts ' + count + ' bullets')
  }
  return violations
}

function similarClaim(source: string, candidate: string): boolean {
  const terms = (text: string) => new Set(normalize(text).split(' ').filter((word) => word.length > 3))
  const before = terms(source)
  const after = terms(candidate)
  const common = [...before].filter((word) => after.has(word)).length
  return common >= 3 && common >= Math.min(before.size, after.size) * 0.6
}

function includesPhrase(text: string, value: string): boolean {
  const phrase = normalize(value)
  return !!phrase && phraseRegex(phrase).test(normalize(text))
}

function hasClaim(value: string, known: string[], text: string): boolean {
  const degreeAliases = (input: string) => normalize(input)
    .replace(/\b(?:bachelor(?: s)? of science|bachelor(?: s)? in science|b s|bsc)\b/g, 'bs')
    .replace(/\b(?:master(?: s)? of science|master(?: s)? in science|m s|msc)\b/g, 'ms')
    .replace(/\b(?:bachelor(?: s)? of arts|b a)\b/g, 'ba')
  return known.some((claim) => degreeAliases(claim) === degreeAliases(value)) || includesPhrase(text, value)
}

export function excludedKeywords(body: ResumeBody, identity: Identity, job?: JobDescription): (value: string) => boolean {
  const fields = [identity.name, identity.education.school, body.education.school, body.education.location,
    body.education.date, identity.education.graduation, job?.company, job?.location,
    ...identity.roles.flatMap(({ org, dates }) => [org, dates]),
    ...body.experience.flatMap(({ org, location, dates }) => [org, location, dates]),
    ...body.projects.map(({ date }) => date)]
  const exclusions = fields.filter((value): value is string => !!value)
  return (value) => exclusions.some((entry) => includesPhrase(entry, value))
}

export async function lintWorkspace(body: ResumeBody, workspace: Workspace,
  context: Pick<LintContext, 'job' | 'baselineBody' | 'graduationOverride' | 'requirements' | 'strictness' | 'gapChoices'> &
    { options?: Pick<RunOptions, 'strictness'> } = {},
  read: Workspace['read'] = (key) => workspace.read(key)): Promise<LintViolation[]> {
  const [profile, skills, identity, rules, settings] = await Promise.all([
    read('profile/profile.json'),
    read('profile/skills.json'),
    read('profile/identity.json'),
    read('rules/my_rules.json'),
    read('settings.json')
  ])
  const strictness = context.options?.strictness ?? context.strictness ?? settings.resume.strictness ?? 'own_facts'
  const material = strictness === 'own_facts' || strictness === 'loose' ? await readTailoringMaterial(workspace) : undefined
  return lint(body, { facts: profile.facts, skills, identity, rules, ...context, strictness, material })
}
