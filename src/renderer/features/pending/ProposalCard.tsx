import { useEffect, useId, useState } from 'react'
import { Check, ChevronRight, Pencil, X } from 'lucide-react'
import { Badge, Button, Card, DiffText, JsonDiff, Label, Spinner, Textarea } from '../../components/ui'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import type { Proposal, ProposalRecord } from '../../../shared/types'
import type { ProposalValidation } from '../../../core/proposals'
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

export function ProposalCard({ proposal, onChange, validation: provided, managedValidation, disabled, immediateReview }: ProposalCardProps) {
  const invoke = useInvoke()
  const feedback = useApprovalFeedback()
  const fieldId = useId()
  const [local, setLocal] = useState(proposal)
  const [validation, setValidation] = useState<ProposalValidation>()
  const [generation, refresh] = useState(0)
  const [mode, setMode] = useState<'edit' | 'reject'>()
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<'approve' | 'edit' | 'reject'>()
  const [error, setError] = useState('')

  useEffect(() => { setLocal(proposal) }, [proposal])
  useAppEvent('proposals:changed', () => { if (local.status === 'pending') refresh((value) => value + 1) })
  useEffect(() => {
    if (managedValidation || local.status !== 'pending') return
    let active = true
    setValidation(undefined)
    void invoke('proposals:validate', { id: local.id }).then(
      (result) => { if (active) setValidation(result) },
      (cause: unknown) => { if (active) setValidation({ ok: false, reasons: [errorMessage(cause)] }) }
    )
    return () => { active = false }
  }, [generation, invoke, local.id, local.updatedAt, local.status, managedValidation])

  const update = (next: ProposalRecord) => {
    setLocal(next)
    onChange?.(next)
  }

  async function act(action: 'approve' | 'edit' | 'reject') {
    setError('')
    setBusy(action)
    try {
      if (action === 'approve' || (action === 'edit' && immediateReview)) {
        const edits = action === 'edit' ? { [local.id]: { after: draft.trim() || null } } : undefined
        const result = await invoke('proposals:approve', { ids: [local.id], edits })
        feedback(result)
        if (result.applied[0]) update(result.applied[0])
        const invalid = result.rejectedAsInvalid[0]
        if (invalid) {
          setError(invalid.reasons.join(' '))
          if (invalid.stale) update({ ...local, status: 'stale', validationReasons: invalid.reasons })
          if (action === 'edit' && !invalid.stale) return
        }
      } else if (action === 'edit') {
        const edit = local.fact ? { fact: { text: draft } } : { after: draft }
        update(await invoke('proposals:edit', { id: local.id, edit }))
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

  const checked = provided ?? validation
  const pending = local.status === 'pending'
  const stale = local.status === 'stale' || checked?.stale === true
  const quote = local.sourceQuote || local.fact?.source.quote
  const after = local.after
  const jsonBefore = parse(local.before)
  const jsonAfter = parse(after)
  const isJson = jsonBefore.ok && jsonAfter.ok && (local.before !== null || after !== null)
  const reasons = local.status === 'stale' ? local.validationReasons : checked?.reasons
  const statusLabel = ({ pending: 'Pending', stale: 'Stale', approved: 'Approved', edited_and_approved: 'Edited and approved',
    rejected: 'Rejected', undone: 'Undone' })[local.status]

  return <Card className="space-y-3 p-3.5 text-sm">
    <header className="space-y-2">
      <h3 className="break-words font-semibold">{local.summary}</h3>
      <div className="flex flex-wrap gap-1.5">
        <Badge variant="secondary" className="capitalize">{local.action.replaceAll('_', ' ')}</Badge>
        <Badge variant={local.confidence === 'high' ? 'good' : local.confidence === 'medium' ? 'warn' : 'secondary'} className="capitalize">{local.confidence} confidence</Badge>
        {!pending && <Badge variant={stale ? 'bad' : local.status.includes('approved') ? 'good' : 'outline'}>{statusLabel}</Badge>}
      </div>
      <code className="block break-all font-mono text-xs text-muted" translate="no">{local.target}</code>
    </header>
    {isJson ? <JsonDiff before={jsonBefore.value} after={jsonAfter.value} /> : <DiffText before={local.before} after={after} />}
    {local.reason && <p className="whitespace-pre-wrap break-words text-muted">{local.reason}</p>}
    {quote && <blockquote className="max-h-40 overflow-auto whitespace-pre-wrap break-words border-l-2 border-accent/50 pl-3 text-muted">
      <span className="mb-1 block text-xs font-medium text-foreground">Source quote</span>{quote}
    </blockquote>}
    {local.questions.length > 0 && <ul className="list-disc space-y-1 pl-5 text-warn">{local.questions.map((question, i) => <li key={i}>{question}</li>)}</ul>}
    {pending && !checked && <p role="status" className="flex items-center gap-2 text-xs text-muted"><Spinner /> Validating…</p>}
    {pending && checked?.ok && <p className="flex items-center gap-1.5 text-xs text-good"><Check size={13} aria-hidden /> Ready to approve</p>}
    {(stale || (pending && checked && !checked.ok)) && <div role="status" className="space-y-1 rounded-md bg-bad/10 p-2.5 text-xs text-bad">
      <p className="font-semibold">{stale ? 'Stale proposal. Ask the source to refresh it.' : 'This proposal needs changes before approval.'}</p>
      {reasons?.map((reason, index) => <p key={index}>{reason}</p>)}
    </div>}
    {local.rejectionReason && <p className="text-xs text-muted">Rejection reason: {local.rejectionReason}</p>}
    {error && <p role="alert" className="break-words text-xs text-bad">{error}</p>}
    {mode && <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void act(mode) }}>
      <Label htmlFor={fieldId}>{mode === 'edit' ? 'Proposed value' : 'Rejection reason (optional)'}</Label>
      <Textarea id={fieldId} name={mode === 'edit' ? 'proposal-value' : 'rejection-reason'} autoFocus rows={3}
        value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) event.currentTarget.form?.requestSubmit()
        }} />
      <div className="flex gap-2">
        <Button type="submit" variant={mode === 'reject' ? 'destructive' : 'default'} size="sm" disabled={disabled || !!busy}>
          {busy && <Spinner />}{mode === 'edit' ? (immediateReview ? 'Save and approve' : 'Save edit') : 'Reject proposal'}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setMode(undefined)} disabled={!!busy}>Cancel</Button>
      </div>
    </form>}
    {!mode && (pending || local.status === 'stale') && <div className="flex flex-wrap gap-2">
      {pending && <Button size="sm" disabled={disabled || !!busy || !checked?.ok || stale} onClick={() => void act('approve')}>
        {busy === 'approve' ? <Spinner /> : <Check size={14} aria-hidden />}Approve
      </Button>}
      {pending && !stale && after !== null && !(immediateReview && local.action === 'set_base_resume') && <Button variant="outline" size="sm" disabled={disabled || !!busy} onClick={() => { setDraft(after); setMode('edit') }}>
        <Pencil size={13} aria-hidden />Edit
      </Button>}
      <Button variant="ghost" size="sm" disabled={disabled || !!busy} onClick={() => {
        if (immediateReview) void act('reject')
        else { setDraft(''); setMode('reject') }
      }}>
        <X size={14} aria-hidden />Reject
      </Button>
    </div>}
  </Card>
}

export default ProposalCard
