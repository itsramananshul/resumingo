import type {
  AtsChecks,
  AtsKeyword,
  AtsReport,
  Identity,
  JobDescription,
  Skills
} from '../../shared/types'
import type { AppliedGraduationOverride } from '../../shared/run'
import type { ModelRunOptions, ModelService } from '../models/types'
import { excludedKeywords } from '../lint'
import { educationCheck, runDeterministic } from './checks'
import { normalize } from './normalize'
import { computeScore, employerViews, statusValue } from './score'
import type {
  CheckComparison,
  DeterministicCheck,
  DeterministicInput,
  EligibilityFlag,
  ScoredCheck,
  ScoredReport
} from './types'

function defaultHowToGain(skill: string): string {
  return 'Gain hands on experience with ' + skill + ' through a course or a personal project.'
}

function mergeChecks(det: DeterministicCheck[], llm: AtsReport | null, job: JobDescription, override?: AppliedGraduationOverride): ScoredCheck[] {
  const byId = new Map((llm?.checks ?? []).map((check) => [check.id, check]))
  return det.map((d): ScoredCheck => {
    const llmCheck = byId.get(d.id)
    if (d.method === 'llm') {
      return llmCheck
        ? { ...d, status: llmCheck.status, reason: llmCheck.reason, evidence: llmCheck.evidence, fixes: llmCheck.fixes, source: 'llm' }
        : { ...d, source: 'llm' }
    }
    if (d.method === 'both' && llmCheck) {
      const useDeterministicGraduation = d.id === 'education_match' && (override || graduationEligibility(det, job)?.meets !== 'no')
      const keep = (text: string) => !useDeterministicGraduation || !graduationText(text)
      const appendFacts = (model: string[], code: string[]) => [
        ...model, ...code.filter((text) => !model.some((line) => line.toLowerCase().includes(text.toLowerCase())))
      ]
      const reason = llmCheck.reason.trim()
      return { ...d, source: 'merged',
        reason: reason && keep(reason) ? appendFacts([reason], [d.reason]).filter(Boolean).join(' ') : d.reason,
        evidence: appendFacts(llmCheck.evidence.filter(keep), d.evidence), fixes: appendFacts(llmCheck.fixes.filter(keep), d.fixes) }
    }
    return { ...d, source: d.method === 'both' ? 'merged' : 'deterministic' }
  })
}

function mergedKeywords(det: DeterministicCheck[], llm: AtsReport | null, excluded: (term: string) => boolean): AtsKeyword[] {
  const hard = det.find(({ id }) => id === 'hard_skills_keywords')
  const result: AtsKeyword[] = (hard?.keywords ?? []).map((keyword) => ({
    term: keyword.term, importance: keyword.importance, status: keyword.status, where: keyword.where
  }))
  const seen = new Set(result.map(({ term }) => normalize(term)))
  for (const keyword of llm?.keywords ?? []) {
    const key = normalize(keyword.term)
    if (seen.has(key) || excluded(keyword.term)) continue
    seen.add(key)
    result.push(keyword)
  }
  return result
}

function mergedSkillsToLearn(det: DeterministicCheck[], llm: AtsReport | null): { skill: string; how_to_gain: string }[] {
  const hard = det.find(({ id }) => id === 'hard_skills_keywords')
  const gaps = (hard?.keywords ?? []).filter(({ status }) => status === 'gap').map(({ term }) => term)
  const llmMap = new Map((llm?.skills_to_learn ?? []).map((entry) => [normalize(entry.skill), entry.how_to_gain]))
  const result: { skill: string; how_to_gain: string }[] = []
  const seen = new Set<string>()
  for (const gap of gaps) {
    const key = normalize(gap)
    if (seen.has(key)) continue
    seen.add(key)
    result.push({ skill: gap, how_to_gain: llmMap.get(key) ?? defaultHowToGain(gap) })
  }
  for (const entry of llm?.skills_to_learn ?? []) {
    const key = normalize(entry.skill)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(entry)
  }
  return result
}

