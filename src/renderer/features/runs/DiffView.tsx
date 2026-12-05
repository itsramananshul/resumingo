import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { ArrowRight, Circle, Minus, MoveRight, Pencil, Pin, Plus, X } from 'lucide-react'
import { diffWords } from 'diff'
import { bodyBullets } from '../../../core/resume/body-paths'
import type { IpcResponse } from '../../../shared/ipc'
import type { BulletDiff, RunState } from '../../../shared/run'
import type { Fact } from '../../../shared/types'
import { Button, Card, EmptyState, Input, Label, Popover, PopoverContent, PopoverTrigger, Skeleton, Spinner, Textarea, Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui'
import { errorMessage, useAppEvent, useInvoke, useIpcQuery } from '../../lib/api'
import { cn } from '../../lib/cn'
import { severityMeta } from './status'

const statusMeta = {
  unchanged: { label: 'Unchanged', icon: Circle, className: 'bg-subtle text-muted' },
  edited: { label: 'Edited', icon: ArrowRight, className: 'bg-warn/10 text-warn' },
  added: { label: 'Added', icon: Plus, className: 'bg-good/10 text-good' },
  removed: { label: 'Removed', icon: Minus, className: 'bg-bad/10 text-bad' },
  moved: { label: 'Moved', icon: MoveRight, className: 'bg-accent/10 text-accent' }
} as const

export function DiffView({ state, busy, onBusy, onDirty, onUpdate, onEdited }: {
  state: RunState; busy: string; onBusy: (name: string) => void; onDirty: (dirty: boolean) => void
  onUpdate: (state: RunState) => void; onEdited: () => void
}) {
  const invoke = useInvoke()
  const { data: changes, error: diffError, refetch: refreshDiff } = useIpcQuery('runs:diff', { id: state.id })
  const { data: profile, refetch: refreshProfile } = useIpcQuery('profile:get')
  const [editing, setEditing] = useState<string>()
  const bodyVersion = JSON.stringify(state.body)
  const lastBodyVersion = useRef(bodyVersion)
  const editable = ['paused', 'deadlock', 'completed'].includes(state.status)

  useEffect(() => {
    if (bodyVersion === lastBodyVersion.current) return
    lastBodyVersion.current = bodyVersion
    refreshDiff()
  }, [bodyVersion, refreshDiff])
  useAppEvent('history:changed', refreshProfile)
  useAppEvent('workspace:changed', refreshProfile)
  useLayoutEffect(() => {
    if (!editable) { setEditing(undefined); onDirty(false) }
  }, [editable, onDirty])

  const factMap = useMemo(() => new Map(profile?.facts.map((fact) => [fact.id, fact])), [profile])
  const byPath = new Map(changes?.filter(({ status }) => status !== 'removed').map((item) => [item.path, item]))
  const body = state.body
  const current = body ? [...(body.summary ? [{ ...body.summary, where: 'summary' }] : []), ...bodyBullets(body)] : []
  const items: BulletDiff[] = current.map(({ where, text, facts }) => {
    const previous = byPath.get(where)
    const status = previous?.before !== undefined && previous.before !== text ? 'edited' : previous?.status ?? 'added'
    return { path: where, status, before: previous?.before, after: text, facts }
  })
  items.push(...(changes?.filter(({ status }) => status === 'removed') ?? []))

  async function pin(path: string, pinned: boolean) {
    onBusy('pin:' + path)
    try { onUpdate(await invoke('runs:pin', { id: state.id, path, pinned })) }
    finally { onBusy('') }
  }

  async function save(path: string, text: string, facts: string[]) {
    onBusy('edit:' + path)
    try {
      const result = await invoke('runs:editBullet', { id: state.id, path, text, facts })
      if (result.applied) {
        onUpdate(result.state)
        onEdited()
      }
      return result
    } finally { onBusy('') }
  }

  if (!changes && !diffError && !items.length && body) {
    return <Card className="m-4 space-y-3 p-4">{[0, 1, 2].map((index) => <Skeleton key={index} className="h-14" />)}</Card>
  }

  return <div className="p-4">
    {diffError && <p role="alert" className="mb-3 break-words text-sm text-bad">{diffError}</p>}
    {!items.length ? <EmptyState icon={ArrowRight} title="No diff yet"
      description="Bullet changes and fact IDs appear when the draft is ready." /> : <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Bullet changes</h2>
        {changes && <span className="text-xs text-muted">{items.filter(({ status }) => status !== 'unchanged').length} of {items.length} bullets changed</span>}
      </div>
      <div className="space-y-2">
        {items.map((item) => <DiffRow key={(item.status === 'removed' ? 'removed:' : 'current:') + item.path}
          item={item} factMap={factMap} editable={editable && item.status !== 'removed'} pinned={item.status !== 'removed' && state.pinned.includes(item.path)}
          editing={editable && editing === item.path && item.status !== 'removed'} busy={busy}
          onStart={() => { if (!editing) setEditing(item.path) }} canStart={!editing}
          onDone={() => { setEditing(undefined); onDirty(false) }} onDirty={onDirty}
          onPin={(pinned) => pin(item.path, pinned)} onSave={(text, facts) => save(item.path, text, facts)} />)}
      </div>
    </>}
  </div>
}

type SaveResult = IpcResponse<'runs:editBullet'>
type SaveBullet = (text: string, facts: string[]) => Promise<SaveResult>

function DiffRow({ item, factMap, editable, pinned, editing, busy, canStart, onStart, onDone, onDirty, onPin, onSave }: {
  item: BulletDiff; factMap: Map<string, Fact>; editable: boolean; pinned: boolean; editing: boolean; busy: string; canStart: boolean
  onStart: () => void; onDone: () => void; onDirty: (dirty: boolean) => void
  onPin: (pinned: boolean) => Promise<void>; onSave: SaveBullet
}) {
  const meta = statusMeta[item.status]
  const Icon = meta.icon
  const editButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const [pinError, setPinError] = useState('')

  useLayoutEffect(() => {
    if (!editing && restoreFocus.current) {
      restoreFocus.current = false
      editButton.current?.focus()
    }
  }, [editing])

  function endEditing() {
    restoreFocus.current = true
    onDone()
  }

  return <Card className="space-y-2 px-3 py-2.5" data-bullet-path={item.status === 'removed' ? undefined : item.path}>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium', meta.className)}>
        <Icon size={12} aria-hidden /> {meta.label}
      </span>
      <code className="min-w-0 break-all font-mono text-[11px] text-muted">{item.path}</code>
      {editable ? <div className="ml-auto flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="sm" aria-label={'Pin bullet ' + item.path} aria-pressed={pinned}
          disabled={!!busy} className={cn(pinned && 'bg-accent/10 text-accent')}
          onClick={() => {
            setPinError('')
            void onPin(!pinned).catch((cause: unknown) => setPinError(errorMessage(cause)))
          }}>
          {busy === 'pin:' + item.path ? <Spinner /> : <Pin size={13} className={pinned ? 'fill-current' : undefined} aria-hidden />}
          {pinned ? 'Pinned' : 'Pin'}
        </Button>
        {!editing && <Button ref={editButton} variant="ghost" size="sm" aria-label={'Edit bullet ' + item.path}
          disabled={!!busy || !canStart} onClick={onStart}><Pencil size={13} aria-hidden /> Edit</Button>}
      </div> : pinned && <span className="ml-auto inline-flex items-center gap-1 text-xs text-accent"><Pin size={13} aria-hidden /> Pinned</span>}
    </div>
    {pinError && <p role="alert" className="break-words text-xs text-bad">{pinError}</p>}
    {editing ? <BulletEditor text={item.after ?? ''} facts={item.facts} factMap={factMap} onDone={endEditing}
      onDirty={onDirty} onSave={onSave} busy={busy === 'edit:' + item.path} disabled={!!busy} /> : <>
      {item.status === 'edited' && item.before !== undefined && item.after !== undefined ? (
        <WordDiff before={item.before} after={item.after} />
      ) : <p className={cn('break-words text-sm leading-relaxed', item.status === 'added' ? 'text-good/90' :
        item.status === 'removed' ? 'text-bad/80 line-through' : 'text-foreground/90')}>
        {stripMarkup(item.after ?? item.before ?? '')}
      </p>}
      {!!item.facts.length && <div className="flex flex-wrap gap-1.5">
        {item.facts.map((id) => <FactChip key={id} id={id} fact={factMap.get(id)} />)}
      </div>}
    </>}
  </Card>
}

function BulletEditor({ text, facts, factMap, onDirty, onDone, onSave, busy, disabled }: {
  text: string; facts: string[]; factMap: Map<string, Fact>; onDirty: (dirty: boolean) => void
  onDone: () => void; onSave: SaveBullet; busy: boolean; disabled: boolean
}) {
  const id = useId()
  const textInput = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  const [draft, setDraft] = useState(text)
  const [factIds, setFactIds] = useState(facts)
  const [failure, setFailure] = useState<Pick<SaveResult, 'reason' | 'lint'>>()
  const dirty = text !== draft || facts.join('\n') !== factIds.join('\n')
  useLayoutEffect(() => { onDirty(dirty) }, [dirty, onDirty])

  async function submit() {
    if (disabled) return
    setFailure(undefined)
    if (!draft.trim()) {
      setFailure({ reason: 'Enter the bullet text.', lint: [] })
      textInput.current?.focus()
      return
    }
    try {
      const result = await onSave(draft.trim(), factIds)
      if (result.applied) onDone()
      else setFailure({ lint: result.lint, reason: result.reason || 'The edit could not be saved.' })
    } catch (cause) { setFailure({ reason: errorMessage(cause), lint: [] }) }
  }

  return <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void submit() }}>
    <Label htmlFor={id}>Bullet text</Label>
    <Textarea ref={textInput} id={id} name="bullet-text" autoFocus rows={3} value={draft} readOnly={disabled}
      aria-invalid={failure ? true : undefined} aria-describedby={failure ? id + '-validation' : undefined}
      onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault()
          event.currentTarget.form?.requestSubmit()
        }
      }} />
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Fact IDs">
      {factIds.map((factId) => <FactChip key={factId} id={factId} fact={factMap.get(factId)} disabled={disabled}
        onRemove={() => { setFactIds((ids) => ids.filter((entry) => entry !== factId)); picker.current?.focus() }} />)}
      <FactPicker trigger={picker} facts={factMap} selected={factIds} disabled={disabled}
        onAdd={(factId) => setFactIds((ids) => [...ids, factId])} />
    </div>
    {failure && <div id={id + '-validation'} aria-live="polite" role="status" className="space-y-1.5 rounded-md border border-bad/30 bg-bad/5 p-2.5 text-xs text-bad">
      <p className="whitespace-pre-wrap break-words font-medium">{failure.reason}</p>
      {!!failure.lint.length && <ul className="space-y-1.5">
        {failure.lint.map(({ severity, rule, where, detail }, index) => <li key={index} className="break-words">
          <span className={cn('font-semibold', severityMeta[severity].text)}>{severityMeta[severity].label} · {rule}</span>
          <p className="text-foreground/90">{detail} <code className="break-all text-muted">{where}</code></p>
        </li>)}
      </ul>}
    </div>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" size="sm" disabled={disabled}>{busy && <Spinner />} Save bullet</Button>
      <Button variant="ghost" size="sm" disabled={disabled} onClick={onDone}>Cancel edit</Button>
    </div>
  </form>
}

