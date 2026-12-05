import type { AtsStatus } from '../../shared/types'
import { excludedKeywords } from '../lint'
import { gpaFrom, minimumGpa } from '../pipeline/graduation'
import { extractNumbers } from '../import/seed'
import { checkParseIntegrity } from '../pdf/integrity'
import { checkLayout, groupLines, standardHeading } from '../pdf/layout'
import { bodyBullets } from '../resume/body-paths'
import { clusterEvidenced, evaluateHardSkills, matchJobTitle, resumeSections } from './keywords'
import type { CheckThresholds, DeterministicCheck, DeterministicInput, EligibilityFlag } from './types'
import { graduationMeets, parseGraduationWindow, parseMonthYear } from './window'

function thresholds(check: { [key: string]: unknown }, fallback: CheckThresholds): CheckThresholds {
  return {
    good: typeof check.good_threshold === 'number' ? check.good_threshold : fallback.good,
    almost: typeof check.almost_threshold === 'number' ? check.almost_threshold : fallback.almost
  }
}

function headerText(input: DeterministicInput): string {
  const firstPage = input.pdf.pages[0]
  if (!firstPage) return ''
  const lines = groupLines(firstPage)
  const firstSection = lines.findIndex(({ text }) => standardHeading.test(text))
  return lines.slice(0, firstSection < 0 ? 4 : firstSection).map(({ text }) => text).join('\n')
}

function parseIntegrityCheck(input: DeterministicInput): DeterministicCheck {
  const { pdf, identity, checks } = input
  const config = checks.checks.find(({ id }) => id === 'parse_integrity')!
  const report = checkParseIntegrity(pdf, {
    name: identity.name || undefined,
    email: identity.contact?.email,
    phone: identity.contact?.phone,
    requiredHeadings: ['Education', 'Experience', 'Projects', 'Skills']
  })
  const warnings = report.issues.filter(({ severity }) => severity === 'warning')
  const blockers = report.issues.filter(({ severity }) => severity === 'blocking')
  const status: AtsStatus = report.ok ? 'good' : 'blocked'
  const reason = report.ok
    ? 'Name, email and phone extract as plain text; standard headings are found; exactly 1 page; no hidden text.' +
      (warnings.length ? ' ' + warnings.length + ' warning(s): ' + warnings.map(({ detail }) => detail).join(' ') : '')
    : blockers.map(({ detail }) => detail).join(' ')
  const evidence = [
    'Name: ' + (identity.name || '(unknown)'),
    'Headings: Education, Experience, Projects, Skills',
    'Pages: ' + pdf.pageCount
  ]
  const fixes = warnings.some(({ rule }) => rule === 'header_icon_junk')
    ? ['Header icon glyphs extract as junk symbols; the ATS safe export removes them.']
    : []
  return {
    id: 'parse_integrity', label: config.label, method: 'deterministic', weight: config.weight,
    blocking: config.blocking, status, reason, evidence, fixes
  }
}

function jobTitleCheck(input: DeterministicInput): DeterministicCheck {
  const { pdf, job, settings, checks } = input
  const config = checks.checks.find(({ id }) => id === 'job_title_match')!
  const result = matchJobTitle(pdf.text, job.job_title)
  const status: AtsStatus = result
  const reason = result === 'good'
    ? "The exact title '" + job.job_title + "' appears in the resume text."
    : result === 'almost'
      ? "A close variant of '" + job.job_title + "' appears, but not the exact title."
      : "The exact title '" + job.job_title + "' does not appear in the resume text."
  const evidence = result === 'good'
    ? ["Title match: " + job.job_title]
    : ['No exact title match found']
  const fixes = settings.resume.job_title_rule === 'summary_line'
    ? ['Add an honest one line summary containing the exact title. Never rename a past role.']
    : ['The summary line rule is off; the title miss is shown honestly. Never rename a past role.']
  return { id: 'job_title_match', label: config.label, method: 'deterministic', weight: config.weight, status, reason, evidence, fixes }
}

