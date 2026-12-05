import { useEffect, useId, useState, type ReactNode } from 'react'
import { Check, ChevronRight, Pencil, RefreshCw, X } from 'lucide-react'
import { Badge, Button, Card, DiffText, JsonDiff, Label, Spinner, Textarea, Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui'
import type { ButtonProps } from '../../components/ui/button'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import type { Proposal, ProposalRecord } from '../../../shared/types'
import type { ProposalEdit, ProposalValidation } from '../../../core/proposals'
import { useApprovalFeedback } from './useApproval'

export interface ProposalCardProps {
  proposal: ProposalRecord
  onChange?: (proposal: ProposalRecord) => void
  validation?: ProposalValidation
  managedValidation?: boolean
  disabled?: boolean
  immediateReview?: boolean
}

export function DroppedProposalCard({ proposal, reason }: { proposal: Proposal; reason: string }) {
  const summary = typeof proposal?.summary === 'string' ? proposal.summary : ''
  return <details className="group rounded-lg border border-border/70 bg-subtle/40 text-sm text-muted">
    <summary className="flex min-h-9 cursor-pointer list-none items-start gap-2 rounded-lg px-3 py-2 [&::-webkit-details-marker]:hidden">
      <ChevronRight size={14} className="mt-0.5 shrink-0 group-open:rotate-90" aria-hidden />
      <span className="shrink-0 font-medium">Not proposed</span>
      {summary && <span className="min-w-0 break-words">{summary}</span>}
    </summary>
    <p className="whitespace-pre-wrap break-words px-3 pb-3 pl-9 text-xs">{reason}</p>
  </details>
}

function parse(value: string | null): { ok: boolean; value?: unknown } {
  if (value === null) return { ok: true }
  try { return { ok: true, value: JSON.parse(value) as unknown } }
  catch { return { ok: false } }
}

export function ReviewDisabledHint({ reason, children }: { reason?: string; children: ReactNode }) {
  if (!reason) return children
  return <Tooltip>
    <TooltipTrigger asChild>
      <span className="inline-flex rounded-md [&_button:disabled]:pointer-events-none [&_input:disabled]:pointer-events-none"
        tabIndex={0} data-disabled-reason={reason}>{children}</span>
    </TooltipTrigger>
    <TooltipContent>{reason}</TooltipContent>
  </Tooltip>
}

export function ReviewButton({ disabledReason, ...props }: ButtonProps & { disabledReason?: string }) {
  return <ReviewDisabledHint reason={disabledReason}><Button {...props} disabled={Boolean(disabledReason)} /></ReviewDisabledHint>
}

function draftEdit(record: ProposalRecord, value: string): ProposalEdit {
  return record.fact ? { fact: { text: value } } : { after: value === '' && record.after === null ? null : value }
}

function QuestionAnswer({ question, answer, disabledReason, save }: {
  question: string; answer?: string; disabledReason?: string; save: (text: string) => void
}) {
  const id = useId()
  const [text, setText] = useState(answer ?? '')
  return <form className="space-y-1.5" onSubmit={(event) => {
    event.preventDefault()
    if (text.trim() && text.trim() !== answer && !disabledReason) save(text)
  }}>
    <p id={id + '-question'} className="break-words text-warn">{question}</p>
    <Label htmlFor={id}>Answer</Label>
    <Textarea id={id} name="proposal-answer" aria-describedby={id + '-question'} rows={2} value={text}
      onChange={(event) => setText(event.target.value)} />
    <div className="flex flex-wrap items-center gap-2">
      <ReviewButton type="submit" variant="outline" size="sm"
        disabledReason={disabledReason || (!text.trim() ? 'Enter an answer.' : text.trim() === answer ? 'This answer is already saved.' : undefined)}>
        Save answer
      </ReviewButton>
      {answer && <span role="status" className="text-xs text-muted">Answer saved with this proposal.</span>}
    </div>
  </form>
}

export function ProposalCard({ proposal, onChange, validation: provided, managedValidation, disabled, immediateReview }: ProposalCardProps) {
  const invoke = useInvoke()
  const feedback = useApprovalFeedback()
  const fieldId = useId()
  const [local, setLocal] = useState(proposal)
  const [validation, setValidation] = useState<ProposalValidation>()
  const [generation, refresh] = useState(0)
  const [mode, setMode] = useState<'edit' | 'reject'>()
  const [draft, setDraft] = useState('')
  const [draftCheck, setDraftCheck] = useState<{ value: string; result: ProposalValidation }>()
  const [busy, setBusy] = useState<'approve' | 'edit' | 'reject' | 'refresh' | 'dismiss' | 'answer'>()
  const [error, setError] = useState('')

  useEffect(() => { setLocal(proposal) }, [proposal])
  useAppEvent('proposals:changed', () => refresh((value) => value + 1))
  useAppEvent('history:changed', () => refresh((value) => value + 1))
  useEffect(() => {
    if (managedValidation || (local.status !== 'pending' && local.status !== 'stale')) return
    let active = true
    setValidation(undefined)
    void invoke('proposals:validate', { id: local.id }).then(
      (result) => { if (active) setValidation(result) },
      (cause: unknown) => { if (active) setValidation({ ok: false, reasons: [errorMessage(cause)] }) }
    )
    return () => { active = false }
  }, [generation, invoke, local.id, local.updatedAt, local.status, managedValidation])
  useEffect(() => {
    if (mode !== 'edit') return
    let active = true
    const timer = setTimeout(() => {
      void invoke('proposals:validate', { id: local.id, edit: draftEdit(local, draft) }).then(
        (result) => { if (active) setDraftCheck({ value: draft, result }) },
        (cause: unknown) => { if (active) setDraftCheck({ value: draft, result: { ok: false, reasons: [errorMessage(cause)] } }) })
    }, 180)
    return () => { active = false; clearTimeout(timer) }
  }, [draft, generation, invoke, local, mode])

  const update = (next: ProposalRecord) => {
    setLocal(next)
    onChange?.(next)
  }

  const checked = provided ?? validation
  const reviewable = local.status === 'pending' || local.status === 'stale'
  const alreadyApplied = local.status === 'already_applied' && !local.dismissedAt
  const stale = reviewable && (local.status === 'stale' || checked?.stale === true)
  const currentReasons = checked?.reasons.length ? checked.reasons : local.validationReasons
  const unavailable = disabled || busy ? 'Another proposal action is running.' : undefined
  const approveReason = unavailable || (!checked ? 'Validating this proposal.' :
    stale ? 'Refresh this proposal before approving.' : !checked.ok ? 'Edit this proposal before approving.' : undefined)
  const draftValidation = draftCheck?.value === draft ? draftCheck.result : undefined
  const saveReason = unavailable || (mode === 'edit' && (!draftValidation ? 'Validating this edit.' :
    !draftValidation.ok && !draftValidation.stale ? 'Fix the validation errors before saving.' : undefined)) || undefined
  const editAndApprove = immediateReview && !stale && !alreadyApplied

  async function act(action: NonNullable<typeof busy>, edit?: ProposalEdit) {
    setError('')
    setBusy(action)
    try {
      if (action === 'approve' || (action === 'edit' && editAndApprove && !edit)) {
        const edits = action === 'edit' ? { [local.id]: draftEdit(local, draft) } : undefined
        const result = await invoke('proposals:approve', { ids: [local.id], edits })
        feedback(result)
        if (result.applied[0]) update(result.applied[0])
        const invalid = result.rejectedAsInvalid[0]
        if (invalid) {
          setError(invalid.reasons.join(' '))
          if (invalid.stale) {
            setValidation({ ...invalid, ok: false })
            update({ ...local, status: 'stale', validationReasons: invalid.reasons })
          }
          if (action === 'edit' && !invalid.stale) return
        }
      } else if (action === 'edit' || action === 'answer') {
        update(await invoke('proposals:edit', { id: local.id, edit: edit ?? draftEdit(local, draft) }))
      } else if (action === 'refresh') {
        const [next] = await invoke('proposals:refresh', { ids: [local.id] })
        if (!next) {
          onChange?.(local)
          refresh((value) => value + 1)
          throw new Error('This proposal could not be refreshed. Check its current status.')
        }
        update(next)
      } else if (action === 'dismiss') {
        update(await invoke('proposals:dismiss', { id: local.id }))
      } else {
        update(await invoke('proposals:reject', { id: local.id, reason: immediateReview ? undefined : draft.trim() || undefined }))
      }
      setMode(undefined)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(undefined)
    }
  }

  const quote = local.sourceQuote || local.fact?.source.quote
  const after = local.after
  const jsonBefore = parse(local.before)
  const jsonAfter = parse(after)
  const isJson = jsonBefore.ok && jsonAfter.ok && (local.before !== null || after !== null)
  const current = checked?.current
  const uppercaseName = local.target === 'identity.name' && after && /\p{Lu}/u.test(after) && after.toUpperCase() === after
  const titleName = uppercaseName ? after.toLowerCase().replace(/(^|[\s\p{Pd}'’])(\p{L})/gu,
    (_match, prefix: string, letter: string) => prefix + letter.toUpperCase()) : undefined
  const startEdit = (value: string) => {
    setError('')
    setDraftCheck(undefined)
    setDraft(value)
    setMode('edit')
  }
  const statusLabel = ({ pending: 'Pending', stale: 'Stale', already_applied: 'Already applied', approved: 'Approved', edited_and_approved: 'Edited and approved',
    rejected: 'Rejected', undone: 'Undone' })[local.status]

  return <Card data-proposal-id={local.id} className="space-y-3 p-3.5 text-sm">
    <header className="space-y-2">
      <h3 className="break-words font-semibold">{local.summary}</h3>
      <div className="flex flex-wrap gap-1.5">
        <Badge variant="secondary" className="capitalize">{local.action.replaceAll('_', ' ')}</Badge>
        <Badge variant={local.confidence === 'high' ? 'good' : local.confidence === 'medium' ? 'warn' : 'secondary'} className="capitalize">{local.confidence} confidence</Badge>
        {local.status !== 'pending' && <Badge variant={stale ? 'bad' : alreadyApplied || local.status.includes('approved') ? 'good' : 'outline'}>{statusLabel}</Badge>}
      </div>
      <code className="block break-all font-mono text-xs text-muted" translate="no">{local.target}</code>
    </header>
    <div className={stale && current !== undefined ? 'grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2' : undefined}>
      {isJson ? <JsonDiff before={jsonBefore.value} after={jsonAfter.value} /> : <DiffText before={local.before} after={after} />}
      {stale && current !== undefined && <div className="rounded-md border border-border bg-subtle/40 p-2 text-xs">
        <p className="mb-1 font-medium">Current value</p>
        <p className="max-h-40 overflow-auto whitespace-pre-wrap break-words">{current || 'Empty text'}</p>
      </div>}
    </div>
    {local.reason && <p className="whitespace-pre-wrap break-words text-muted">{local.reason}</p>}
    {quote && <blockquote className="max-h-40 overflow-auto whitespace-pre-wrap break-words border-l-2 border-accent/50 pl-3 text-muted">
      <span className="mb-1 block text-xs font-medium text-foreground">Source quote</span>{quote}
    </blockquote>}
    {local.questions.map((question, i) => reviewable || alreadyApplied
      ? <QuestionAnswer key={i} question={question} answer={local.answers?.[question]} disabledReason={unavailable}
          save={(text) => void act('answer', { answer: { question, text } })} />
      : <p key={i} className="break-words text-warn">{question}{local.answers?.[question] && <span className="block text-muted">{local.answers[question]}</span>}</p>)}
    {!mode && (reviewable || alreadyApplied) && titleName && titleName !== after && <ReviewButton size="sm" variant="outline"
      disabledReason={unavailable} onClick={() => void act('edit', { after: titleName })}>Use {titleName} style capitalization</ReviewButton>}
    {reviewable && !checked && <p role="status" className="flex items-center gap-2 text-xs text-muted"><Spinner /> Validating…</p>}
    {reviewable && !stale && checked?.ok && <p className="flex items-center gap-1.5 text-xs text-good"><Check size={13} aria-hidden /> Ready to approve</p>}
    {(stale || (reviewable && checked && !checked.ok)) && <div role="status" className="space-y-1 rounded-md bg-bad/10 p-2.5 text-xs text-bad">
      <p className="font-semibold">{stale ? 'Stale proposal' : 'This proposal needs changes before approval.'}</p>
      {currentReasons?.map((reason, index) => <p key={index}>{reason}</p>)}
    </div>}
    {alreadyApplied && <p role="status" className="text-xs text-muted">The workspace already has this change.</p>}
    {local.rejectionReason && <p className="text-xs text-muted">Rejection reason: {local.rejectionReason}</p>}
    {error && <p role="alert" className="break-words text-xs text-bad">{error}</p>}
    {mode && <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (!saveReason) void act(mode) }}>
      <Label htmlFor={fieldId}>{mode === 'edit' ? local.fact ? 'Fact text' : 'Proposed value' : 'Rejection reason (optional)'}</Label>
      <Textarea id={fieldId} name={mode === 'edit' ? 'proposal-value' : 'rejection-reason'} autoFocus rows={3}
        value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) event.currentTarget.form?.requestSubmit()
        }} />
      {mode === 'edit' && <div role="status" className="space-y-1 text-xs">
        {!draftValidation ? <p className="text-muted">Validating edit…</p> : draftValidation.ok ? <p className="text-good">Ready to save</p> :
          draftValidation.reasons.map((reason, index) => <p key={index} className="text-bad">{reason}</p>)}
      </div>}
      <div className="flex gap-2">
        <ReviewButton type="submit" variant={mode === 'reject' ? 'destructive' : 'default'} size="sm" disabledReason={saveReason}>
          {busy && <Spinner />}{mode === 'edit' ? (editAndApprove ? 'Save and approve' : 'Save edit') : 'Reject proposal'}
        </ReviewButton>
        <ReviewButton variant="ghost" size="sm" onClick={() => setMode(undefined)} disabledReason={unavailable}>Cancel</ReviewButton>
      </div>
    </form>}
    {!mode && (reviewable || alreadyApplied) && <div className="flex flex-wrap gap-2">
      {reviewable && <ReviewButton size="sm" disabledReason={approveReason} onClick={() => void act('approve')}>
        {busy === 'approve' ? <Spinner /> : <Check size={14} aria-hidden />}Approve
      </ReviewButton>}
      {stale && <ReviewButton variant="outline" size="sm"
        disabledReason={unavailable || (!checked ? 'Checking the current value.' : !checked.canRefresh ? currentReasons?.[0] ?? 'This proposal cannot be refreshed.' : undefined)}
        onClick={() => void act('refresh')}>
        {busy === 'refresh' ? <Spinner /> : <RefreshCw size={13} aria-hidden />}Refresh
      </ReviewButton>}
      {!(immediateReview && local.action === 'set_base_resume') && <ReviewButton variant="outline" size="sm" disabledReason={unavailable} onClick={() => startEdit(after ?? '')}>
        <Pencil size={13} aria-hidden />Edit
      </ReviewButton>}
      {reviewable && <ReviewButton variant="ghost" size="sm" disabledReason={unavailable} onClick={() => {
        if (immediateReview) void act('reject')
        else { setDraft(''); setMode('reject') }
      }}>
        <X size={14} aria-hidden />Reject
      </ReviewButton>}
      {alreadyApplied && <ReviewButton variant="ghost" size="sm" disabledReason={unavailable} onClick={() => void act('dismiss')}>Dismiss</ReviewButton>}
    </div>}
  </Card>
}

export default ProposalCard