function FactPicker({ trigger, facts, selected, disabled, onAdd }: {
  trigger: RefObject<HTMLButtonElement | null>; facts: Map<string, Fact>; selected: string[]
  disabled: boolean; onAdd: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const needle = query.trim().toLowerCase()
  const matches = [...facts.values()].filter(({ id, section, status, text }) =>
    status === 'active' && !selected.includes(id) && [id, section, text].some((value) => value.toLowerCase().includes(needle)))

  return <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) setQuery('') }}>
    <PopoverTrigger asChild><Button ref={trigger} variant="outline" size="sm" disabled={disabled}><Plus size={13} aria-hidden /> Add fact ID</Button></PopoverTrigger>
    <PopoverContent aria-label="Fact picker" className="w-80 max-w-[calc(100vw-2rem)] space-y-2" align="start"
      onOpenAutoFocus={(event) => { event.preventDefault(); search.current?.focus() }}>
      <Input ref={search} type="search" name="bullet-fact-search" aria-label="Search facts to add" placeholder="Search by ID, section, or text…"
        value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault()
        }} />
      <div className="max-h-60 space-y-1 overflow-auto overscroll-contain p-1">
        {!matches.length && <p role="status" className="p-1 text-xs text-muted">No matching facts.</p>}
        {matches.slice(0, 30).map(({ id, text }) => <button key={id} type="button" onClick={() => { onAdd(id); setOpen(false) }}
          className="block w-full rounded-md p-2 text-left text-xs hover:bg-subtle focus-visible:outline-offset-0">
          <code className="font-semibold text-accent">{id}</code><span className="ml-2 break-words">{text}</span>
        </button>)}
        {matches.length > 30 && <p className="p-1 text-xs text-muted">Narrow your search to see more results.</p>}
      </div>
    </PopoverContent>
  </Popover>
}