export function educationCheck({ job, identity, checks, graduationOverride, requirements, body }:
  Pick<DeterministicInput, 'job' | 'identity' | 'checks' | 'graduationOverride' | 'requirements'> & Partial<Pick<DeterministicInput, 'body'>>): DeterministicCheck {
  const config = checks.checks.find(({ id }) => id === 'education_match')!
  const windowText = job.graduation_window.trim()
  const graduationAnswer = requirements?.find(({ kind }) => kind === 'graduation')?.answer
  const graduation = graduationOverride?.value ?? graduationAnswer?.value ?? body?.education.date ?? identity.education.graduation
  const overrideNote = graduationOverride && 'graduation date overridden by the user for this run (profile: ' +
    (graduationOverride.profile || 'unknown') + ')'
  const eligibility: EligibilityFlag[] = []
  const evidence: string[] = [identity.education.degree || 'Degree (unknown)']
  const fixes: string[] = []
  let status: AtsStatus = 'good'
  let reason = 'Degree and field match the posting.'

  const window = parseGraduationWindow(windowText)
  if (window) {
    const gradDate = parseMonthYear(graduation)
    evidence.push('Graduation: ' + (graduation || '(unknown)') + ' vs required ' + windowText)
    if (!gradDate) {
      status = 'almost'
      const note = 'Graduation date could not be read from ' + (graduationOverride ? 'the run override.' : 'the profile.')
      reason = 'Degree and field match. ' + note
      eligibility.push({ requirement: windowText, meets: 'unknown', note })
    } else if (graduationMeets(gradDate, window)) {
      reason = 'Degree and field match and graduation (' + graduation + ') is within the required window.'
      eligibility.push({ requirement: windowText, meets: 'yes', note: graduation + ' falls within the required window.' })
    } else {
      status = 'needs_work'
      reason = 'Degree and field match, but the required graduation window (' + windowText + ') is not met by ' +
        (graduation || 'the resume') + '.'
      fixes.push(graduationOverride ? 'Review the run date and the window before applying.' :
        'Never change the graduation date. Review the window before applying.')
      eligibility.push({
        requirement: windowText,
        meets: 'no',
        note: 'The resume says ' + (graduation || 'unknown') + '. ' + (graduationOverride
          ? 'Review the run date and the window before applying.' : 'Never change the date to pass; decide whether to apply.')
      })
    }
  } else if (windowText && graduationOverride) {
    status = 'almost'
    eligibility.push({ requirement: windowText, meets: 'unknown', note: 'The posting graduation window could not be read.' })
  }
  if (overrideNote) {
    reason += ' (' + overrideNote + ').'
    for (const flag of eligibility) {
      flag.note += ' (' + overrideNote + ').'
      flag.overridden = true
    }
  }

  const gpaRequirement = requirements?.find(({ kind }) => kind === 'gpa')
  const minimum = gpaRequirement?.suggested ?? minimumGpa(job.education_requirements)
  if (minimum) {
    const title = gpaRequirement?.posting ?? 'A minimum GPA of ' + minimum
    const actual = gpaRequirement?.answer?.value ?? gpaRequirement?.current ??
      (body ? gpaFrom(body.education.degree_line) : identity.education.gpa)
    const meets = !actual ? 'unknown' : Number(actual) >= Number(minimum) ? 'yes' : 'no'
    const note = actual ? 'The resume says ' + actual + '.' : 'The resume has no GPA listed.'
    eligibility.push({ requirement: title, meets, note })
    evidence.push('GPA: ' + (actual || '(not listed)') + ' vs minimum ' + minimum)
    if (meets !== 'yes' && status === 'good') status = meets === 'no' ? 'needs_work' : 'almost'
  }

  return {
    id: 'education_match', label: config.label, method: 'both', weight: config.weight, status, reason,
    evidence, fixes, eligibility
  }
}

function experienceLevelPlaceholder(input: DeterministicInput): DeterministicCheck {
  const config = input.checks.checks.find(({ id }) => id === 'experience_level_match')!
  return {
    id: 'experience_level_match', label: config.label, method: 'llm', weight: config.weight, status: 'info',
    reason: 'Evaluated by the ATS model during a full run.', evidence: [], fixes: []
  }
}

function hardSkillsCheck(input: DeterministicInput): DeterministicCheck {
  const { pdf, body, job, skills, settings, checks } = input
  const config = checks.checks.find(({ id }) => id === 'hard_skills_keywords')!
  const sections = resumeSections(body, headerText(input))
  const t = thresholds(config, { good: 0.75, almost: 0.5 })
  const excluded = excludedKeywords(body, input.identity, job)
  const isStrict = settings.resume.strictness === 'strict'
  const skillJob = { ...job, hard_skills: job.hard_skills.filter(({ term }) => !excluded(term))
    .map((skill) => ({ ...skill, aliases: skill.aliases.filter((alias) => !excluded(alias)) })) }
  const result = evaluateHardSkills(skillJob, pdf.text, sections, skills, {
    maxRepeats: isStrict ? settings.resume.max_keyword_repeats : Infinity,
    good: t.good,
    almost: t.almost
  })
  const reason = 'Keyword coverage is ' + Math.round(result.coverage * 100) + '% (required keywords count double).'
  const gaps = result.keywords.filter(({ status }) => status === 'gap').map(({ term }) => term)
  const evidence = ['Coverage: ' + Math.round(result.coverage * 100) + '%']
  if (gaps.length) evidence.push('Gaps: ' + gaps.join(', '))
  if (result.repeatViolations.length) evidence.push(...result.repeatViolations)
  const fixes = result.repeatViolations.length
    ? ['Reduce keyword repetition to at most ' + settings.resume.max_keyword_repeats + ' times.']
    : gaps.length
      ? ['Surface truthful addable keywords in the posting wording. Gaps go to Skills to learn.']
      : []
  return {
    id: 'hard_skills_keywords', label: config.label, method: 'both', weight: config.weight, status: result.status,
    reason, evidence, fixes, keywords: result.keywords, coverage: result.coverage, repeatViolations: result.repeatViolations
  }
}

