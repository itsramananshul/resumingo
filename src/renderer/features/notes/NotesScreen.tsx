import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { FileUp, Plus, Sparkles, StickyNote } from 'lucide-react'
import { Button, EmptyState, Input, Label, Spinner, Textarea, useToast } from '../../components/ui'
import { HighlightedSource } from '../../components/SourceQuote'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import { insertText, readTextFile } from '../../lib/textFile'
import type { NoteEntry, NoteExtraction } from '../../../core/notes'
import type { ProposalRecord } from '../../../shared/types'
import { DroppedProposalCard, ProposalCard } from '../pending/ProposalCard'

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const textChanged = (left?: NoteEntry, right?: NoteEntry) =>
  left?.id !== right?.id || left?.text !== right?.text || left?.title !== right?.title

export default function NotesScreen({ noteId, quote }: { noteId?: string; quote?: string }) {
  const invoke = useInvoke()
  const toast = useToast()
  const [entries, setEntries] = useState<NoteEntry[]>([])
  const [active, setActive] = useState<NoteEntry>()
  const [extraction, setExtraction] = useState<NoteExtraction | null>(null)
  const [currentRecords, setCurrentRecords] = useState<Record<string, ProposalRecord>>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<'open' | 'create' | 'extract' | 'answer'>()
  const [saveStatus, setSaveStatus] = useState<'saved' | 'pending' | 'saving' | 'failed'>('saved')
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [highlight, setHighlight] = useState(false)
  const [revision, refresh] = useState(0)
  const latest = useRef<NoteEntry | undefined>(undefined)
  const persisted = useRef<NoteEntry | undefined>(undefined)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const timer = useRef<number | undefined>(undefined)
  const noteFile = useRef<HTMLInputElement>(null)

  const setEntry = useCallback((entry: NoteEntry | undefined, onDisk: boolean) => {
    latest.current = entry
    if (onDisk) persisted.current = entry
    setActive(entry)
  }, [])

  const save = useCallback(() => {
    window.clearTimeout(timer.current)
    const task = queue.current.catch(() => {}).then(async () => {
      const snapshot = latest.current
      if (!snapshot || !textChanged(snapshot, persisted.current)) return
      setSaveStatus('saving')
      try {
        const result = await invoke('notes:save', { id: snapshot.id, title: snapshot.title, text: snapshot.text })
        persisted.current = result
        setEntries((current) => current.map((entry) => entry.id === result.id ? result : entry))
        setSaveStatus(textChanged(latest.current, result) ? 'pending' : 'saved')
      } catch (cause) {
        setSaveStatus('failed')
        setError(errorMessage(cause))
        throw cause
      }
    })
    queue.current = task
    return task
  }, [invoke])

  function edit(patch: Partial<Pick<NoteEntry, 'title' | 'text'>>) {
    if (!latest.current) return
    setEntry({ ...latest.current, ...patch }, false)
    setSaveStatus('pending')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void save().catch(() => {}), 450)
  }

  useEffect(() => {
    let activeRequest = true
    setLoading(true)
    void invoke('notes:list', undefined).then(async (items) => {
      if (!activeRequest) return
      setEntries(items)
      const id = noteId ?? items[0]?.id
      if (id) {
        const result = await invoke('notes:get', { id })
        if (!activeRequest) return
        setEntry(result.entry, true)
        setExtraction(result.extraction)
      }
    }).catch((cause: unknown) => { if (activeRequest) setError(errorMessage(cause)) })
      .finally(() => { if (activeRequest) setLoading(false) })
    return () => { activeRequest = false }
  }, [invoke, noteId, setEntry])

  useEffect(() => () => {
    if (!textChanged(latest.current, persisted.current)) return
    void save().catch((cause: unknown) => toast({ title: 'Note could not be saved', description: errorMessage(cause), variant: 'error' }))
  }, [save, toast])
  useEffect(() => {
    const confirm = (event: BeforeUnloadEvent) => {
      if (textChanged(latest.current, persisted.current)) event.preventDefault()
    }
    window.addEventListener('beforeunload', confirm)
    return () => window.removeEventListener('beforeunload', confirm)
  }, [])

  useAppEvent('notes:progress', ({ id, message }) => { if (latest.current?.id === id) setProgress(message) })
  useAppEvent('proposals:changed', () => refresh((value) => value + 1))
  useEffect(() => {
    if (!extraction?.proposals.length) return
    let current = true
    void invoke('proposals:history', { limit: 10000 }).then((records) => {
      if (current) setCurrentRecords(Object.fromEntries(records.map((item) => [item.id, item])))
    }).catch((cause: unknown) => { if (current) setError(errorMessage(cause)) })
    return () => { current = false }
  }, [extraction, invoke, revision])

  async function openNote(id: string) {
    if (id === latest.current?.id) return
    setBusy('open')
    setError('')
    try {
      await save()
      const result = await invoke('notes:get', { id })
      setEntry(result.entry, true)
      setExtraction(result.extraction)
      setSaveStatus('saved')
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(undefined) }
  }

  async function create(title = 'Untitled', text?: string) {
    setBusy('create')
    setError('')
    try {
      await save()
      const note = await invoke('notes:create', { title, text })
      setEntries((current) => [note, ...current])
      setEntry(note, true)
      setSaveStatus('saved')
      setExtraction(null)
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(undefined) }
  }

  async function addFile(file: File, start?: number, end?: number) {
    if (busy) return
    const id = latest.current?.id
    try {
      const text = await readTextFile(file)
      if (latest.current?.id !== id) return
      if (latest.current) edit({ text: insertText(latest.current.text, text, start, end) })
      else await create(file.name.replace(/\.[^.]+$/, ''), text)
    } catch (cause) { setError(errorMessage(cause)) }
  }

  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const file = event.clipboardData.files[0]
    if (!file) return
    event.preventDefault()
    void addFile(file, event.currentTarget.selectionStart, event.currentTarget.selectionEnd)
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.files.length) return
    event.preventDefault()
    setHighlight(false)
    void addFile(event.dataTransfer.files[0])
  }

  async function extract(question?: string, answer?: string) {
    const id = latest.current?.id
    if (!id) return
    setBusy(question ? 'answer' : 'extract')
    setError('')
    setProgress(question ? 'Saving answer and extracting…' : 'Extracting facts…')
    try {
      await save()
      if (question && answer) {
        try { setExtraction(await invoke('notes:answer', { id, question, answer })) }
        finally {
          const { entry } = await invoke('notes:get', { id })
          setEntry(entry, true)
          setEntries((current) => current.map((item) => item.id === id ? entry : item))
        }
      } else setExtraction(await invoke('notes:extract', { id }))
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(undefined); setProgress('') }
  }

  const groups = new Map<string, ProposalRecord[]>()
  const dropped = extraction?.dropped ?? []
  for (const record of extraction?.proposals ?? []) {
    const topic = record.fact?.section || record.target.split('.')[0] || 'Other'
    groups.set(topic, [...(groups.get(topic) ?? []), currentRecords[record.id] ?? record])
  }

  return <div className="notes-container mx-auto max-w-[84rem] space-y-5 p-5 sm:p-8">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <h1 className="text-3xl font-semibold tracking-tight">Notes</h1>
      <Button disabled={loading || !!busy} onClick={() => void create()}>{busy === 'create' ? <Spinner /> : <Plus size={16} aria-hidden />} New note</Button>
    </header>
    {error && <p role="alert" className="whitespace-pre-wrap break-words rounded-lg bg-bad/10 p-3 text-sm text-bad">{error}</p>}
    <div className="notes-layout grid min-w-0 gap-4">
      <nav aria-label="Journal entries" className="notes-journal space-y-1 overflow-auto rounded-xl border border-border bg-panel p-2">
        {loading && <p role="status" className="flex items-center gap-2 p-2 text-sm text-muted"><Spinner /> Loading notes…</p>}
        {!loading && !entries.length && <p className="p-2 text-sm text-muted">No entries yet</p>}
        {entries.map((entry) => <button key={entry.id} type="button" aria-current={active?.id === entry.id ? 'true' : undefined}
          disabled={!!busy} onClick={() => void openNote(entry.id)}
          className={'block w-full rounded-lg px-3 py-2 text-left hover:bg-subtle ' + (active?.id === entry.id ? 'bg-accent/10' : '')}>
          <span className="block truncate text-sm font-medium">{entry.id === active?.id ? active.title || 'Untitled' : entry.title}</span>
          <time className="text-xs text-muted" dateTime={entry.date}>{dateFormat.format(new Date(entry.date))}</time>
        </button>)}
      </nav>
      <div className={'min-w-0 space-y-4 rounded-xl ' + (highlight ? 'outline outline-2 outline-accent' : '')}
        onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setHighlight(true) } }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHighlight(false) }}
        onDrop={drop}>
        <input ref={noteFile} type="file" accept=".txt,.md,.markdown,.tex,.log,.csv,.json,text/*" hidden
          onChange={(event) => { const file = event.target.files?.[0]; if (file) void addFile(file); event.target.value = '' }} />
        {!active && !loading && <EmptyState icon={StickyNote} title="Start a journal entry"
          description="Write down what you did, then extract facts to review. You can also drop a text file here."
          action={<Button variant="outline" onClick={() => noteFile.current?.click()}><FileUp size={15} aria-hidden /> Open text file</Button>} />}
        {active && <section className="space-y-3 rounded-xl border border-border bg-panel p-4">
          <Input aria-label="Note title" name="note-title" className="h-11 text-lg font-semibold" value={active.title} readOnly={!!busy}
            onChange={(event) => edit({ title: event.target.value })} placeholder="Untitled note…" />
          {quote && active.id === noteId && <section aria-label="Note source" className="rounded-md border border-border bg-canvas p-3">
            <p className="mb-1 text-xs font-medium text-muted">Source in note</p>
            <p className="max-h-48 overflow-auto whitespace-pre-wrap break-words text-sm"><HighlightedSource text={active.text} quote={quote} /></p>
          </section>}
          <Textarea aria-label="Note text" name="note-text" value={active.text} readOnly={!!busy} onPaste={paste}
            onChange={(event) => edit({ text: event.target.value })} onKeyDown={(event) => {
              if (event.key === 'Enter' && event.ctrlKey && !busy && active.text.trim()) { event.preventDefault(); void extract() }
            }} className="min-h-[17rem]" placeholder="Write about work you did, projects you shipped, or results you can verify…" />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-xs text-muted">{({ saved: 'Saved', pending: 'Unsaved changes', saving: 'Saving…', failed: 'Save failed' })[saveStatus]}</p>
            <div className="flex flex-wrap gap-2">
              {saveStatus === 'failed' && <Button size="sm" variant="outline" onClick={() => void save().catch(() => {})}>Retry save</Button>}
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => noteFile.current?.click()}><FileUp size={14} aria-hidden /> Insert text file</Button>
              <Button size="sm" disabled={!!busy || !active.text.trim()} onClick={() => void extract()}>
                {busy === 'extract' ? <Spinner /> : <Sparkles size={15} aria-hidden />} Extract
              </Button>
            </div>
          </div>
          {(busy === 'extract' || busy === 'answer') && <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <p role="status" className="flex items-center gap-2 break-words text-sm text-muted"><Spinner /> {progress}</p>
            <Button variant="outline" size="sm" onClick={() => void invoke('notes:cancel', { id: active.id }).catch((cause: unknown) => setError(errorMessage(cause)))}>Stop</Button>
          </div>}
        </section>}
        {extraction && <section className="space-y-4">
          <h2 className="text-lg font-semibold">Extraction review</h2>
          {extraction.summary && <p className="whitespace-pre-wrap break-words text-sm text-muted">{extraction.summary}</p>}
          {!groups.size && !extraction.questions.length && !dropped.length && <p className="text-sm text-muted">No proposals or questions came from this entry.</p>}
          {[...groups].map(([topic, records]) => <section key={topic} className="space-y-2">
            <h3 className="text-sm font-medium capitalize text-muted">{topic.replaceAll('_', ' ')}</h3>
            {records.map((item) => <ProposalCard key={item.id} proposal={item}
              onChange={(next) => setCurrentRecords((current) => ({ ...current, [next.id]: next }))} />)}
          </section>)}
          {dropped.map(({ proposal, reason }, index) => <DroppedProposalCard key={index} proposal={proposal} reason={reason} />)}
          {[...new Set(extraction.questions)].map((question) => <Question key={extraction.extractedAt + question} question={question} disabled={!!busy}
            onAnswer={(answer) => void extract(question, answer)} />)}
        </section>}
      </div>
    </div>
  </div>
}

function Question({ question, disabled, onAnswer }: { question: string; disabled: boolean; onAnswer: (answer: string) => void }) {
  const [answer, setAnswer] = useState('')
  return <form className="space-y-2 rounded-lg border border-border bg-panel p-3"
    onSubmit={(event) => { event.preventDefault(); if (answer.trim()) onAnswer(answer.trim()) }}>
    <Label className="block">{question}
      <Input className="mt-2 font-normal" name="note-answer" value={answer} disabled={disabled} onChange={(event) => setAnswer(event.target.value)} placeholder="Add your answer…" />
    </Label>
    <Button type="submit" size="sm" variant="outline" disabled={disabled || !answer.trim()}>Answer and extract</Button>
  </form>
}
