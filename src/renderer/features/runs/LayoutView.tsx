import type { RunState } from '../../../shared/run'
import { Button, Card, Spinner } from '../../components/ui'

export function LayoutView({ state, busy, onContinue, onEdit, onAccept }: {
  state: RunState
  busy: string
  onContinue: () => void
  onEdit: () => void
  onAccept: () => void
}) {
  const layout = state.layout
  return <div className="space-y-4 p-4">
    {state.layoutPause && <Card className="space-y-2 border-warn/40 p-3">
      <h2 className="text-sm font-semibold">Page fitting needs your input</h2>
      <p className="text-sm text-muted">The PDF still has {state.layoutPause.pages} pages after three strategy switches.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!!busy} onClick={onContinue}>{busy === 'resume' && <Spinner />} Continue page fitting</Button>
        <Button size="sm" variant="outline" disabled={!!busy} onClick={onEdit}>Edit bullets</Button>
        <Button size="sm" variant="outline" disabled={!!busy} onClick={onAccept}>
          {busy === 'accept-layout' && <Spinner />} Accept this page count
        </Button>
      </div>
    </Card>}
    {layout && <Card className="space-y-2 p-3">
      <h2 className="text-sm font-semibold">{layout.pageCount} {layout.pageCount === 1 ? 'page' : 'pages'}</h2>
      {!!(layout.orphans.length || layout.freeLinesAtBottom.some(({ lines }) => lines > 0)) &&
        <div className="space-y-1 text-sm text-warn">
          <h3 className="font-medium">Layout warnings</h3>
          <ul className="list-disc space-y-1 pl-5">
            {layout.orphans.map(({ path, page, line }, index) => <li key={path + page + index} className="break-words">
              Orphan line on page {page} ({path}) ?{line}?
            </li>)}
            {layout.freeLinesAtBottom.filter(({ lines }) => lines > 0).map(({ page, lines }) => <li key={page}>
              {lines} free {lines === 1 ? 'line' : 'lines'} at the bottom of page {page}
            </li>)}
          </ul>
        </div>}
    </Card>}
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">Page fit history</h2>
      {state.pageFit.length === 0 && <p className="text-sm text-muted">No page fit passes yet.</p>}
      {state.pageFit.map((round) => <Card key={round.round} className="space-y-2 p-3">
        <h3 className="text-sm font-semibold">{round.kind === 'readability' ? 'Readability review' : 'Round '+ round.round}{round.pagesAfter !== undefined ? ' ? ' + round.pagesAfter + ' candidate page(s)' : ''}</h3>
        {round.match && <p className="text-xs text-muted">Candidate ATS match {round.match.rate}%</p>}
        {round.strategy && <p className="text-xs text-muted">{round.strategy}</p>}
        {round.problems.map((problem) => <p key={problem} className="text-xs text-muted">{problem}</p>)}
        {(round.attempts ?? [{ label: 'Page fit', note: round.verifier?.summary, verdict: round.verifier?.verdict,
          changes: round.changes, knob_changes: round.knob_changes }]).map((attempt, index) =>
          <div key={index} className="space-y-1 border-t border-border pt-2 text-sm">
            <h4 className="font-medium">{attempt.label} {attempt.verdict === 'approve' ? 'approved' : 'rewrote'}</h4>
            {attempt.note && <p className="break-words text-muted">{attempt.note}</p>}
            {attempt.changes.map(({ location, before, after, removed_facts }, change) => <div key={change} className="break-words text-xs">
              <p className="font-medium">{location}</p>
              <p>Before ? {before || '(empty)'}</p>
              <p>After ? {after || '(removed or combined)'}</p>
              {removed_facts.length > 0 && <p>Removed fact references ? {removed_facts.join(', ')}</p>}
            </div>)}
            {attempt.knob_changes.map(({ knob, from, to }, change) => <p key={change} className="text-xs">
              {knob} ? {from} to {to}
            </p>)}
          </div>)}
      </Card>)}
    </section>
  </div>
}
