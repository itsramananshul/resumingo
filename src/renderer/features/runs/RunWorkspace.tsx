import { stepStatusMeta, runStatusMeta } from './status'
import { formatDate, formatDuration, scoreLabel } from '../../lib/format'
import { useIpcQuery, useAppEvent, useInvoke, errorMessage } from '../../lib/api'
import { useEffect, useState } from 'react'
import {
  AlertTriangle, ChevronLeft, Download, FileText, FolderOpen, Pause,
  Play, RotateCw, Sparkles, Square, TerminalSquare
} from 'lucide-react'
import type { RequirementKind, RunState, RunStepId, StepStatus } from '../../../shared/run'
import { AtsReportView } from './AtsReportView'
import { DebateView } from './DebateView'
import { DiffView } from './DiffView'
import { GraduationOverrideControl } from './GraduationOverrideControl'
import { GapCard } from './GapCard'
import { RequirementCard } from './RequirementCard'
import { LayoutView } from './LayoutView'
import { LatexView } from './LatexView'
import { PdfPanel } from './PdfPanel'
import { Badge, Button, Skeleton, Spinner } from '../../components/ui'
import { cn } from '../../lib/cn'
import { useUnsavedChanges } from '../../lib/router'

type Tab = 'debate' | 'diff' | 'latex' | 'ats' | 'pdf' | 'layout'

const STEP_ORDER: { id: RunStepId; label: string }[] = [
  { id: 'extract', label: 'Extract' },
  { id: 'baseline_ats', label: 'Baseline ATS' },
  { id: 'draft', label: 'Draft' },
  { id: 'review_rounds', label: 'Review rounds' },
  { id: 'agreement', label: 'Agreement' },
  { id: 'compile', label: 'Compile' },
  { id: 'layout', label: 'Layout' },
  { id: 'final_ats', label: 'Final ATS' },
  { id: 'export', label: 'Export' }
]

interface LogLine { stream: string; text: string }

