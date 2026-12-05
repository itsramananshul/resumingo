import { severityMeta } from './status'
import { useInvoke, errorMessage } from '../../lib/api'
import { useId, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, MessageSquare, Send, UserRound } from 'lucide-react'
import type { DebateRound, IssueTrack, ReviewIssue, RunState } from '../../../shared/run'
import { Badge, Button, Card, CardSection, EmptyState, Input, Spinner } from '../../components/ui'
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

  const resume = async () => {
    setSending(true)
    setError('')
    try { await invoke('runs:resume', { id: state.id }) }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setSending(false) }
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
      {state.strategy && <StrategyCard strategy={state.strategy} busy={sending} onAnswer={async (answers) => {
        setSending(true)
        setError('')
        try { await invoke('runs:answerStrategy', { id: state.id, answers }) }
        catch (cause) { setError(errorMessage(cause)) }
        finally { setSending(false) }
      }} />}
      {state.deadlock && <DeadlockPanel state={state} onPick={pick} onEdit={onEditBullets} onContinue={resume} busy={sending} />}

      {(state.status === 'analyzing' || state.status === 'tailoring' && !state.strategy && !state.rounds.length) ? (
        <p role="status" className="flex items-center gap-2 rounded-lg border border-border bg-panel p-4 text-sm">
          <Spinner className="text-accent" /> {activeStep?.message || 'Analyzing the job and base resume…'}
        </p>
      ) : state.rounds.length === 0 && !state.deadlock && !state.strategy ? (
        <EmptyState icon={MessageSquare} title="No debate yet"
          description="Start Tailor to have your models take turns rewriting until both approve or the run needs your input." />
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
            Give both models an instruction for the next rewrite. Sending a directive also resumes a stalled debate.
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

function StrategyCard({ strategy, busy, onAnswer }: {
  strategy: NonNullable<RunState['strategy']>; busy: boolean; onAnswer: (answers: string[]) => Promise<void>
}) {
  const id = useId()
  const [answers, setAnswers] = useState(strategy.conflicts.map(({ answer }) => answer ?? ''))
  const needsAnswers = strategy.conflicts.some(({ answer }) => !answer)
  const name = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' }[strategy.adapter]
  return <Card className="mb-3 space-y-3 p-3">
    <h2 className="text-sm font-semibold">{name}'s strategy</h2>
    <p className="whitespace-pre-wrap break-words text-sm text-muted">{strategy.plan}</p>
    {needsAnswers && <form className="space-y-2 border-t border-border pt-2" onSubmit={(event) => {
      event.preventDefault()
      void onAnswer(answers)
    }}>
      <h3 className="text-sm font-semibold">Confirm which details to use</h3>
      {strategy.conflicts.map(({ question, options }, index) => {
        const field = id + '-' + index
        return <div key={field} className="space-y-1">
          <label htmlFor={field} className="block text-sm">{question}</label>
          <p className="text-xs text-muted">{options.join(' · ')}</p>
          <Input id={field} name={field} list={field + '-options'} required value={answers[index]}
            onChange={(event) => setAnswers((values) => values.map((value, position) => position === index ? event.target.value : value))} />
          <datalist id={field + '-options'}>
            {[...new Set([...options, 'Leave this claim out'])].map((value) => <option key={value} value={value} />)}
          </datalist>
        </div>
      })}
      <Button size="sm" type="submit" disabled={busy}>{busy && <Spinner />} Continue with these answers</Button>
    </form>}
    {!needsAnswers && strategy.conflicts.map(({ question, answer }, index) =>
      <p className="text-sm text-muted" key={index}>{question} <strong>{answer}</strong></p>)}
  </Card>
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
        {active && !round.rewrite && !round.review && <p role="status" className="flex items-center gap-2 text-[13px] text-muted">
          <Spinner className="text-accent" /> Rewriting the resume…
        </p>}
        {round.rewrite && <Message author={{ claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' }[round.rewrite.adapter]}
          tone={round.rewrite.verdict === 'approve' && round.rewrite.unchanged ? 'approve' : 'rewrite'}>
          <p className="break-words text-sm text-foreground/90">{round.rewrite.note}</p>
          {!!round.lint.length && <ul className="mt-2 space-y-1 text-xs text-muted">
            {round.lint.map(({ where, rule, detail }, index) => <li key={index} className="break-words">{where} · {rule} · {detail}</li>)}
          </ul>}
        </Message>}
        {!round.rewrite && round.draft && (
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

function Message({ author, tone, children }: { author: string; tone: 'draft' | 'review' | 'revision' | 'approve' | 'rewrite'; children: React.ReactNode }) {
  const isClaude = author === 'Claude'
  return (
    <div className="flex gap-2.5">
      <span className={cn('grid size-6 shrink-0 place-items-center rounded-full',
        isClaude ? 'bg-accent/15 text-accent' : 'bg-subtle text-muted')}>
        {isClaude ? <UserRound size={13} aria-hidden="true" /> : <MessageSquare size={13} aria-hidden="true" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="mb-1 text-xs font-medium text-muted">
          {author} <span className="font-normal">{tone === 'draft' ? 'drafts' : tone === 'review' ? 'reviews' : tone === 'approve' ? 'approved' : tone === 'rewrite' ? 'rewrote' : 'revises'}</span>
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

function DeadlockPanel({ state, onPick, onEdit, onContinue, busy }: {
  state: RunState; onPick: (index: number) => void; onEdit?: () => void; onContinue: () => void; busy: boolean
}) {
  const versions = state.deadlock?.versions ?? []
  const open = state.deadlock?.openIssues ?? []
  return (
    <Card className="mb-4 border-warn/30">
      <div className="flex items-center gap-2 border-b border-border/70 bg-warn/5 px-3 py-2.5">
        <AlertTriangle size={15} aria-hidden="true" className="text-warn" />
        <span className="text-sm font-semibold">The debate needs your input</span>
        <span className="ml-auto text-xs text-muted">Three rounds changed almost nothing.</span>
      </div>
      <div className="grid gap-3 p-3 sm:grid-cols-2">
        {versions.map((version, index) => (
          <div key={version.label} className="rounded-md border border-border bg-subtle p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium">{version.label}</span>
              <button type="button" disabled={busy} onClick={() => onPick(index)}
                className="inline-flex min-h-7 items-center gap-1 rounded-md bg-accent px-2.5 text-xs font-medium text-canvas hover:bg-accent/90">
                <Check size={13} aria-hidden="true" /> Use this
              </button>
            </div>
            {version.note && <p className="mb-2 break-words text-xs text-muted">{version.note}</p>}
            <details>
              <summary className="min-h-6 cursor-pointer text-xs font-medium">Read this version</summary>
              <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-muted">
                {summarizeBody(version.body).replace(/\*\*/g, '')}
              </p>
            </details>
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
      <div className="flex flex-wrap gap-2 border-t border-border/70 px-3 py-2.5">
        <Button size="sm" disabled={busy} onClick={onContinue}>{busy && <Spinner />} Continue</Button>
        {onEdit && <Button size="sm" variant="outline" disabled={busy} onClick={onEdit}>Edit a bullet by hand</Button>}
      </div>
    </Card>
  )
}

function summarizeBody(body: RunState['body']): string {
  if (!body) return ''
  const parts: string[] = []
  if (body.summary) parts.push(body.summary.text)
  const education = body.education
  parts.push([education.school, education.location, education.degree_line, education.date].filter(Boolean).join(' · '))
  for (const bullet of education.bullets) parts.push('• ' + bullet.text)
  for (const exp of body.experience) {
    parts.push([exp.org, exp.title, exp.location, exp.dates].filter(Boolean).join(' · '))
    for (const bullet of exp.bullets) parts.push('• ' + bullet.text)
  }
  for (const project of body.projects) {
    parts.push([project.name, project.subtitle, project.date].filter(Boolean).join(' · '))
    for (const bullet of project.bullets) parts.push('• ' + bullet.text)
  }
  parts.push(...body.awards.map(({ label, text }) => label + ': ' + text))
  parts.push(...body.skills.map(({ label, items }) => label + ': ' + items))
  return parts.join('\n')
}

function formatClock(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}