function skillsMatchCheck(input: DeterministicInput): DeterministicCheck {
  const { pdf, job, checks } = input
  const config = checks.checks.find(({ id }) => id === 'skills_match')!
  const clusters = job.skill_clusters.map((cluster) => {
    const evidence = clusterEvidenced(cluster, pdf.text)
    return { cluster, evidenced: evidence.length > 0, evidence }
  })
  const evidenced = clusters.filter(({ evidenced: hit }) => hit).length
  const total = clusters.length
  const share = total ? evidenced / total : 0
  const status: AtsStatus = share >= 0.5 ? 'good' : share >= 0.25 ? 'almost' : 'needs_work'
  const reason = evidenced + ' of ' + total + ' skill clusters are evidenced in the resume text.'
  const evidence = clusters.filter(({ evidenced: hit }) => hit).map(({ cluster }) => cluster)
  const fixes = status === 'good' ? [] : ['Lead with the skill clusters the posting emphasizes.']
  return { id: 'skills_match', label: config.label, method: 'both', weight: config.weight, status, reason, evidence, fixes, clusters }
}

function competencyPlaceholder(input: DeterministicInput): DeterministicCheck {
  const config = input.checks.checks.find(({ id }) => id === 'competency_match')!
  return {
    id: 'competency_match', label: config.label, method: 'llm', weight: config.weight, status: 'info',
    reason: 'Evaluated by the ATS model during a full run.', evidence: [], fixes: []
  }
}

function locationCheck(input: DeterministicInput): DeterministicCheck {
  const { pdf, job, checks } = input
  const config = checks.checks.find(({ id }) => id === 'location_match')!
  const resumeCity = extractCityState(headerText(input))?.city ?? null
  const jobCity = extractCityState(job.location)?.city ?? job.location.trim()
  const evidence = [
    'Header: ' + (resumeCity ?? '(location not found)'),
    'Job: ' + job.location + ' (' + job.work_model + ')'
  ]
  let status: AtsStatus
  let reason: string
  if (job.work_model === 'remote') {
    status = 'good'
    reason = 'Remote role; location does not restrict eligibility.'
  } else if (resumeCity && jobCity && normalizeCity(resumeCity) === normalizeCity(jobCity)) {
    status = 'good'
    reason = jobCity + ' matches the job location.'
  } else if (resumeCity && jobCity) {
    status = 'almost'
    reason = 'Header says ' + resumeCity + ', but the role is ' + job.work_model + ' in ' + jobCity + '.'
  } else {
    status = 'almost'
    reason = 'Header location could not be determined.'
  }
  return {
    id: 'location_match', label: config.label, method: 'deterministic', weight: config.weight, status, reason,
    evidence, fixes: [], location: { resume: resumeCity, job: job.location, workModel: job.work_model }
  }
}

function measurableCheck(input: DeterministicInput): DeterministicCheck {
  const { body, checks } = input
  const config = checks.checks.find(({ id }) => id === 'measurable_results')!
  const t = thresholds(config, { good: 0.6, almost: 0.3 })
  const bullets = bodyBullets(body)
  const total = bullets.length
  const withNumbers = bullets.filter(({ text }) => extractNumbers(text).length > 0).length
  const share = total ? withNumbers / total : 0
  const status: AtsStatus = share >= t.good ? 'good' : share >= t.almost ? 'almost' : 'needs_work'
  const reason = withNumbers + ' of ' + total + ' bullets (' + Math.round(share * 100) + '%) contain at least one number.'
  const evidence = bullets.filter(({ text }) => extractNumbers(text).length > 0).slice(0, 5).map(({ text }) => text.slice(0, 80))
  const fixes = status === 'good' ? [] : ['Add a concrete metric from the approved profile to bullets that lack one.']
  return {
    id: 'measurable_results', label: config.label, method: 'deterministic', weight: config.weight, status, reason,
    evidence, fixes, measurable: { withNumbers, total, share }
  }
}

