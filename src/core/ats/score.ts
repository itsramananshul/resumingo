import type { AtsEmployerViews, AtsStatus } from '../../shared/types'
import type { ScoredCheck } from './types'

export function statusValue(status: AtsStatus): number | null {
  switch (status) {
    case 'good': return 100
    case 'almost': return 65
    case 'needs_work': return 25
    default: return null
  }
}

export interface ScoreResult {
  score: number | null
  blocked: boolean
  blockedReasons: string[]
}

/** Weighted average of non blocking checks; any failed blocking check returns Blocked. */
export function computeScore(checks: ScoredCheck[]): ScoreResult {
  const blockedReasons = checks
    .filter(({ blocking, status }) => blocking && status === 'blocked')
    .map(({ label, reason }) => label + ': ' + reason)
  if (blockedReasons.length) return { score: null, blocked: true, blockedReasons }

  let weighted = 0
  let total = 0
  for (const check of checks) {
    const value = statusValue(check.status)
    if (value === null || check.blocking) continue
    weighted += check.weight * value
    total += check.weight
  }
  return { score: total ? Math.round(weighted / total) : null, blocked: false, blockedReasons: [] }
}

/** Map a 0..100 score to the three employer view styles, or a neutral floor when blocked. */
export function employerViews(score: number | null): AtsEmployerViews {
  if (score === null) return { workday_grade: 'D', greenhouse_tier: 'Limited', match_rate_percent: 0 }
  const workday_grade: AtsEmployerViews['workday_grade'] =
    score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D'
  const greenhouse_tier: AtsEmployerViews['greenhouse_tier'] =
    score >= 85 ? 'Strong' : score >= 70 ? 'Good' : score >= 50 ? 'Partial' : 'Limited'
  return { workday_grade, greenhouse_tier, match_rate_percent: score }
}