export default function RunWorkspace({ runId }: { runId: string }) {
  const invoke = useInvoke()
  const { data, loading, error, setData } = useIpcQuery('runs:get', { id: runId })
  const workspace = useIpcQuery('workspace:get')
  const [tab, setTab] = useState<Tab>('debate')
  const [logOpen, setLogOpen] = useState(false)
  const [logs, setLogs] = useState<LogLine[]>([])
  const [busy, setBusy] = useState<string>('')
  const [actionError, setActionError] = useState('')
  const [dirty, setDirty] = useState(false)
  const [editingRequirements, setEditingRequirements] = useState<RequirementKind[]>([])
  const [edited, setEdited] = useState(false)
  useUnsavedChanges(dirty || editingRequirements.length > 0)

  useAppEvent('run:updated', (payload) => { if (payload.id === runId) setData(payload) })
  useAppEvent('run:progress', (payload) => {
    if (payload.runId === runId) setLogs((previous) => [...previous, { stream: 'status', text: payload.message }].slice(-500))
  })
  useAppEvent('run:log', (payload) => {
    if (payload.runId === runId) setLogs((previous) => [...previous, { stream: payload.stream, text: payload.text }].slice(-500))
  })

  const state = data

  const action = async (name: string, fn: () => Promise<unknown>): Promise<void> => {
    if (busy) return
    setBusy(name)
    setActionError('')
    try { await fn() } catch (cause) { setActionError(errorMessage(cause)) } finally { setBusy('') }
  }

  const tailors = state?.status === 'analyzed'
  const needsRequirement = state?.requirements?.some(({ kind, answer }) => kind !== 'work_authorization' && !answer)
  const isRunning = state?.status === 'analyzing' || state?.status === 'tailoring'
  const exportStatus = state?.steps.export.status
  const needsRebuild = exportStatus !== 'done' && (edited || (state?.status === 'completed' && !!state.body))
  useEffect(() => { if (state?.waitingForGaps) setTab('pdf') }, [state?.waitingForGaps])
  useEffect(() => { if (state?.strategy?.conflicts.some(({ answer }) => !answer)) setTab('debate') }, [state?.strategy])
  useEffect(() => { if (state?.layoutPause) setTab('layout') }, [state?.layoutPause?.pages])
  useEffect(() => { if (exportStatus === 'done') setEdited(false) }, [exportStatus])
  const runFolderPath = workspace.data && state ? workspace.data.path.replace(/[\\/]+$/, '') + '/runs/' + state.id : undefined

  const openFolder = async (): Promise<void> => {
    if (!runFolderPath) return
    await invoke('shell:openPath', { path: runFolderPath })
  }

  const exportTo = async (): Promise<void> => {
    if (!state) return
    const dest = await invoke('dialog:openFile', { title: 'Choose export folder', directory: true })
    if (!dest) return
    await invoke('runs:exportTo', { id: runId, dest })
  }

  if (loading) {
    return <div className="space-y-4 p-6">{[0, 1, 2].map((index) => <Skeleton key={index} className="h-16" />)}</div>
  }
  if (error || !state) {
    return (
      <div className="p-6">
        <p role="alert" className="mb-3 text-sm text-bad">{error ?? 'This run could not be opened.'}</p>
        <a href={'#runs'} className="text-sm text-accent hover:underline">Back to runs</a>
      </div>
    )
  }

  const statusMeta = runStatusMeta[state.status]
  const override = state.graduationOverride
  const eligibility = state.baselineAts?.eligibility.find((flag) => flag.meets === 'no' && !flag.overridden)
  const fitWarning = state.baselineAts?.fit_warning
  const eligibilityMessage = fitWarning ||
    (eligibility && `${eligibility.requirement}. ${eligibility.note}`)

  function changeTab(next: Tab) {
    if (next === tab || busy.startsWith('edit:') || (dirty && !window.confirm('Discard your unsaved bullet edit?'))) return
    setDirty(false)
    setTab(next)
  }

  function resumeRun() {
    if (dirty && !window.confirm('Discard your unsaved bullet edit and resume?')) return
    void action('resume', () => invoke('runs:resume', { id: runId }))
  }

  return (
    <div className="run-workspace flex h-full min-h-0 flex-col" data-tab={tab}>
      {/* Header */}
      <header className="max-h-[65vh] shrink-0 overflow-y-auto border-b border-border/80 px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <a href={'#runs'} className="mb-1 inline-flex min-h-6 items-center gap-1 text-xs text-muted hover:text-foreground">
              <ChevronLeft size={13} aria-hidden="true" /> Runs
            </a>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="min-w-0 break-words text-xl font-semibold tracking-tight">{state.company || 'New run'}</h1>
              {state.title && <span className="min-w-0 break-words text-lg text-muted">{state.title}</span>}
              <Badge variant="outline" className={cn("border-transparent", statusMeta.text)}><span aria-hidden className={cn("size-1.5 rounded-full", statusMeta.dot)} />{statusMeta.label}</Badge>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span>{formatDate(state.created)}</span>
              {state.job && (
                <>
                  <span>{state.job.location}</span>
                  <span>{state.job.work_model}</span>
                  <span>{state.job.role_level}</span>
                </>
              )}
              <span className="tabular-nums">Before {scoreLabel(state.scoreBefore)}</span>
              {state.match && <span className="tabular-nums">ATS match {state.match.rate}% · Best achievable {state.match.best}% · Target {state.match.target}%</span>}
              <span className="tabular-nums">After {scoreLabel(state.scoreAfter)}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!(tailors && state.requirements?.some(({ kind }) => kind === 'graduation')) && <GraduationOverrideControl key={runId} state={state} disabled={!!busy || isRunning}
              onSave={(updated) => {
                setData(updated)
                if (updated.body && state.steps.agreement.status === 'done' && updated.steps.export.status === 'pending' &&
                    (updated.body.education.date !== state.body?.education.date || updated.steps.export.status !== state.steps.export.status)) {
                  setEdited(true)
                }
              }} />}
            {tailors && (
              <Button disabled={!!busy || needsRequirement || editingRequirements.length > 0} onClick={() => void action('tailor', () => invoke('runs:tailor', { id: runId }))}>
                {busy === 'tailor' ? <Spinner /> : <Sparkles size={15} aria-hidden />} Tailor
              </Button>
            )}
            {isRunning && (
              <Button variant="outline" disabled={!!busy} onClick={() => void action('pause', () => invoke('runs:pause', { id: runId }))}>
                {busy === 'pause' ? <Spinner /> : <Pause size={15} aria-hidden />} Pause
              </Button>
            )}
            {state.status === 'tailoring' && state.steps.review_rounds.status === 'running' && (
              <Button variant="outline" disabled={!!busy} onClick={() => void action('finish', () => invoke('runs:finish', { id: runId }))}>
                {busy === 'finish' && <Spinner />} Finish now
              </Button>
            )}
            {state.status === 'paused' && (
              <Button disabled={!!busy} onClick={resumeRun}>{busy === 'resume' ? <Spinner /> : <Play size={15} aria-hidden />} Resume</Button>
            )}
            {(isRunning || state.status === 'paused') && (
              <Button variant="outline" className="text-bad" disabled={!!busy} onClick={() => {
                if (window.confirm('Cancel this run?')) void action('cancel', () => invoke('runs:cancel', { id: runId }))
              }}>{busy === 'cancel' ? <Spinner /> : <Square size={14} aria-hidden />} Cancel</Button>
            )}
            {state.status === 'completed' && (
              <>
                <button type="button" disabled={!!busy || needsRebuild} onClick={() => void action('export', exportTo)}
                  className="inline-flex min-h-9 items-center gap-2 rounded-md border border-border bg-panel px-3 text-sm hover:bg-subtle disabled:opacity-50">
                  <Download size={15} aria-hidden="true" /> Export to folder
                </button>
                <button type="button" onClick={() => void action('open-folder', openFolder)}
                  className="inline-flex min-h-9 items-center gap-2 rounded-md border border-border bg-panel px-3 text-sm hover:bg-subtle">
                  <FolderOpen size={15} aria-hidden="true" /> Open exports
                </button>
              </>
            )}
            {state.status === 'failed' && state.error && (
              <Badge className="bg-bad/10 text-bad" title={state.error}>
                <AlertTriangle size={12} aria-hidden="true" /> Failed
              </Badge>
            )}
          </div>
        </div>

        {actionError && <p role="alert" className="mt-2 break-words text-sm text-bad">{actionError}</p>}
        {state.status === 'failed' && state.error && (
          <p role="alert" className="mt-2 break-words text-sm text-bad">{state.error}</p>
        )}
        {state.status === 'paused' && <p className="mt-2 flex flex-wrap items-center gap-x-2 text-sm text-warn" role="status">
          Paused: edit or pin bullets, then Resume.
          {state.body && tab !== 'diff' && <Button size="sm" variant="ghost" className="text-accent" onClick={() => changeTab('diff')}>Open Diff</Button>}
        </p>}
        {(needsRebuild || (edited && isRunning)) && <div className="mt-2 flex flex-wrap items-center gap-2">
          <p role="status" className="text-sm text-warn">{isRunning ? 'Rebuilding the PDF…' : 'The PDF needs a rebuild.'}</p>
          <Button size="sm" variant="outline" disabled={!!busy || isRunning} onClick={() => {
            if (dirty && !window.confirm('Discard your unsaved bullet edit and rebuild the PDF?')) return
            void action('rebuild', () => invoke('runs:rerunStep', { id: runId, step: 'export' }))
          }}>{busy === 'rebuild' ? <Spinner /> : <RotateCw size={14} aria-hidden />} Rebuild PDF</Button>
        </div>}

        {tailors && !!state.requirements?.length && <RequirementCard requirements={state.requirements} busy={!!busy}
          onEditing={(kind, editing) => setEditingRequirements((current) => editing
            ? [...new Set([...current, kind])] : current.filter((item) => item !== kind))}
          onSave={async (kind, choice, value) => {
            let saved = false
            await action('requirement', async () => {
              const updated = await invoke('runs:setRequirement', { id: runId, kind, choice, value })
              setData(updated)
              saved = true
            })
            return saved
          }} />}
        {state.match && state.match.best < state.match.target && state.match.gaps.length > 0 && state.gapChoices === undefined && (
          <GapCard match={state.match} busy={!!busy} onAnswer={(keywords) => {
            void action('gap-choice', async () => {
              setData(await invoke('runs:answerGaps', { id: runId, keywords }))
            })
          }} />
        )}
        {!!state.gapChoices?.length && <p role="status" className="mt-2 break-words text-sm text-warn">
          <strong>Added at your request.</strong> {state.gapChoices.join(', ')}
        </p>}
        {state.match?.note && <p className="mt-2 text-xs text-muted">{state.match.note}</p>}
        {/* Eligibility banner, shown as soon as the baseline ATS is ready */}
        {override && (
          <div role="status" className="mt-3 flex items-start gap-2 rounded-md border border-warn/50 bg-warn/10 px-3 py-2">
            <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-warn" />
            <p className="min-w-0 break-words text-sm text-warn"><strong>Graduation date overridden for this run: {override.value}</strong> (profile: {override.profile || 'unknown'})</p>
          </div>
        )}
        {eligibilityMessage && tab !== 'ats' && (
          <div className="mt-3 flex items-start gap-2 rounded-md border border-warn/25 bg-warn/5 px-3 py-2">
            <AlertTriangle size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-warn" />
            <p className="min-w-0 break-words text-sm text-warn"><strong>Eligibility.</strong> {eligibilityMessage}</p>
          </div>
        )}
      </header>

      {/* Body */}
      <div className="run-layout grid min-h-0 flex-1">
        {/* Stepper + log */}
        <aside className="run-pipeline flex min-h-0 min-w-0 flex-col border-r border-border/70">
          <nav aria-label="Pipeline" className="min-h-0 flex-1 overflow-auto p-2">
            <ul className="space-y-0.5">
              {STEP_ORDER.map((step) => <StepRow key={step.id} label={step.label}
                stepState={state.steps[step.id]}
                disabled={!!busy}
                onRerun={['compile', 'layout', 'final_ats', 'export'].includes(step.id) ?
                  () => {
                    if (dirty && !window.confirm('Discard your unsaved bullet edit and rerun this step?')) return
                    void action('rerun:' + step.id, () => invoke('runs:rerunStep', { id: runId, step: step.id as 'compile' | 'layout' | 'final_ats' | 'export' }))
                  } : undefined} />)}
            </ul>
          </nav>
          <div className="shrink-0 border-t border-border/70">
            <button type="button" onClick={() => setLogOpen((open) => !open)} aria-expanded={logOpen}
              className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-muted hover:text-foreground">
              <TerminalSquare size={14} aria-hidden="true" /> Live log
              <span className="ml-auto text-[11px] tabular-nums">{logs.length}</span>
            </button>
            {logOpen && (
              <div className="h-44 overflow-auto border-t border-border/70 bg-canvas px-2 py-1.5 font-mono text-[11px] leading-relaxed">
                {logs.length === 0 ? <p className="text-muted">No activity yet.</p> :
                  logs.map((line, index) => (
                    <p key={index} className={cn('whitespace-pre-wrap break-words',
                      line.stream === 'stderr' ? 'text-bad/80' : line.stream === 'status' ? 'text-accent' : 'text-muted')}>
                      {line.text}
                    </p>
                  ))}
              </div>
            )}
          </div>
        </aside>

        {/* Center tabs */}
          <div role="group" aria-label="Run views" className="run-views flex min-w-0 flex-wrap items-center gap-1 border-b border-border/70 px-2 py-1">
            {([['debate', 'Debate'], ['diff', 'Diff'], ['latex', 'LaTeX'], ['layout', 'Layout'], ['ats', 'ATS Report'], ['pdf', 'PDF preview']] as [Tab, string][]).map(([id, label]) => (
              <button key={id} type="button" onClick={() => changeTab(id)} aria-pressed={tab === id} disabled={busy.startsWith('edit:')}
                className={cn('flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[13px] font-medium transition-colors',
                  id === 'pdf' && 'run-preview-tab',
                  tab === id ? 'bg-accent/10 text-accent' : 'text-muted hover:bg-subtle hover:text-foreground')}>
                {id === 'pdf' && <FileText size={14} aria-hidden />}
                {label}
              </button>
            ))}
          </div>
          <div className="run-view min-h-0 min-w-0 overflow-auto">
            {tab === 'debate' && <DebateView state={state} onEditBullets={() => changeTab('diff')} />}
            {tab === 'diff' && <DiffView state={state} busy={busy} onBusy={setBusy} onDirty={setDirty}
              onUpdate={setData} onEdited={() => setEdited(true)} />}
            {tab === 'layout' && <LayoutView state={state} busy={busy} onEdit={() => changeTab('diff')}
              onContinue={resumeRun} onAccept={() => void action('accept-layout', () => invoke('runs:acceptLayout', { id: runId }))} />}
            {tab === 'latex' && <LatexView runId={runId} />}
            {tab === 'ats' && (
              state.baselineAts || state.finalAts ? (
                <AtsReportView
                  report={state.finalAts ?? state.baselineAts!}
                  before={state.finalAts ? state.baselineAts : null}
                  jobTitle={state.job?.job_title ?? state.title} />
              ) : (
                <div className="flex min-h-full items-center justify-center">
                  <p className="text-sm text-muted">The ATS report appears after the job is extracted and the base resume is scored.</p>
                </div>
              )
            )}
          </div>

        {/* Right PDF */}
        <div className="run-pdf min-h-0 min-w-0">
          <PdfPanel runId={runId} revision={[state.steps.compile.endedAt, state.steps.export.endedAt, state.files.includes('resume.pdf')].join('/')}
            hasAtsText={state.files.includes('extracted_text.txt')} />
        </div>
      </div>
    </div>
  )
}