function formatCheck(input: DeterministicInput): DeterministicCheck {
  const { pdf, body, settings, lintResult, layout, checks, knobs } = input
  const config = checks.checks.find(({ id }) => id === 'format_readability')!
  const result = layout ?? checkLayout(pdf, body)
  const lint = lintResult ?? []
  const blocking = lint.filter(({ severity }) => severity === 'blocking' || severity === 'major')
  const issues: string[] = []
  if (pdf.pageCount !== 1) issues.push('The resume has ' + pdf.pageCount + ' pages.')
  for (const { where, rule, detail } of blocking) issues.push(where + ' (' + rule + '). ' + detail)
  const limits = settings.layout_knobs
  for (const name of ['line_spacing', 'section_spacing_pt', 'bullet_gap_pt', 'entry_gap_pt'] as const) {
    const { min, max, default: fallback } = limits[name]
    const value = knobs?.[name] ?? fallback
    if (!(value >= min && value <= max)) issues.push(name + ' is outside its layout range.')
  }
  for (const side of ['left', 'right', 'top', 'bottom'] as const) {
    const value = knobs?.['margins_in.' + side] ?? limits.margins_in[side]
    if (!(value >= limits.margins_in.min_any && value <= (limits.margins_in.max_any ?? Infinity))) {
      issues.push('The ' + side + ' margin is outside its layout range.')
    }
  }
  const status: AtsStatus = issues.length ? 'blocked' : 'good'
  const warnings = result.orphans.map(({ path, line, page }) =>
    'Orphan line at ' + path + ' on page ' + page + ' ("' + line + '").')
  const reason = (issues.length ? issues.join(' ') :
    'Exactly one page. Layout knobs are within limits.') + (warnings.length ? ' ' + warnings.join(' ') : '')
  const evidence = ['Pages: ' + pdf.pageCount, result.orphans.length + ' orphan(s)', lint.length + ' lint violation(s)']
  const fixes = result.orphans.slice(0, 3).map(({ path }) => 'Shorten or extend the bullet at ' + path + '.')
    .concat(blocking.slice(0, 3).map(({ where, detail }) => where + ': ' + detail))
  return {
    id: 'format_readability', label: config.label, method: 'deterministic', weight: config.weight,
    blocking: config.blocking, status, reason, evidence, fixes
  }
}

function eligibilityKnockoutsPlaceholder(input: DeterministicInput): DeterministicCheck {
  const config = input.checks.checks.find(({ id }) => id === 'eligibility_knockouts')!
  const { job } = input
  const flags = knockoutFlags(job)
  return {
    id: 'eligibility_knockouts', label: config.label, method: 'llm', weight: config.weight, status: 'info',
    reason: flags.length ? flags.length + ' knockout style requirement(s) apply.' : 'No knockout style requirements.',
    evidence: flags.map(({ requirement }) => requirement),
    fixes: [],
    eligibility: flags
  }
}

/** Knockout flags the app can compute without a model. */
export function knockoutFlags(job: DeterministicInput['job']): EligibilityFlag[] {
  const flags: EligibilityFlag[] = []
  if (job.graduation_window.trim()) {
    flags.push({
      requirement: job.graduation_window,
      meets: 'unknown',
      note: 'Graduation window requirement; see the Education Match check.'
    })
  }
  if (job.work_authorization.trim()) {
    flags.push({
      requirement: 'Work authorization (' + job.work_authorization.trim() + ')',
      meets: 'unknown',
      note: 'Work authorization is not recorded in the profile; it shows as unknown until filled in.'
    })
  }
  return flags
}

function normalizeCity(city: string): string {
  return city.trim().toLowerCase().replace(/[^a-z]/g, '')
}

/** Parse a "City, ST" pair, returning the city name (and state), or null. */
export function extractCityState(text: string): { city: string; state: string } | null {
  const match = /\b([A-Z][A-Za-z.\u2019' -]{1,40}?),\s*([A-Z]{2})\b/.exec(text)
  if (!match) return null
  return { city: match[1].trim(), state: match[2] }
}

const CHECK_BUILDERS: Record<string, (input: DeterministicInput) => DeterministicCheck> = {
  parse_integrity: parseIntegrityCheck,
  job_title_match: jobTitleCheck,
  education_match: educationCheck,
  experience_level_match: experienceLevelPlaceholder,
  hard_skills_keywords: hardSkillsCheck,
  skills_match: skillsMatchCheck,
  competency_match: competencyPlaceholder,
  location_match: locationCheck,
  measurable_results: measurableCheck,
  format_readability: formatCheck,
  eligibility_knockouts: eligibilityKnockoutsPlaceholder
}

/**
 * Compute the deterministic outcome of every locked check, in config order.
 * Deterministic and "both" checks get a real result; "llm" checks get an info placeholder.
 */
export function runDeterministic(input: DeterministicInput): DeterministicCheck[] {
  return input.checks.checks.map((config) => {
    const builder = CHECK_BUILDERS[config.id]
    return builder ? builder(input) : {
      id: config.id, label: config.label, method: config.method, weight: config.weight,
      blocking: config.blocking, status: 'info', reason: 'No deterministic rule for this check.',
      evidence: [], fixes: []
    }
  })
}