function stripMarkup(text: string): string {
  return text.replace(/\*\*/g, '')
}

function WordDiff({ before, after }: { before: string; after: string }) {
  const parts = diffWords(stripMarkup(before), stripMarkup(after))
  return <p className="break-words text-sm leading-relaxed">
    {parts.map((part, index) => {
      if (part.added) return <ins key={index} className="rounded-sm bg-good/15 text-good no-underline">{part.value}</ins>
      if (part.removed) return <del key={index} className="rounded-sm bg-bad/15 text-bad">{part.value}</del>
      return <span key={index} className="text-foreground/90">{part.value}</span>
    })}
  </p>
}

function FactChip({ id, fact, onRemove, disabled }: { id: string; fact?: Fact; onRemove?: () => void; disabled?: boolean }) {
  const classes = 'inline-flex min-h-6 max-w-full items-center gap-1 rounded border border-border bg-subtle px-1.5 font-mono text-[10px] text-muted'
  return <Tooltip>
    <TooltipTrigger asChild>{onRemove ? <button type="button" className={cn(classes, 'hover:text-foreground disabled:opacity-50')}
      aria-label={'Remove fact ' + id} disabled={disabled} onClick={onRemove}>{id} <X size={11} aria-hidden /></button> :
      <span tabIndex={0} className={classes}>{id}</span>}</TooltipTrigger>
    <TooltipContent className="break-words">{fact?.text ?? 'Fact ' + id}</TooltipContent>
  </Tooltip>
}
