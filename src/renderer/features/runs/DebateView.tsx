import { severityMeta } from './status'
import { useInvoke, errorMessage } from '../../lib/api'
import { useState } from 'react'
import { AlertTriangle, ArrowRight, Check, MessageSquare, Send, UserRound } from 'lucide-react'
import type { DebateRound, IssueTrack, ReviewIssue, RunState } from '../../../shared/run'
import { Badge, Card, CardSection, EmptyState, Spinner } from '../../components/ui'
import { cn } from '../../lib/cn'

const verdictMeta = {
  approve: { label: 'Approved', className: 'bg-good/10 text-good' },
  changes_requested: { label: 'Changes requested', className: 'bg-warn/10 text-warn' }
} as const

const issueStatusMeta = {
  open: { label: 'Open', className: 'bg-bad/10 text-bad' },
  resolved: { label: 'Resolved', className: 'bg-good/10 text-good' },
  withdrawn: { label: 'Withdrawn', className: 'bg-subtle text-muted' },
  rejected_by_claude: { label: 'Rejected by Claude', className: 'bg-warn/10 text-warn' }
} as const

export function DebateView({ state, onEditBullets }: { state: RunState; onEditBullets?: () => void }) {
  const invoke = useInvoke()
  const [directive, setDirective] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const activeStep = Object.values(state.steps).find(({ status }) => status === 'running')

  const sendDirective = async (): Promise<void> => {
    const text = directive.trim()
    if (!text || sending) return
    setSending(true)
    setError('')
    try {
      await invoke('runs:directive', { id: state.id, text })
      setDirective('')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setSending(false)
    }
  }

  const pick = async (index: number): Promise<void> => {
    setError('')
    try {
      await invoke('runs:pickVersion', { id: state.id, index })
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  return (
    <div className="min-h-0 overflow-auto p-4">
      {state.deadlock && <DeadlockPanel state={state} onPick={pick} onEdit={onEditBullets} />}

      {state.status === 'analyzing' ? (
        <p role="status" className="flex items-center gap-2 rounded-lg border border-border bg-panel p-4 text-sm">
          <Spinner className="text-accent" /> {activeStep?.message || 'Analyzing the job and base resume…'}
        </p>
      ) : state.rounds.length === 0 && !state.deadlock ? (
        <EmptyState icon={MessageSquare} title="No debate yet"
          description="Start Tailor to have Claude draft the body and Codex review it, round by round, until both approve or you step in." />
      ) : (
        <div className="space-y-3">
          {state.rounds.map((round) => <RoundCard key={round.round} round={round}
            active={state.status === 'tailoring' && !round.endedAt} />)}
        </div>
      )}

      {state.issues.length > 0 && (
        <section className="mt-5">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Issues across rounds</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {state.issues.map((issue) => <IssueCard key={issue.id} issue={issue} />)}
          </div>
        </section>
      )}

      <Card className="mt-5">
        <CardSection>
          <label htmlFor="directive" className="mb-2 block text-sm font-semibold">Directive</label>
          <p className="mb-2 text-xs text-muted">
            A directive outranks both models in the next round. On a deadlock it restarts the debate.
          </p>
          <textarea id="directive" value={directive} onChange={(event) => setDirective(event.target.value)} rows={3}
            placeholder="For example: lead with the PipeSketch test suite and drop the founder framing…"
            className="w-full resize-y rounded-md border border-border bg-subtle px-3 py-2 text-sm text-foreground placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent" />
          {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
          <button type="button" onClick={() => void sendDirective()} disabled={!directive.trim() || sending}
            className="mt-3 inline-flex min-h-8 items-center gap-2 rounded-md bg-accent px-3 text-sm font-medium text-canvas hover:bg-accent/90 disabled:cursor-default disabled:opacity-50">
            <Send size={14} aria-hidden="true" /> {sending ? 'Sending…' : 'Send directive'}
          </button>
        </CardSection>
      </Card>
    </div>
  )
}

function RoundCard({ round, active }: { round: DebateRound; active: boolean }) {
  return (
    <Card>
      <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
        <span className="text-sm font-semibold">Round {round.round}</span>
        {round.directive && (
          <Badge className="bg-accent/10 text-accent" title={round.directive}>
            <ArrowRight size={11} aria-hidden="true" /> Directive
          </Badge>
        )}
        <span className="ml-auto text-xs tabular-nums text-muted">
          {round.endedAt ? formatClock(round.startedAt) + ' to ' + formatClock(round.endedAt) : formatClock(round.startedAt)}
        </span>
      </div>
      <div className="space-y-3 px-3 py-3">
        {active && !round.review && <p role="status" className="flex items-center gap-2 text-[13px] text-muted">
          <Spinner className="text-accent" /> {round.draft ? 'Codex is reviewing the draft…' : 'Claude is drafting the resume…'}
        </p>}
        {round.draft && (
          <Message author="Claude" tone="draft">
            <p className="text-sm text-foreground/90">Drafted a tailored body.</p>
            <p className="mt-1 text-xs text-muted">
              {round.lint.filter((violation) => violation.severity !== 'minor').length} blocking or major lint findings.
            </p>
          </Message>
        )}
        {round.review && (
          <Message author="Codex" tone="review">
            <span className={cn('mb-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium', verdictMeta[round.review.verdict].className)}>
              {verdictMeta[round.review.verdict].label}
            </span>
            {round.review.summary && <p className="text-sm text-foreground/90">{round.review.summary}</p>}
            {round.review.issues.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {round.review.issues.map((issue) => <InlineIssue key={issue.id} issue={issue} />)}
              </ul>
            )}
          </Message>
        )}
        {round.revision && (
          <Message author="Claude" tone="revision">
            <span className={cn('mb-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium', verdictMeta[round.revision.verdict].className)}>
              {verdictMeta[round.revision.verdict].label}
            </span>
            <ul className="mt-1 space-y-1 text-xs text-muted">
              {round.revision.responses.map((response) => (
                <li key={response.issue_id} className="flex gap-1.5">
                  <span className={cn('font-medium',
                    response.decision === 'accepted' ? 'text-good' :
                      response.decision === 'partially_accepted' ? 'text-warn' : 'text-bad')}>
                    {response.decision === 'accepted' ? 'Accepted' :
                      response.decision === 'partially_accepted' ? 'Partial' : 'Rejected'}
                  </span>
                  {response.issue_id}: {response.reason}
                </li>
              ))}
            </ul>
          </Message>
        )}
      </div>
    </Card>
  )
}

function Message({ author, tone, children }: { author: string; tone: 'draft' | 'review' | 'revision'; children: React.ReactNode }) {
  const isClaude = author === 'Claude'
  return (
    <div className="flex gap-2.5">
      <span className={cn('grid size-6 shrink-0 place-items-center rounded-full',
        isClaude ? 'bg-accent/15 text-accent' : 'bg-subtle text-muted')}>
        {isClaude ? <UserRound size={13} aria-hidden="true" /> : <MessageSquare size={13} aria-hidden="true" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="mb-1 text-xs font-medium text-muted">
          {author} <span className="font-normal">{tone === 'draft' ? 'drafts' : tone === 'review' ? 'reviews' : 'revises'}</span>
        </p>
        {children}
      </div>
    </div>
  )
}

function InlineIssue({ issue }: { issue: ReviewIssue }) {
  const severity = severityMeta[issue.severity]
  return (
    <li className="rounded-md border border-border bg-subtle px-2.5 py-1.5">
      <span className="flex items-center gap-1.5">
        <span className={cn('size-1.5 rounded-full', severity.dot)} aria-hidden="true" />
        <code className="font-mono text-[11px] text-muted">{issue.location}</code>
      </span>
      <p className="mt-0.5 text-xs text-foreground/85">{issue.problem}</p>
    </li>
  )
}

function IssueCard({ issue }: { issue: IssueTrack }) {
  const severity = severityMeta[issue.severity]
  const status = issueStatusMeta[issue.status]
  return (
    <Card className="px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span className={cn('size-1.5 rounded-full', severity.dot)} aria-hidden="true" />
        <code className="font-mono text-[11px] text-muted">{issue.location}</code>
        <span className="ml-auto flex items-center gap-1.5">
          <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium', status.className)}>{status.label}</span>
          <span className="text-[11px] tabular-nums text-muted">R{issue.firstRound}{issue.lastRound !== issue.firstRound ? '-' + issue.lastRound : ''}</span>
        </span>
      </div>
      <p className="mt-1 text-sm text-foreground/90">{issue.problem}</p>
    </Card>
  )
}

function DeadlockPanel({ state, onPick, onEdit }: {
  state: RunState; onPick: (index: number) => void; onEdit?: () => void
}) {
  const versions = state.deadlock?.versions ?? []
  const open = state.deadlock?.openIssues ?? []
  return (
    <Card className="mb-4 border-warn/30">
      <div className="flex items-center gap-2 border-b border-border/70 bg-warn/5 px-3 py-2.5">
        <AlertTriangle size={15} aria-hidden="true" className="text-warn" />
        <span className="text-sm font-semibold">The debate is deadlocked</span>
        <span className="ml-auto text-xs text-muted">Pick a version, edit it, or give a directive.</span>
      </div>
      <div className="grid gap-3 p-3 sm:grid-cols-2">
        {versions.map((version, index) => (
          <div key={version.label} className="rounded-md border border-border bg-subtle p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium">{version.label}</span>
              <button type="button" onClick={() => onPick(index)}
                className="inline-flex min-h-7 items-center gap-1 rounded-md bg-accent px-2.5 text-xs font-medium text-canvas hover:bg-accent/90">
                <Check size={13} aria-hidden="true" /> Use this
              </button>
            </div>
            <p className="line-clamp-6 break-words text-xs leading-relaxed text-muted">
              {summarizeBody(version.body).replace(/\*\*/g, '')}
            </p>
          </div>
        ))}
      </div>
      {open.length > 0 && (
        <div className="px-3 pb-3">
          <p className="mb-1.5 text-xs font-semibold text-muted">Open issues</p>
          <ul className="space-y-1">
            {open.map((issue) => (
              <li key={issue.id} className="text-xs text-foreground/85">
                <span className={cn('mr-1.5 inline-block size-1.5 rounded-full align-middle', severityMeta[issue.severity].dot)} aria-hidden="true" />
                <code className="font-mono text-[11px] text-muted">{issue.location}</code> {issue.problem}
              </li>
            ))}
          </ul>
        </div>
      )}
      {onEdit && (
        <div className="border-t border-border/70 px-3 py-2.5">
          <button type="button" onClick={onEdit}
            className="inline-flex min-h-7 items-center gap-1 rounded-md border border-border bg-panel px-2.5 text-xs text-foreground hover:bg-subtle">
            Edit a bullet by hand
          </button>
        </div>
      )}
    </Card>
  )
}

function summarizeBody(body: RunState['body']): string {
  if (!body) return ''
  const parts: string[] = []
  if (body.summary) parts.push(body.summary.text)
  for (const exp of body.experience) parts.push(...exp.bullets.map((bullet) => bullet.text))
  for (const project of body.projects) parts.push(...project.bullets.map((bullet) => bullet.text))
  return parts.join('\n')
}

function formatClock(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}
