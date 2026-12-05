import { useState } from 'react'
import type { RunMatch } from '../../../shared/run'
import { Button, Spinner } from '../../components/ui'

export function GapCard({ match, busy, onAnswer }: { match: RunMatch; busy: boolean; onAnswer: (keywords: string[]) => void }) {
  const [selected, setSelected] = useState<string[]>([])
  return <section aria-label="Missing job keywords" className="mt-3 space-y-2 rounded-md border border-warn/40 bg-panel px-3 py-2">
    <h2 className="text-sm font-semibold">Best achievable without these is {match.best}%</h2>
    <p className="text-sm text-muted">The job asks for these keywords, which are missing from your material. Include them on this run’s resume?</p>
    <fieldset disabled={busy} className="max-h-36 overflow-auto">
      <legend className="sr-only">Keywords to include</legend>
      <div className="flex flex-wrap gap-x-4">
        {match.gaps.map(({ term, importance, frequency }) => <label key={term} className="flex min-h-8 cursor-pointer items-center gap-2 text-xs">
          <input type="checkbox" className="accent-accent focus-visible:outline-accent" checked={selected.includes(term)}
            onChange={(event) => setSelected((previous) => event.target.checked
              ? [...previous, term] : previous.filter((value) => value !== term))} />
          <span>{term} <span className="text-muted">({importance}, {frequency} {frequency === 1 ? 'mention' : 'mentions'})</span></span>
        </label>)}
      </div>
    </fieldset>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={busy || !selected.length} onClick={() => onAnswer(selected)}>{busy && <Spinner />} Include selected</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => onAnswer(match.gaps.map(({ term }) => term))}>Include all</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => onAnswer([])}>Leave them out</Button>
    </div>
  </section>
}
