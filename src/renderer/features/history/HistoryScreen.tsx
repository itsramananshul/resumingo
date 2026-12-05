import { useEffect, useState } from 'react'
import { FileDiff, History, Undo2 } from 'lucide-react'
import { Button, Card, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, EmptyState, Spinner, useToast } from '../../components/ui'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import { cn } from '../../lib/cn'
import type { GitCommit, GitFileDiff } from '../../../core/workspace/git'

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
interface Commit extends GitCommit { files?: GitFileDiff[] }

export default function HistoryScreen() {
  const invoke = useInvoke()
  const toast = useToast()
  const [commits, setCommits] = useState<Commit[]>([])
  const [selected, setSelected] = useState('')
  const [limit, setLimit] = useState(20)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  const [confirm, setConfirm] = useState<Commit>()
  const [undoing, setUndoing] = useState(false)
  const [undoError, setUndoError] = useState('')
  const [diff, setDiff] = useState<{ sha: string; files: GitFileDiff[] }>()
  const [diffError, setDiffError] = useState('')

  useAppEvent('history:changed', () => refresh((value) => value + 1))
  useAppEvent('workspace:changed', () => {
    setCommits([])
    setSelected('')
    setConfirm(undefined)
    refresh((value) => value + 1)
  })

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    void (async () => {
      try {
        const list = await invoke('history:log', { limit })
        if (!active) return
        setCommits((current) => list.map((commit) => ({ ...commit, files: current.find(({ sha }) => sha === commit.sha)?.files })))
        setSelected((current) => list.some(({ sha }) => sha === current) ? current : list[0]?.sha ?? '')
        setLoading(false)
        for (let offset = 0; active && offset < list.length; offset += 4) {
          const files = await Promise.all(list.slice(offset, offset + 4).map(async ({ sha }) => {
            try { return [sha, await invoke('history:show', { sha })] as const }
            catch { return [sha, undefined] as const }
          }))
          const indexed = new Map(files)
          if (active) setCommits((current) => current.map((commit) =>
            indexed.has(commit.sha) ? { ...commit, files: indexed.get(commit.sha) } : commit))
        }
      } catch (cause) {
        if (active) { setError(errorMessage(cause)); setLoading(false) }
      }
    })()
    return () => { active = false }
  }, [invoke, limit, revision])

  const commit = commits.find(({ sha }) => sha === selected)
  const files = commit?.files ?? (diff?.sha === selected ? diff.files : undefined)
  useEffect(() => {
    if (!selected || files) return
    let active = true
    setDiffError('')
    void invoke('history:show', { sha: selected }).then(
      (result) => { if (active) setDiff({ sha: selected, files: result }) },
      (cause: unknown) => { if (active) setDiffError(errorMessage(cause)) }
    )
    return () => { active = false }
  }, [invoke, selected, files])

  async function undo() {
    if (!confirm) return
    setUndoing(true)
    setUndoError('')
    try {
      const result = await invoke('history:undo', { sha: confirm.sha })
      setConfirm(undefined)
      setSelected(result.sha)
      refresh((value) => value + 1)
      toast({ title: 'Changes undone' })
    } catch (cause) { setUndoError(errorMessage(cause)) }
    finally { setUndoing(false) }
  }

  return <div className="mx-auto max-w-[84rem] space-y-5 p-5 sm:p-8">
    <header>
      <h1 className="text-3xl font-semibold tracking-tight">History</h1>
      <p className="mt-1 text-sm text-muted">Inspect the exact changes recorded in the workspace.</p>
    </header>
    {error && <p role="alert" className="break-words text-sm text-bad">{error}</p>}
    {loading && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Spinner /> Loading history…</p>}
    {!loading && !error && !commits.length && <EmptyState icon={History} title="No commits yet" description="Approved proposals and direct edits appear here once recorded." />}
    {!!commits.length && <div className="grid min-w-0 gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <nav aria-label="Workspace commits" className="max-h-[42rem] space-y-1 overflow-auto rounded-xl border border-border bg-panel p-2">
        {commits.map((entry) => <button type="button" key={entry.sha} aria-current={entry.sha === selected ? 'true' : undefined} onClick={() => setSelected(entry.sha)}
          className={cn('block w-full min-w-0 rounded-lg px-3 py-2 text-left hover:bg-subtle', entry.sha === selected && 'bg-accent/10')}>
          <span className="line-clamp-2 break-words text-sm font-medium">{entry.message}</span>
          <time className="mt-1 block text-xs text-muted" dateTime={entry.date}>{dateFormat.format(new Date(entry.date))}</time>
          {entry.files && entry.files.length > 0 && <span className="mt-1 line-clamp-2 break-all text-xs text-muted">{entry.files.map(({ path }) => path).join(', ')}</span>}
        </button>)}
        {commits.length === limit && <Button size="sm" variant="ghost" onClick={() => setLimit((count) => count + 20)}>Load more</Button>}
      </nav>
      {commit && <section className="min-w-0 space-y-3">
        <Card className="flex flex-wrap items-start justify-between gap-3 p-4">
          <div className="min-w-0 flex-1">
            <h2 className="whitespace-pre-wrap break-words text-lg font-semibold">{commit.message}</h2>
            <p className="mt-1 text-xs text-muted">{commit.author} · <code>{commit.sha.slice(0, 10)}</code></p>
          </div>
          <Button variant="outline" disabled={!commit.parents.length} onClick={() => { setUndoError(''); setConfirm(commit) }}>
            <Undo2 size={15} aria-hidden /> Undo
          </Button>
        </Card>
        {diffError && !files && <p role="alert" className="text-sm text-bad">{diffError}</p>}
        {!files && !diffError && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Spinner /> Loading file changes…</p>}
        {files?.map((file) => <UnifiedDiff key={file.path} file={file} />)}
        {files?.length === 0 && <p className="text-sm text-muted">This commit has no file changes to display.</p>}
      </section>}
    </div>}
    <Dialog open={!!confirm} onOpenChange={(next) => { if (!next && !undoing) setConfirm(undefined) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Undo this commit?</DialogTitle>
          <DialogDescription>History records the revert as a new commit.</DialogDescription>
        </DialogHeader>
        <p className="whitespace-pre-wrap break-words text-sm font-medium">{confirm?.message}</p>
        {undoError && <p role="alert" className="mt-3 break-words text-sm text-bad">{undoError}</p>}
        <DialogFooter>
          <DialogClose asChild><Button variant="outline" disabled={undoing}>Cancel</Button></DialogClose>
          <Button variant="destructive" disabled={undoing} onClick={() => void undo()}>{undoing && <Spinner />} Undo commit</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}

function UnifiedDiff({ file }: { file: GitFileDiff }) {
  return <details open className="min-w-0 rounded-xl border border-border bg-panel">
    <summary className="cursor-pointer rounded-xl px-3 py-2.5 text-sm font-medium [overflow-wrap:anywhere]">
      <FileDiff size={15} className="mr-2 inline text-accent" aria-hidden />{file.path}
    </summary>
    <pre tabIndex={0} aria-label={'Diff for ' + file.path} className="overflow-auto border-t border-border bg-canvas py-2 font-mono text-xs leading-6">
      {file.diff.split('\n').map((line, index) => <span key={index} className={cn('block min-h-6 min-w-max px-3',
        line.startsWith('+') && 'bg-good/10 text-good', line.startsWith('-') && 'bg-bad/10 text-bad',
        line.startsWith('@@') && 'bg-accent/10 text-accent')}>{line}</span>)}
    </pre>
  </details>
}
