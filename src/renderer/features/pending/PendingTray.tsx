import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ClipboardList } from 'lucide-react'
import { Button, EmptyState, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger, Spinner } from '../../components/ui'
import type { ProposalRecord } from '../../../shared/types'
import type { ProposalValidation } from '../../../core/proposals'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import { ProposalCard, ReviewButton, ReviewDisabledHint } from './ProposalCard'
import { useApprovalFeedback } from './useApproval'

const origins: Record<ProposalRecord['origin']['type'], string> = {
  chat: 'Chat', notes: 'Notes', import: 'Resume import', seed: 'Seed profile', manual: 'Manual edit', run: 'Tailoring run'
}

export function PendingTray({ open, onOpenChange, trigger }: {
  open: boolean; onOpenChange: (open: boolean) => void; trigger: ReactNode
}) {
  const invoke = useInvoke()
  const feedback = useApprovalFeedback()
  const title = useRef<HTMLHeadingElement>(null)
  const [records, setRecords] = useState<ProposalRecord[]>([])
  const [validations, setValidations] = useState<Record<string, ProposalValidation>>({})
  const [selected, setSelected] = useState<string[]>([])
  const [revision, refresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<'selected' | 'high' | 'clear' | 'refresh'>()
  const [error, setError] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const [visibleCounts, setVisibleCounts] = useState<Record<string, number>>({})

  useAppEvent('proposals:changed', () => refresh((value) => value + 1))
  useAppEvent('history:changed', () => refresh((value) => value + 1))
  useAppEvent('workspace:changed', () => {
    setSelected([])
    setVisibleCounts({})
    refresh((value) => value + 1)
  })

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    setValidations({})
    void (async () => {
      try {
        const pending = await invoke('proposals:pending', undefined)
        if (!active) return
        setRecords(pending)
        setSelected((previous) => previous.filter((id) => pending.some((record) => record.id === id)))
        setLoading(false)
        const reviewable = pending.filter(({ status }) => status !== 'already_applied')
        for (let index = 0; active && index < reviewable.length; index += 8) {
          const checked = await Promise.all(reviewable.slice(index, index + 8).map(async ({ id }) => {
            try { return [id, await invoke('proposals:validate', { id })] as const }
            catch (cause) { return [id, { ok: false, reasons: [errorMessage(cause)] }] as const }
          }))
          if (active) setValidations((previous) => ({ ...previous, ...Object.fromEntries(checked) }))
        }
      } catch (cause) {
        if (active) {
          setError(errorMessage(cause))
          setLoading(false)
        }
      }
    })()
    return () => { active = false }
  }, [invoke, open, revision])

  const groups = new Map<string, ProposalRecord[]>()
  for (const record of records) {
    const name = origins[record.origin.type]
    groups.set(name, [...(groups.get(name) ?? []), record])
  }
  const valid = (record: ProposalRecord) => record.status === 'pending' && validations[record.id]?.ok === true
  const chosen = records.filter((record) => valid(record) && selected.includes(record.id))
  const high = records.filter((record) => valid(record) && record.confidence === 'high')
  const validating = records.some((record) => record.status !== 'already_applied' && !validations[record.id])
  const stale = records.filter(({ id, status }) => status !== 'already_applied' && validations[id]?.canRefresh)
  const batchBlocked = busy ? 'Another proposal action is running.' : loading ? 'Loading pending changes.' : undefined

  async function mutate(action: NonNullable<typeof busy>) {
    setBusy(action)
    setError('')
    try {
      if (action === 'clear') {
        await invoke('proposals:clear', undefined)
        setConfirmClear(false)
      } else if (action === 'refresh') {
        await invoke('proposals:refresh', { ids: stale.map(({ id }) => id) })
      } else {
        const result = await invoke('proposals:approve', { ids: (action === 'selected' ? chosen : high).map(({ id }) => id) })
        feedback(result)
        const invalid = result.rejectedAsInvalid.map(({ id, reasons }) =>
          (records.find((record) => record.id === id)?.summary ?? id) + ': ' + reasons.join(' '))
        setError(invalid.join('\n'))
      }
      refresh((value) => value + 1)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(undefined)
    }
  }

  return <Sheet open={open} onOpenChange={(next) => { setConfirmClear(false); setError(''); onOpenChange(next) }}>
    <SheetTrigger asChild>{trigger}</SheetTrigger>
    <SheetContent onOpenAutoFocus={(event) => { event.preventDefault(); title.current?.focus({ preventScroll: true }) }}>
      <SheetHeader>
        <SheetTitle ref={title} tabIndex={-1}>Pending changes</SheetTitle>
        <SheetDescription>Review proposed edits from chat and notes.</SheetDescription>
      </SheetHeader>
      <div className="mb-3 flex flex-wrap gap-2">
        <ReviewButton size="sm" disabledReason={batchBlocked || (!chosen.length ? 'Select one or more proposals that are ready to approve.' : undefined)} onClick={() => void mutate('selected')}>
          {busy === 'selected' && <Spinner />}Approve selected{chosen.length > 0 && ' (' + chosen.length + ')'}
        </ReviewButton>
        <ReviewButton size="sm" variant="outline" disabledReason={batchBlocked || (validating ? 'Checking pending proposals.' : !high.length ? 'No high-confidence proposals are ready to approve.' : undefined)} onClick={() => void mutate('high')}>
          {busy === 'high' && <Spinner />}Approve all high confidence
        </ReviewButton>
        <ReviewButton size="sm" variant="outline" disabledReason={batchBlocked || (validating ? 'Checking pending proposals.' : !stale.length ? 'No stale proposals can be refreshed.' : undefined)} onClick={() => void mutate('refresh')}>
          {busy === 'refresh' && <Spinner />}Refresh all stale
        </ReviewButton>
        <ReviewButton size="sm" variant="ghost" disabledReason={batchBlocked || (!records.length ? 'There are no pending changes to clear.' : undefined)} onClick={() => setConfirmClear(true)}>Clear</ReviewButton>
      </div>
      {confirmClear && <div className="mb-3 space-y-2 rounded-lg border border-bad/40 p-3 text-sm">
        <p>Clear {records.length} changes? Pending proposals will be rejected. Already applied proposals will be dismissed.</p>
        <div className="flex gap-2">
          <ReviewButton size="sm" variant="destructive" disabledReason={batchBlocked} onClick={() => void mutate('clear')}>
            {busy === 'clear' && <Spinner />}Clear changes
          </ReviewButton>
          <ReviewButton size="sm" variant="ghost" disabledReason={batchBlocked} onClick={() => setConfirmClear(false)}>Cancel</ReviewButton>
        </div>
      </div>}
      {error && <p role="alert" className="mb-3 whitespace-pre-line break-words text-sm text-bad">{error}</p>}
      {loading && <p role="status" className="mb-3 flex items-center gap-2 text-sm text-muted"><Spinner /> Loading proposals…</p>}
      {!loading && !records.length && !error && <EmptyState icon={ClipboardList} title="No pending changes" description="Proposals from chat, notes, and imports will appear here." />}
      <div className="min-h-0 flex-1 space-y-5 overflow-auto overscroll-contain p-1" aria-busy={loading || !!busy}>
        {[...groups].map(([origin, entries]) => <section key={origin} className="space-y-2">
          <h2 className="text-sm font-semibold text-muted">{origin} <span className="tabular-nums">({entries.length})</span></h2>
          {entries.slice(0, visibleCounts[origin] ?? 20).map((record) => {
            const selectReason = batchBlocked || (valid(record) ? undefined : record.status === 'already_applied'
              ? 'This change is already applied.' : validations[record.id]?.stale || record.status === 'stale'
                ? 'Refresh this proposal before selecting it.' : validations[record.id]
                  ? 'Edit this proposal before selecting it.' : 'Validating this proposal.')
            return <div key={record.id} className="space-y-1.5">
              <ReviewDisabledHint reason={selectReason}>
                <label className="inline-flex min-h-7 items-center gap-2 rounded-md text-xs text-muted">
                  <input type="checkbox" name="selected-proposal" className="size-4 accent-accent" disabled={!!selectReason}
                    checked={selected.includes(record.id) && !!valid(record)} onChange={(event) =>
                      setSelected((previous) => event.target.checked ? [...previous, record.id] : previous.filter((id) => id !== record.id))}
                    aria-label={'Select ' + record.summary} /> Select for batch
                </label>
              </ReviewDisabledHint>
              <ProposalCard proposal={record} disabled={!!busy} managedValidation validation={validations[record.id]} onChange={() => refresh((value) => value + 1)} />
            </div>
          })}
          {(visibleCounts[origin] ?? 20) < entries.length && <Button size="sm" variant="outline" onClick={() =>
            setVisibleCounts((counts) => ({ ...counts, [origin]: (counts[origin] ?? 20) + 20 }))}>Show more {origin.toLowerCase()} proposals</Button>}
        </section>)}
      </div>
    </SheetContent>
  </Sheet>
}
