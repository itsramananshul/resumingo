import { useEffect, useState, type ReactNode } from 'react'
import { ClipboardList } from 'lucide-react'
import { Button, EmptyState, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger, Spinner } from '../../components/ui'
import type { ProposalRecord } from '../../../shared/types'
import type { ProposalValidation } from '../../../core/proposals'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import { ProposalCard } from './ProposalCard'
import { useApprovalFeedback } from './useApproval'

const origins: Record<ProposalRecord['origin']['type'], string> = {
  chat: 'Chat', notes: 'Notes', import: 'Resume import', seed: 'Seed profile', manual: 'Manual edit', run: 'Tailoring run'
}

export function PendingTray({ open, onOpenChange, trigger }: {
  open: boolean; onOpenChange: (open: boolean) => void; trigger: ReactNode
}) {
  const invoke = useInvoke()
  const feedback = useApprovalFeedback()
  const [records, setRecords] = useState<ProposalRecord[]>([])
  const [validations, setValidations] = useState<Record<string, ProposalValidation>>({})
  const [selected, setSelected] = useState<string[]>([])
  const [revision, refresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<'selected' | 'high' | 'clear'>()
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
        for (let index = 0; active && index < pending.length; index += 8) {
          const checked = await Promise.all(pending.slice(index, index + 8).map(async ({ id }) => {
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
  const valid = (record: ProposalRecord) => validations[record.id]?.ok && !validations[record.id].stale
  const chosen = records.filter((record) => valid(record) && selected.includes(record.id))
  const high = records.filter((record) => valid(record) && record.confidence === 'high')
  const validatingHigh = records.some((record) => record.confidence === 'high' && !validations[record.id])

  async function mutate(action: 'selected' | 'high' | 'clear') {
    setBusy(action)
    setError('')
    try {
      if (action === 'clear') {
        await invoke('proposals:clear', undefined)
        setConfirmClear(false)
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
    <SheetContent>
      <SheetHeader>
        <SheetTitle>Pending changes</SheetTitle>
        <SheetDescription>Review proposed edits from chat, notes, and resume imports.</SheetDescription>
      </SheetHeader>
      <div className="mb-3 flex flex-wrap gap-2">
        <Button size="sm" disabled={!!busy || loading || !chosen.length} onClick={() => void mutate('selected')}>
          {busy === 'selected' && <Spinner />}Approve selected{chosen.length > 0 && ' (' + chosen.length + ')'}
        </Button>
        <Button size="sm" variant="outline" disabled={!!busy || loading || validatingHigh || !high.length} onClick={() => void mutate('high')}>
          {busy === 'high' && <Spinner />}Approve all high confidence
        </Button>
        <Button size="sm" variant="ghost" disabled={!!busy || loading || !records.length} onClick={() => setConfirmClear(true)}>Clear</Button>
      </div>
      {confirmClear && <div className="mb-3 space-y-2 rounded-lg border border-bad/40 p-3 text-sm">
        <p>Reject all {records.length} pending changes?</p>
        <div className="flex gap-2">
          <Button size="sm" variant="destructive" disabled={!!busy} onClick={() => void mutate('clear')}>
            {busy === 'clear' && <Spinner />}Reject all
          </Button>
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setConfirmClear(false)}>Cancel</Button>
        </div>
      </div>}
      {error && <p role="alert" className="mb-3 whitespace-pre-line break-words text-sm text-bad">{error}</p>}
      {loading && <p role="status" className="mb-3 flex items-center gap-2 text-sm text-muted"><Spinner /> Loading proposals…</p>}
      {!loading && !records.length && !error && <EmptyState icon={ClipboardList} title="No pending changes" description="Proposals from chat, notes, and imports will appear here." />}
      <div className="min-h-0 flex-1 space-y-5 overflow-auto overscroll-contain p-1" aria-busy={loading || !!busy}>
        {[...groups].map(([origin, entries]) => <section key={origin} className="space-y-2">
          <h2 className="text-sm font-semibold text-muted">{origin} <span className="tabular-nums">({entries.length})</span></h2>
          {entries.slice(0, visibleCounts[origin] ?? 20).map((record) => <div key={record.id} className="space-y-1.5">
            <label className="inline-flex min-h-7 items-center gap-2 text-xs text-muted">
              <input type="checkbox" name="selected-proposal" className="size-4 accent-accent" disabled={!!busy || !valid(record)}
                checked={selected.includes(record.id) && !!valid(record)} onChange={(event) =>
                  setSelected((previous) => event.target.checked ? [...previous, record.id] : previous.filter((id) => id !== record.id))}
                aria-label={'Select ' + record.summary} /> Select for batch
            </label>
            <ProposalCard proposal={record} disabled={!!busy} managedValidation validation={validations[record.id]} onChange={() => refresh((value) => value + 1)} />
          </div>)}
          {(visibleCounts[origin] ?? 20) < entries.length && <Button size="sm" variant="outline" onClick={() =>
            setVisibleCounts((counts) => ({ ...counts, [origin]: (counts[origin] ?? 20) + 20 }))}>Show more {origin.toLowerCase()} proposals</Button>}
        </section>)}
      </div>
    </SheetContent>
  </Sheet>
}
