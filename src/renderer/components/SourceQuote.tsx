import { useEffect, useMemo, useRef } from 'react'
import { cn } from '../lib/cn'

function quoteRange(text: string, quote: string): [number, number] | undefined {
  const terms = quote.trim().split(/\s+/).filter(Boolean)
  if (!terms.length) return undefined
  const pattern = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')
  const match = new RegExp(pattern, 'iu').exec(text)
  if (match) return [match.index, match.index + match[0].length]
}

export function HighlightedSource({ text, quote, otherQuotes }: { text: string; quote?: string; otherQuotes?: string[] }) {
  const current = useRef<HTMLElement>(null)
  const jumpedQuote = useRef<string | undefined>(undefined)
  const ranges = useMemo(() => {
    const target = quote && quoteRange(text, quote) || undefined
    const marks = (otherQuotes ?? []).flatMap((value) => {
      const range = quoteRange(text, value)
      return range ? [range] : []
    })
    const boundaries = [...new Set([0, text.length, ...marks.flat(), ...(target ?? [])])].sort((a, b) => a - b)
    return { target, segments: boundaries.slice(0, -1).map((start, index) => ({
      start,
      value: text.slice(start, boundaries[index + 1]),
      focused: !!target && start >= target[0] && start < target[1],
      highlighted: marks.some(([from, to]) => start >= from && start < to)
    })) }
  }, [text, quote, otherQuotes])

  useEffect(() => {
    const mark = current.current
    if (!quote) { jumpedQuote.current = undefined; return }
    if (!mark || jumpedQuote.current === quote) return
    jumpedQuote.current = quote
    mark.focus({ preventScroll: true })
    mark.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [quote, text])

  return <>
    {quote && !ranges.target && <span role="status" className="mb-2 block font-sans text-xs text-warn">The original quote could not be found in this source.</span>}
    {ranges.segments.map(({ start, value, focused, highlighted }) => {
      if (!focused && !highlighted) return value
      const first = focused && start === ranges.target?.[0]
      return <mark key={start} ref={first ? current : undefined} tabIndex={first ? -1 : undefined}
        data-source-quote={first ? '' : undefined}
        className={cn('rounded-sm text-foreground', focused ? 'bg-warn/30' : 'bg-accent/25')}>{value}</mark>
    })}
  </>
}
