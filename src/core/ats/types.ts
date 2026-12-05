import type {
  AtsChecks,
  AtsReport,
  AtsStatus,
  Identity,
  JobDescription,
  ResumeBody,
  Settings,
  Skills
} from '../../shared/types'
import type { PdfText } from '../pdf'
import type { LayoutCheck } from '../pdf/layout'
import type { LintViolation } from '../lint'
import type { AppliedGraduationOverride, RunRequirement } from '../../shared/run'

/** A single hard skill keyword after deterministic matching against the resume. */
export interface KeywordResult {
  term: string
  importance: 'required' | 'preferred' | 'mentioned'
  status: 'matched' | 'addable' | 'gap'
  where: string
  /** Normalized search forms that actually matched the resume text. */
  matchedPhrases?: string[]
  /** How many times the keyword (across matched forms) appears in the resume text. */
  occurrences?: number
}

/** A knockout style requirement in the posting. */
export interface EligibilityFlag {
  requirement: string
  meets: 'yes' | 'no' | 'unknown'
  note: string
  overridden?: true
}

/** One skill cluster from the posting, plus whether the resume evidences it. */
export interface ClusterResult {
  cluster: string
  evidenced: boolean
  evidence: string[]
}

/** The deterministic outcome of one ATS check. */
export interface DeterministicCheck {
  id: string
  label: string
  method: 'deterministic' | 'llm' | 'both'
  weight: number
  blocking?: boolean
  status: AtsStatus
  reason: string
  evidence: string[]
  fixes: string[]
  // Deterministic detail, surfaced in the report UI.
  keywords?: KeywordResult[]
  eligibility?: EligibilityFlag[]
  clusters?: ClusterResult[]
  coverage?: number
  repeatViolations?: string[]
  location?: { resume: string | null; job: string; workModel: string }
  measurable?: { withNumbers: number; total: number; share: number }
}

/** Everything the deterministic layer needs; no model calls. */
export interface DeterministicInput {
  pdf: PdfText
  body: ResumeBody
  job: JobDescription
  identity: Identity
  skills: Skills
  settings: Settings
  checks: AtsChecks
  lintResult?: LintViolation[]
  layout?: LayoutCheck
  knobs?: Readonly<Record<string, number>>
  graduationOverride?: AppliedGraduationOverride
  requirements?: RunRequirement[]
}

/** A report check after merging deterministic results with the evaluator model. */
export interface ScoredCheck extends DeterministicCheck {
  source: 'deterministic' | 'llm' | 'merged'
}

/** The schema shaped report plus the score and per check metadata. */
export interface ScoredReport extends AtsReport {
  addedAtRequest?: string[]
  checks: ScoredCheck[]
  eligibility: EligibilityFlag[]
  /** Weighted average of non blocking checks, or null when a blocking check fails. */
  score: number | null
  blocked: boolean
  blockedReasons: string[]
}

export interface CheckComparison {
  id: string
  label: string
  before: AtsStatus
  after: AtsStatus
  beforePoints: number
  afterPoints: number
  delta: number
}

export interface CheckThresholds {
  good: number
  almost: number
}
