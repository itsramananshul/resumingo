import type {
  AtsChecks,
  AtsEligibility,
  AtsKeyword,
  AtsReport,
  Identity,
  JobDescription,
  Skills
} from '../../shared/types'
import type { ModelRunOptions, ModelService } from '../models/types'
import { runDeterministic } from './checks'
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

function mergeChecks(det: DeterministicCheck[], llm: AtsReport | null): ScoredCheck[] {
  const byId = new Map((llm?.checks ?? []).map((check) => [check.id, check]))
  return det.map((d): ScoredCheck => {
    const llmCheck = byId.get(d.id)
    if (d.method === 'llm') {
      return llmCheck
        ? { ...d, status: llmCheck.status, reason: llmCheck.reason, evidence: llmCheck.evidence, fixes: llmCheck.fixes, source: 'llm' }
        : { ...d, source: 'llm' }
    }
    if (d.method === 'both' && llmCheck) {
      const appendFacts = (model: string[], code: string[]) => [
        ...model, ...code.filter((text) => !model.some((line) => line.toLowerCase().includes(text.toLowerCase())))
      ]
      const reason = llmCheck.reason.trim()
      return { ...d, source: 'merged',
        reason: reason ? appendFacts([reason], [d.reason]).filter(Boolean).join(' ') : d.reason,
        evidence: appendFacts(llmCheck.evidence, d.evidence), fixes: appendFacts(llmCheck.fixes, d.fixes) }
    }
    return { ...d, source: d.method === 'both' ? 'merged' : 'deterministic' }
  })
}

function mergedKeywords(det: DeterministicCheck[], skills: Skills, llm: AtsReport | null): AtsKeyword[] {
  const hard = det.find(({ id }) => id === 'hard_skills_keywords')
  const result: AtsKeyword[] = (hard?.keywords ?? []).map((keyword) => ({
    term: keyword.term, importance: keyword.importance, status: keyword.status, where: keyword.where
  }))
  const neverClaim = new Set(skills.never_claim.map(normalize).filter(Boolean))
  const seen = new Set(result.map(({ term }) => normalize(term)))
  for (const keyword of llm?.keywords ?? []) {
    const key = normalize(keyword.term)
    if (seen.has(key)) continue
    seen.add(key)
    const isGap = neverClaim.has(key)
    result.push({ term: keyword.term, importance: keyword.importance, status: isGap ? 'gap' : keyword.status, where: keyword.where })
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

function mergedEligibility(det: DeterministicCheck[], llm: AtsReport | null): AtsEligibility[] {
  const code: EligibilityFlag[] = []
  for (const id of ['education_match', 'eligibility_knockouts']) {
    code.push(...(det.find(({ id: checkId }) => checkId === id)?.eligibility ?? []))
  }
  const result: AtsEligibility[] = [...code]
  const seen = new Set(result.map(({ requirement }) => normalize(requirement)))
  for (const flag of llm?.eligibility ?? []) {
    const key = normalize(flag.requirement)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(flag)
  }
  return result
}

function fitWarning(det: DeterministicCheck[], identity: Identity, llm: AtsReport | null): string {
  const flag = det.find(({ id }) => id === 'education_match')?.eligibility?.find(({ meets }) => meets === 'no')
  if (flag) {
    return 'Graduation window mismatch: the posting requires ' + flag.requirement + ', but the resume says ' +
      (identity.education.graduation || 'unknown') + '. This is an eligibility issue that cannot and should not be fixed on the resume.'
  }
  return llm?.fit_warning ?? ''
}

function topChanges(det: DeterministicCheck[], job: JobDescription, llm: AtsReport | null): string[] {
  if (llm?.top_changes.length) return llm.top_changes
  const changes: string[] = []
  if (det.find(({ id }) => id === 'education_match')?.eligibility?.some(({ meets }) => meets === 'no')) {
    changes.push('The graduation window cannot be changed; decide whether to apply.')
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
  checks: AtsChecks,
  llm: AtsReport | null,
  context: { identity: Identity; job: JobDescription; skills: Skills }
): ScoredReport {
  const scoredChecks = mergeChecks(det, llm)
  const { score, blocked, blockedReasons } = computeScore(scoredChecks)
  return {
    fit_warning: fitWarning(det, context.identity, llm),
    checks: scoredChecks,
    keywords: mergedKeywords(det, context.skills, llm),
    top_changes: topChanges(det, context.job, llm),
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
  return assembleReport(det, input.checks, input.llm ?? null, {
    identity: input.identity, job: input.job, skills: input.skills
  })
}

export interface AtsContextVars {
  atsRulesText: string
  profileFacts: string
  identityJson: string
  myRules: string
  skillsInventory: string
}

export interface EvaluateAtsInput extends Pick<ModelRunOptions, 'onLog'> {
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
}

/**
 * Run the evaluator model (role ats_evaluator, prompt 02_ats_evaluate) and merge its report
 * with the deterministic ground truth: deterministic checks and keyword statuses win, code
 * eligibility flags are always included, and every gap keyword lands in skills_to_learn.
 */
export async function evaluateAts(input: EvaluateAtsInput): Promise<ScoredReport> {
  const { modelService, job, identity, skills, checks, resumeText, deterministic, context } = input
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
  return assembleReport(deterministic, checks, result.json, { identity, job, skills })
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
  isNeverClaim,
  matchJobTitle,
  resumeSections
} from './keywords'
export * from './normalize'
export * from './window'
export * from './types'
