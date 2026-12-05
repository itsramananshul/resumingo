import { runStatusMeta } from './status'
import { formatDate, scoreLabel } from '../../lib/format'
import { useAppEvent, useIpcQuery } from '../../lib/api'
import { navigate } from '../../lib/router'
import { useMemo, useState } from 'react'
import { ArrowRight, List, Plus, Search } from 'lucide-react'
import type { RunSummary } from '../../../shared/run'
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui'
import { cn } from '../../lib/cn'

export default function RunsScreen() {
  const { data, loading, error, setData } = useIpcQuery('runs:list')
  const [query, setQuery] = useState('')
  const runs = data ?? []
  useAppEvent('run:updated', ({ id, graduationOverride }) => {
    setData((previous) => {
      const run = previous?.find((item) => item.id === id)
      if (!run || Boolean(run.graduationOverride) === Boolean(graduationOverride)) return previous
      return previous?.map((item) => item.id === id ? { ...item, graduationOverride } : item)
    })
  })

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return runs
    return runs.filter((run) =>
      [run.company, run.title, run.id].some((value) => value.toLowerCase().includes(needle)))
  }, [runs, query])

  return (
    <div className="mx-auto max-w-[980px] px-8 py-8 max-[800px]:px-5">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[29px] font-semibold tracking-tight">Runs</h1>
          <p className="mt-1 text-sm text-muted">Every tailoring run, with the ATS score before and after.</p>
        </div>
        <button type="button" onClick={() => navigate('new-run')}
          className="inline-flex min-h-9 items-center gap-2 rounded-md bg-accent px-3 text-sm font-medium text-canvas hover:bg-accent/90">
          <Plus size={15} aria-hidden="true" /> New Run
        </button>
      </div>

      {error ? (
        <Card><p role="alert" className="px-4 py-6 text-sm text-bad">{error}</p></Card>
      ) : loading ? (
        <Card className="space-y-3 p-4">
          {[0, 1, 2].map((index) => <Skeleton key={index} className="h-12" />)}
        </Card>
      ) : runs.length === 0 ? (
        <Card>
          <EmptyState icon={List} title="No runs yet"
            description="Paste a job description to score your base resume and start a tailoring run. Claude drafts, Codex reviews, and you approve."
            action={
              <button type="button" onClick={() => navigate('new-run')}
                className="inline-flex min-h-9 items-center gap-2 rounded-md bg-accent px-3 text-sm font-medium text-canvas hover:bg-accent/90">
                <Plus size={15} aria-hidden="true" /> Start a run
              </button>
            } />
        </Card>
      ) : (
        <>
          <div className="relative mb-3 max-w-sm">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} type="search" placeholder="Search runs…"
              aria-label="Search runs"
              className="h-9 w-full rounded-md border border-border bg-panel pl-9 pr-3 text-sm text-foreground placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent" />
          </div>
          <Card>
            <div className="runs-table-container overflow-x-auto">
              <table className="runs-table w-full text-sm">
                <thead>
                  <tr className="border-b border-border/70 text-left text-xs text-muted">
                    <th scope="col" className="px-4 py-2.5 font-medium">Company</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Title</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Date</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Before</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">After</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
                    <th scope="col" className="w-10 px-2 py-2.5"><span className="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filtered.map((run) => <RunRow key={run.id} run={run} />)}
                </tbody>
              </table>
              {filtered.length === 0 && (
                <p className="px-4 py-6 text-sm text-muted">No runs match "{query}".</p>
              )}
            </div>
          </Card>
        </>
      )}
    </div>
  )
}

function RunRow({ run }: { run: RunSummary }) {
  const meta = runStatusMeta[run.status]
  return (
    <tr
      tabIndex={0}
      onClick={() => navigate(`run/${encodeURIComponent(run.id)}`)}
      onKeyDown={(event) => { if (event.key === 'Enter') navigate(`run/${encodeURIComponent(run.id)}`) }}
      className="cursor-pointer transition-colors hover:bg-subtle/60 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
    >
      <td className="px-4 py-3 font-medium text-foreground">{run.company}</td>
      <td className="px-4 py-3 text-foreground/90">{run.title}</td>
      <td className="px-4 py-3 tabular-nums text-muted">{formatDate(run.created)}</td>
      <td className="px-4 py-3 tabular-nums text-muted">{scoreLabel(run.scoreBefore)}</td>
      <td className="px-4 py-3">
        <span className={cn('tabular-nums font-medium',
          run.scoreAfter === 'Blocked' ? 'text-bad' :
            run.scoreAfter !== null && run.scoreBefore !== null && typeof run.scoreAfter === 'number' &&
              typeof run.scoreBefore === 'number' && run.scoreAfter > run.scoreBefore ? 'text-good' : 'text-foreground')}>
          {scoreLabel(run.scoreAfter)}
        </span>
      </td>
      <td className="px-4 py-3">
        <Badge variant="outline" className={cn("border-transparent", meta.text)}><span aria-hidden className={cn("size-1.5 rounded-full", meta.dot)} />{meta.label}</Badge>
        {run.graduationOverride && <Badge variant="outline" className="ml-1 border-warn/30 text-warn">Graduation overridden</Badge>}
      </td>
      <td className="px-2 py-3 text-right text-muted">
        <ArrowRight size={15} aria-hidden="true" />
      </td>
    </tr>
  )
}
