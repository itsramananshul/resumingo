import { AlertTriangle, Check, CheckCircle2, Circle, Clock, Info, LoaderCircle, Pause, SkipForward, Square, X, XCircle, type LucideIcon } from 'lucide-react'
import type { AtsStatus } from '../../../shared/types'
import type { RunStatus, StepStatus } from '../../../shared/run'

export interface StatusMeta {
  label: string
  icon: LucideIcon
  text: string
  surface: string
  dot: string
}

const GOOD_TEXT = 'text-good'
const GOOD_SURFACE = 'bg-good/10'
const GOOD_DOT = 'bg-good'
const WARN_TEXT = 'text-warn'
const WARN_SURFACE = 'bg-warn/10'
const WARN_DOT = 'bg-warn'
const BAD_TEXT = 'text-bad'
const BAD_SURFACE = 'bg-bad/10'
const BAD_DOT = 'bg-bad'

export const atsStatusMeta: Record<AtsStatus, StatusMeta> = {
  good: { label: 'Good Work', icon: CheckCircle2, text: GOOD_TEXT, surface: GOOD_SURFACE, dot: GOOD_DOT },
  almost: { label: 'Almost There', icon: AlertTriangle, text: WARN_TEXT, surface: WARN_SURFACE, dot: WARN_DOT },
  needs_work: { label: 'Needs Work', icon: XCircle, text: BAD_TEXT, surface: BAD_SURFACE, dot: BAD_DOT },
  blocked: { label: 'Blocked', icon: XCircle, text: BAD_TEXT, surface: BAD_SURFACE, dot: BAD_DOT },
  info: { label: 'Info', icon: Info, text: 'text-muted', surface: 'bg-subtle', dot: 'bg-muted' }
}

export const stepStatusMeta: Record<StepStatus, StatusMeta> = {
  pending: { label: 'Pending', icon: Circle, text: 'text-muted', surface: 'bg-subtle', dot: 'bg-muted' },
  running: { label: 'Running', icon: LoaderCircle, text: 'text-accent', surface: 'bg-accent/10', dot: 'bg-accent' },
  done: { label: 'Done', icon: Check, text: GOOD_TEXT, surface: GOOD_SURFACE, dot: GOOD_DOT },
  failed: { label: 'Failed', icon: X, text: BAD_TEXT, surface: BAD_SURFACE, dot: BAD_DOT },
  skipped: { label: 'Skipped', icon: SkipForward, text: 'text-muted', surface: 'bg-subtle', dot: 'bg-muted' },
  waiting: { label: 'Waiting', icon: Clock, text: WARN_TEXT, surface: WARN_SURFACE, dot: WARN_DOT }
}

export const runStatusMeta: Record<RunStatus, StatusMeta> = {
  analyzing: { label: 'Analyzing', icon: LoaderCircle, text: 'text-accent', surface: 'bg-accent/10', dot: 'bg-accent' },
  analyzed: { label: 'Ready to tailor', icon: Check, text: GOOD_TEXT, surface: GOOD_SURFACE, dot: GOOD_DOT },
  tailoring: { label: 'Tailoring', icon: LoaderCircle, text: 'text-accent', surface: 'bg-accent/10', dot: 'bg-accent' },
  paused: { label: 'Paused', icon: Pause, text: WARN_TEXT, surface: WARN_SURFACE, dot: WARN_DOT },
  deadlock: { label: 'Needs your input', icon: AlertTriangle, text: BAD_TEXT, surface: BAD_SURFACE, dot: BAD_DOT },
  completed: { label: 'Completed', icon: CheckCircle2, text: GOOD_TEXT, surface: GOOD_SURFACE, dot: GOOD_DOT },
  failed: { label: 'Failed', icon: XCircle, text: BAD_TEXT, surface: BAD_SURFACE, dot: BAD_DOT },
  cancelled: { label: 'Cancelled', icon: Square, text: 'text-muted', surface: 'bg-subtle', dot: 'bg-muted' }
}

export const severityMeta = {
  blocking: { label: 'Blocking', text: BAD_TEXT, surface: BAD_SURFACE, dot: BAD_DOT },
  major: { label: 'Major', text: WARN_TEXT, surface: WARN_SURFACE, dot: WARN_DOT },
  minor: { label: 'Minor', text: 'text-muted', surface: 'bg-subtle', dot: 'bg-muted' }
} as const
