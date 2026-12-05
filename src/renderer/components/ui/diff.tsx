import { diffWordsWithSpace, diffLines, type Change } from 'diff'
import { useMemo } from 'react'
import { cn } from '../../lib/cn'

function DiffPair({ changes, before, after, className, mono }: {
  changes: Change[]; before: string | null; after: string | null; className?: string; mono?: boolean
}) {
  return <div className={cn('grid min-w-0 gap-2', className)}>
    {(['before', 'after'] as const).map((side) => {
      const value = side === 'before' ? before : after
      return <section key={side} className="min-w-0 rounded-md border border-border bg-canvas p-2.5">
        <p className="mb-1 text-xs font-medium capitalize text-muted">{side}</p>
        <div className={cn('whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]', mono && 'font-mono text-xs')}>
          {value === null ? <span className="italic text-muted">No value</span> :
            value === '' ? <span className="italic text-muted">Empty text</span> :
            changes.filter((part) => side === 'before' ? !part.added : !part.removed).map((part, i) =>
              part.added ? <ins key={i} className="rounded-sm bg-good/15 text-good no-underline">{part.value}</ins> :
              part.removed ? <del key={i} className="rounded-sm bg-bad/15 text-bad">{part.value}</del> :
              <span key={i}>{part.value}</span>)}
        </div>
      </section>
    })}
  </div>
}
export function DiffText({ before, after, className }: { before?: string | null; after?: string | null; className?: string }) {
  const changes = useMemo(() => diffWordsWithSpace(before ?? '', after ?? ''), [before, after])
  return <DiffPair changes={changes} before={before ?? null} after={after ?? null} className={className} />
}
function format(value: unknown): string | null {
  return value === undefined ? null : JSON.stringify(value, null, 2)
}
export function JsonDiff({ before, after, className }: { before?: unknown; after?: unknown; className?: string }) {
  const left = format(before)
  const right = format(after)
  const changes = useMemo(() => diffLines(left ?? '', right ?? ''), [left, right])
  return <DiffPair changes={changes} before={left} after={right} className={className} mono />
}