const graduationText = (text: string): boolean => /\bgraduat\w*\b|\bclass of \d{4}\b/i.test(text)

function mergedEligibility(det: DeterministicCheck[], llm: AtsReport | null): EligibilityFlag[] {
  const result = [...(det.find(({ id }) => id === 'education_match')?.eligibility ?? [])]
  const seen = new Set(result.map(({ requirement }) => normalize(requirement)))
  const other = det.find(({ id }) => id === 'eligibility_knockouts')?.eligibility ?? []
  for (const flag of [...other, ...(llm?.eligibility ?? []).filter(({ requirement }) => !graduationText(requirement))]) {
    const key = normalize(flag.requirement)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(flag)
  }
  return result
}

function graduationEligibility(det: DeterministicCheck[], job: JobDescription): EligibilityFlag | undefined {
  const window = normalize(job.graduation_window)
  return window ? det.find(({ id }) => id === 'education_match')?.eligibility
    ?.find(({ requirement }) => normalize(requirement) === window) : undefined
}

function fitWarning(det: DeterministicCheck[], identity: Identity, job: JobDescription, llm: AtsReport | null, override?: AppliedGraduationOverride): string {
  const flag = graduationEligibility(det, job)
  if (flag?.meets === 'no') {
    return 'Graduation window mismatch: the posting requires ' + flag.requirement + ', but the resume says ' +
      (override?.value ?? (identity.education.graduation || 'unknown')) + '. ' + (override ? flag.note :
        'This is an eligibility issue that cannot and should not be fixed on the resume.')
  }
  const warning = llm?.fit_warning ?? ''
  return graduationText(warning) ? '' : warning
}

function topChanges(det: DeterministicCheck[], job: JobDescription, llm: AtsReport | null, override?: AppliedGraduationOverride): string[] {
  const unmet = graduationEligibility(det, job)?.meets === 'no'
  const modelChanges = llm?.top_changes.filter((change) => (unmet && !override) || !graduationText(change)) ?? []
  if (modelChanges.length) return modelChanges
  const changes: string[] = []
  if (unmet) {
    changes.push(override ? 'Review the run date and the graduation window before applying.' :
      'The graduation window cannot be changed; decide whether to apply.')
  }
  const gaps = (det.find(({ id }) => id === 'hard_skills_keywords')?.keywords ?? [])
    .filter(({ status }) => status === 'gap').map(({ term }) => term)
  if (gaps.length) changes.push('Move gaps to Skills to learn: ' + gaps.slice(0, 12).join(', ') + '.')
  if (det.find(({ id }) => id === 'job_title_match')?.status === 'needs_work') {
    changes.push("Optionally enable the summary line rule to add the exact title '" + job.job_title + "'.")
  }
  return changes
}

function assembleReport(
  det: DeterministicCheck[],
  llm: AtsReport | null,
  context: Pick<DeterministicInput, 'identity' | 'job' | 'skills' | 'graduationOverride' | 'body' | 'settings'>
): ScoredReport {
  const override = context.graduationOverride
  const scoredChecks = mergeChecks(det, llm, context.job, override)
  const { score, blocked, blockedReasons } = computeScore(scoredChecks)
  return {
    fit_warning: fitWarning(det, context.identity, context.job, llm, override),
    checks: scoredChecks,
    keywords: mergedKeywords(det, llm, excludedKeywords(context.body, context.identity, context.job)),
    top_changes: topChanges(det, context.job, llm, override),
    skills_to_learn: mergedSkillsToLearn(det, llm),
    eligibility: mergedEligibility(det, llm),
    employer_views: llm?.employer_views ?? employerViews(score),
    score,
    blocked,
    blockedReasons
  }
}

/**
 * The deterministic entry point. Computes every deterministic check, optionally merges an
 * evaluator model report, and scores the result. No model or network calls are made here.
 */
export function scoreResume(input: DeterministicInput & { llm?: AtsReport | null }): ScoredReport {
  const det = runDeterministic(input)
  return assembleReport(det, input.llm ?? null, input)
}

