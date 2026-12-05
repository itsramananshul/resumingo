// Tailoring run types shared by the pipeline (main) and the run workspace UI (renderer).
// Owned by the orchestrator. The pipeline agent implements them; the UI agents render them.
import type { ScoredReport } from '../core/ats/types'
import type { LintViolation } from '../core/lint'
import type { LayoutCheck } from '../core/pdf/layout'
import type { JobDescription, ResumeBody } from './types'

export type RunStepId =
  | 'extract'
  | 'baseline_ats'
  | 'draft'
  | 'review_rounds'
  | 'agreement'
  | 'compile'
  | 'layout'
  | 'final_ats'
  | 'export'

export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped' | 'waiting'

export type RunStatus =
  | 'analyzing' // extract + baseline ATS running
  | 'analyzed' // job card and baseline ATS ready, waiting for Tailor
  | 'tailoring'
  | 'paused'
  | 'deadlock' // waiting for the user to pick, edit or give a directive
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface RunOptions {
  jobTitleRule: 'off' | 'summary_line'
  projectsToShow: number
  maxRounds: number
}

export interface ReviewIssue {
  id: string
  severity: 'blocking' | 'major' | 'minor'
  category: 'honesty' | 'ats' | 'style' | 'clarity' | 'fit' | 'other'
  location: string
  problem: string
  suggestion: string
}

export interface Review {
  verdict: 'approve' | 'changes_requested'
  issues: ReviewIssue[]
  responses_to_previous: { issue_id: string; status: 'resolved' | 'still_open' | 'withdrawn'; comment: string }[]
  summary: string
}

export interface Revision {
  responses: { issue_id: string; decision: 'accepted' | 'partially_accepted' | 'rejected'; reason: string }[]
  body: ResumeBody
  verdict: 'approve' | 'changes_requested'
}

export interface PageFitChange {
  location: string
  before: string
  after: string
  lines_saved_estimate: number
  removed_facts: string[]
}

export interface PageFitRound {
  round: number
  problems: string[]
  changes: PageFitChange[]
  knob_changes: { knob: string; from: string; to: string }[]
  verifier?: Review
  pagesAfter?: number
}

/** One debate round. Round 1 holds the draft; every round holds a review and usually a revision. */
export interface DebateRound {
  round: number
  draft?: ResumeBody // Claude's body going into this round's review
  lint: LintViolation[]
  review?: Review
  revision?: Revision
  directive?: string // user directive given before this round (outranks both models)
  startedAt: string
  endedAt?: string
}

export interface IssueTrack {
  id: string
  severity: ReviewIssue['severity']
  location: string
  problem: string
  status: 'open' | 'resolved' | 'withdrawn' | 'rejected_by_claude'
  firstRound: number
  lastRound: number
}

export interface StepState {
  status: StepStatus
  message?: string
  startedAt?: string
  endedAt?: string
}

export interface RunSummary {
  id: string // folder name: YYYY-MM-DD_HHmm_<company>_<title>
  company: string
  title: string
  created: string
  status: RunStatus
  scoreBefore: number | 'Blocked' | null
  scoreAfter: number | 'Blocked' | null
  applyUrl?: string
}

export interface RunState extends RunSummary {
  options: RunOptions
  jobDescription: string
  job?: JobDescription
  steps: Record<RunStepId, StepState>
  rounds: DebateRound[]
  issues: IssueTrack[]
  body?: ResumeBody // current body (what the LaTeX tab and PDF show)
  baselineBody?: ResumeBody
  baselineWarnings?: string[]
  lint: LintViolation[]
  pinned: string[] // body paths, for example experience[0].bullets[2]
  knobs: Record<string, number>
  pendingDirective?: string
  deadlock?: {
    versions: { label: string; body: ResumeBody }[]
    openIssues: IssueTrack[]
  }
  pageFit: PageFitRound[]
  layout?: LayoutCheck
  pages?: number
  baselineAts?: ScoredReport
  finalAts?: ScoredReport
  error?: string
  /** Files present in the run folder, relative names (resume.pdf, resume.tex, transcript.md, ...). */
  files: string[]
}

export interface BulletDiff {
  path: string // body path in the tailored body, or the baseline path when removed
  status: 'unchanged' | 'edited' | 'added' | 'removed' | 'moved'
  before?: string
  after?: string
  facts: string[]
}