function StepRow({ label, stepState, onRerun, disabled }: {
  label: string; stepState: { status: StepStatus; message?: string; startedAt?: string; endedAt?: string }; onRerun?: () => void; disabled: boolean
}) {
  const meta = stepStatusMeta[stepState.status]
  const Icon = meta.icon
  const running = stepState.status === 'running'
  return (
    <li className="group">
      <div className="flex items-start gap-2 rounded-md px-1.5 py-1.5">
        <span className={cn('grid size-5 shrink-0 place-items-center rounded-full', meta.surface)}>
          <Icon size={12} aria-hidden="true" className={cn(meta.text, running && 'motion-safe:animate-spin')} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block text-xs font-medium leading-5', stepState.status === 'done' ? 'text-foreground' : 'text-foreground/85')}>
            {label}
            <span className="sr-only"> {meta.label}</span>
          </span>
          <span className="flex min-w-0 gap-1.5 text-[11px] leading-4 text-muted">
            {stepState.message && <span title={stepState.message} className="min-w-0 flex-1 truncate">{stepState.message}</span>}
            <span className="shrink-0 tabular-nums">{formatDuration(stepState.startedAt, stepState.endedAt)}</span>
          </span>
        </span>
        {onRerun && (stepState.status === 'done' || stepState.status === 'failed') && (
          <button type="button" onClick={onRerun} aria-label={'Rerun ' + label} disabled={disabled}
            className="grid size-6 shrink-0 place-items-center self-start rounded text-muted hover:bg-subtle hover:text-foreground disabled:opacity-50">
            <RotateCw size={12} aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
  )
}