/** Refresh the graduation assessment after changing a date on an already scored baseline. */
export function refreshGraduationAssessment(report: ScoredReport, input: Parameters<typeof educationCheck>[0]): ScoredReport {
  const education: ScoredCheck = { ...educationCheck(input), source: 'deterministic' }
  const checks = report.checks.map((check) => check.id === education.id ? education : check)
  const window = normalize(input.job.graduation_window)
  const educationRequirements = new Set((education.eligibility ?? []).map(({ requirement }) => normalize(requirement)))
  const others = report.eligibility.filter(({ requirement }) => normalize(requirement) !== window && !graduationText(requirement) &&
    !educationRequirements.has(normalize(requirement)))
  return {
    ...report, ...computeScore(checks), checks,
    fit_warning: fitWarning(checks, input.identity, input.job, report, input.graduationOverride),
    top_changes: topChanges(checks, input.job, report, input.graduationOverride),
    eligibility: [...(education.eligibility ?? []), ...others]
  }
}

export interface AtsContextVars {
  atsRulesText: string
  profileFacts: string
  identityJson: string
  myRules: string
  skillsInventory: string
}

export interface EvaluateAtsInput extends Pick<ModelRunOptions, 'onLog'>, Pick<DeterministicInput, 'body' | 'settings'> {
  modelService: ModelService
  job: JobDescription
  identity: Identity
  skills: Skills
  checks: AtsChecks
  resumeText: string
  /** Deterministic results, passed to the evaluator as ground truth. */
  deterministic: DeterministicCheck[]
  context: AtsContextVars
  cwd: string
  logDir?: string
  label?: string
  signal?: AbortSignal
  appendix?: string
  graduationOverride?: AppliedGraduationOverride
}

/**
 * Run the evaluator model (role ats_evaluator, prompt 02_ats_evaluate) and merge its report
 * with the deterministic ground truth: deterministic checks and keyword statuses win, code
 * eligibility flags are always included, and every gap keyword lands in skills_to_learn.
 */
export async function evaluateAts(input: EvaluateAtsInput): Promise<ScoredReport> {
  const { modelService, job, checks, resumeText, deterministic, context } = input
  const result = await modelService.runRole<AtsReport>('ats_evaluator', '02_ats_evaluate', {
    FIXED_CHECKS_JSON: JSON.stringify(checks),
    DETERMINISTIC_RESULTS_JSON: JSON.stringify(deterministic),
    ATS_RULES_TEXT: context.atsRulesText,
    JOB_JSON: JSON.stringify(job),
    RESUME_TEXT: resumeText,
    PROFILE_FACTS: context.profileFacts,
    IDENTITY_JSON: context.identityJson,
    MY_RULES: context.myRules,
    SKILLS_INVENTORY: context.skillsInventory
  }, {
    cwd: input.cwd,
    signal: input.signal,
    onLog: input.onLog,
    appendix: input.appendix,
    ...(input.logDir ? { logDir: input.logDir } : {}),
    ...(input.label ? { label: input.label } : {})
  })
  return assembleReport(deterministic, result.json, input)
}

/** Per check before/after for the report's before/after toggle. */
export function compareReports(before: ScoredReport, after: ScoredReport): CheckComparison[] {
  const afterById = new Map(after.checks.map((check) => [check.id, check]))
  return before.checks.map((check) => {
    const next = afterById.get(check.id)
    const beforePoints = statusValue(check.status) ?? 0
    const afterPoints = statusValue(next?.status ?? check.status) ?? 0
    return {
      id: check.id,
      label: check.label,
      before: check.status,
      after: next?.status ?? check.status,
      beforePoints,
      afterPoints,
      delta: afterPoints - beforePoints
    }
  })
}

export { knockoutFlags, runDeterministic } from './checks'
export { computeScore, employerViews, statusValue } from './score'
export {
  classifyKeyword,
  clusterEvidenced,
  evaluateHardSkills,
  inInventory,
  matchJobTitle,
  resumeSections
} from './keywords'
export * from './normalize'
export * from './window'
export * from './types'
