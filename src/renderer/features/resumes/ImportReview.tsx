import { useAppEvent, useIpcQuery, useInvoke, errorMessage } from '../../lib/api'
import { useEffect, useId, useMemo, useState } from 'react'
import { AlertTriangle, CheckCheck, ChevronLeft, FileText, ScanEye } from 'lucide-react'
import type { BaseCheck, StoredResumeImport } from '../../../core/import'
import { sourceFinder } from '../../../core/import/resume-source'
import type { ResumeBody } from '../../../shared/types'
import { PdfViewer } from '../../components/pdf/PdfViewer'
import { HighlightedSource } from '../../components/SourceQuote'
import { Badge, Button, Card, CardSection, Label, Skeleton, Spinner, Textarea } from '../../components/ui'
import { useApprovalFeedback } from '../pending/useApproval'
import { cn } from '../../lib/cn'

export default function ImportReview({ resumeId, version, quote }: { resumeId: string; version?: string; quote?: string }) {
  const invoke = useInvoke()
  const approvalFeedback = useApprovalFeedback()
  const resume = useIpcQuery('resumes:get', { id: resumeId, version })
  const preview = useIpcQuery('resumes:previewPdf', { id: resumeId, version })
  const baseCheck = useIpcQuery('resumes:lastBaseCheck')

  const [tab, setTab] = useState<'preview' | 'text'>(quote ? 'text' : 'preview')
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [pdfBytes, setPdfBytes] = useState<Uint8Array>()

  const meta = resume.data?.meta
  const imp = resume.data?.import
  const sourceText = resume.data?.text ?? ''
  const sourceFormat = imp?.version.format ?? (version ? meta?.versions.find(({ id }) => id === version)?.format : meta?.versions.at(-1)?.format)
  const focusedQuote = useMemo(() => quote && (sourceFinder(sourceText, sourceFormat === 'tex')(quote) ?? quote),
    [quote, sourceFormat, sourceText])

  useAppEvent('history:changed', () => { resume.refetch(); baseCheck.refetch() })

  useEffect(() => {
    const path = preview.data?.pdfPath
    if (!path) {
      setPdfBytes(undefined)
      return
    }
    let alive = true
    invoke('pdf:read', { path }).then((bytes) => { if (alive) setPdfBytes(bytes) })
      .catch(() => { if (alive) setPdfBytes(undefined) })
    return () => { alive = false }
  }, [invoke, preview.data?.pdfPath])

  const submitAnswer = async (question: string, answer: string): Promise<void> => {
    if (!imp || busy) return
    setBusy(question)
    setNotice('')
    try {
      const result = await invoke('resumes:answer', { id: resumeId, version: imp.version.id, question, answer })
      approvalFeedback(result.approval, 'Updated ' + result.version.name)
      setNotice(result.warnings.join(' '))
      resume.refetch()
    } catch (cause) {
      setNotice(errorMessage(cause))
    } finally {
      setBusy('')
    }
  }

  const dismissQuestions = async (): Promise<void> => {
    if (!imp || busy) return
    setBusy('dismiss')
    setNotice('')
    try {
      await invoke('resumes:dismissQuestions', { id: resumeId, version: imp.version.id })
      resume.refetch()
    } catch (cause) {
      setNotice(errorMessage(cause))
    } finally {
      setBusy('')
    }
  }

  if (resume.loading && !resume.data) {
    return <div className="space-y-4 p-6">{[0, 1].map((index) => <Skeleton key={index} className="h-24" />)}</div>
  }
  if (resume.error || !meta) {
    return (
      <div className="p-6">
        <p role="alert" className="mb-3 text-sm text-bad">{resume.error ?? 'This resume could not be opened.'}</p>
        <a href={'#resumes'} className="text-sm text-accent hover:underline">Back to resumes</a>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-border/80 px-4 py-3">
        <a href={'#resumes'} className="mb-1 inline-flex min-h-6 items-center gap-1 text-xs text-muted hover:text-foreground">
          <ChevronLeft size={13} aria-hidden="true" /> Resumes
        </a>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight">{meta.name}</h1>
          {meta.is_base && <Badge className="bg-accent/10 text-accent">Base</Badge>}
        </div>
        {imp?.warnings.length ? (
          <div className="mt-2 flex items-start gap-2 rounded-md border border-warn/25 bg-warn/5 px-3 py-2">
            <AlertTriangle size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-warn" />
            <ul className="text-xs text-warn">
              {imp.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          </div>
        ) : null}
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(300px,440px)] max-[880px]:grid-cols-1">
        {/* Left: rendered resume */}
        <div className="flex min-h-0 flex-col border-r border-border/70">
          <div className="flex shrink-0 items-center gap-0.5 border-b border-border/70 p-1.5">
            {preview.data?.pdfPath && (
              <button type="button" onClick={() => setTab('preview')} aria-pressed={tab === 'preview'}
                className={cn('inline-flex min-h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium',
                  tab === 'preview' ? 'bg-subtle text-foreground' : 'text-muted hover:text-foreground')}>
                <FileText size={13} aria-hidden="true" /> Preview
              </button>
            )}
            <button type="button" onClick={() => setTab('text')} aria-pressed={tab === 'text'}
              className={cn('inline-flex min-h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium',
                tab === 'text' ? 'bg-subtle text-foreground' : 'text-muted hover:text-foreground')}>
              <ScanEye size={13} aria-hidden="true" /> Text
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {tab === 'preview' ? (
              pdfBytes ? <PdfViewer data={pdfBytes} /> :
                preview.loading ? <p className="p-4 text-sm text-muted">Preparing preview…</p> :
                  <p className="p-4 text-sm text-muted">No compiled preview for this resume. See the Text view.</p>
            ) : (
              <pre className="whitespace-pre-wrap break-words p-4 font-mono text-xs leading-relaxed text-foreground/85">
                <HighlightedSource text={sourceText} quote={focusedQuote}  />
              </pre>
            )}
          </div>
        </div>

        {/* Import details */}
        <div className="flex min-h-0 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
            <h2 className="text-sm font-semibold">Import details</h2>
          </div>

          {notice && (
            <div role="alert" className="shrink-0 border-b border-border/70 px-3 py-2 text-xs text-bad">{notice}</div>
          )}

          <div className="min-h-0 flex-1 overflow-auto p-3">
            {!!imp?.questions.length && <QuestionsCard key={imp.version.id} imported={imp} busy={busy}
              submit={submitAnswer} dismiss={dismissQuestions} />}
            {!imp?.questions.length && !meta.is_base && <p className="text-sm text-muted">Resume imported.</p>}
            {meta.is_base && imp && (
              <BaseSplit imp={imp} baseCheck={baseCheck.data} />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function QuestionsCard({ imported, busy, submit, dismiss }: {
  imported: StoredResumeImport; busy: string; submit: (question: string, answer: string) => Promise<void>
  dismiss: () => Promise<void>
}) {
  const fieldPrefix = useId()
  const [answers, setAnswers] = useState<Record<string, string>>(() =>
    Object.fromEntries((imported.answers ?? []).map(({ question, answer }) => [question, answer])))
  return (
    <Card className="mb-4">
      <CardSection>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Optional import questions</h3>
          <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void dismiss()}>Dismiss questions</Button>
        </div>
        <div className="space-y-2.5">
          {imported.questions.map((question, index) => (
            <form key={question} onSubmit={(event) => {
              event.preventDefault()
              const answer = answers[question]?.trim()
              if (!busy && answer) void submit(question, answer)
            }}>
              <Label htmlFor={fieldPrefix + index}>{question}</Label>
              <Textarea id={fieldPrefix + index} name="import-answer"
                value={answers[question] ?? ''}
                onChange={(event) => setAnswers((previous) => ({ ...previous, [question]: event.target.value }))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) event.currentTarget.form?.requestSubmit()
                }}
                rows={2}
                placeholder="Your answer…"
                readOnly={!!busy} className="mt-1.5" />
              <Button type="submit" variant="outline" size="sm" className="mt-1.5" disabled={!!busy || !answers[question]?.trim()}>
                {busy === question && <Spinner />} Submit answer
              </Button>
            </form>
          ))}
        </div>
      </CardSection>
    </Card>
  )
}

function BaseSplit({ imp, baseCheck }: { imp: StoredResumeImport; baseCheck: BaseCheck | null | undefined }) {
  return (
    <section className="mt-4">
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Template split</h3>
      <Card>
        <CardSection>
          <p className="text-xs font-medium text-muted">Header</p>
          <p className="text-sm font-semibold">{imp.header.name}</p>
          {imp.header.contact_lines.map((line) => <p key={line} className="font-mono text-xs text-muted">{line}</p>)}
        </CardSection>
        <CardSection>
          <p className="text-xs font-medium text-muted">Body (generated region)</p>
          <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-foreground/85">{bodyToText(imp.base_body)}</pre>
        </CardSection>
        <CardSection>
          <p className="text-xs font-medium text-muted">Footer (locked co-op line)</p>
          {imp.footer_lines.map((line) => <p key={line} className="font-mono text-xs text-muted">{line}</p>)}
        </CardSection>
        {baseCheck && (
          <CardSection>
            <div className="flex items-center gap-2">
              <span className={cn('grid size-6 place-items-center rounded-full',
                baseCheck.onePage ? 'bg-good/10 text-good' : 'bg-bad/10 text-bad')}>
                {baseCheck.onePage ? <CheckCheck size={13} aria-hidden="true" /> : <AlertTriangle size={13} aria-hidden="true" />}
              </span>
              <span className="text-sm">{baseCheck.onePage ? 'Compiled to one page' : 'Did not compile to one page'}</span>
              <span className="text-xs text-muted">{baseCheck.pageCount === null ? 'not compiled' : baseCheck.pageCount + ' page' + (baseCheck.pageCount === 1 ? '' : 's')}</span>
            </div>
            {baseCheck.diagnostics.map((message) => <p key={message} className="mt-1 font-mono text-[11px] text-muted">{message}</p>)}
          </CardSection>
        )}
      </Card>
    </section>
  )
}

function bodyToText(body: ResumeBody): string {
  const lines: string[] = []
  if (body.summary) lines.push(body.summary.text)
  lines.push(body.education.school + ' · ' + body.education.degree_line)
  for (const bullet of body.education.bullets) lines.push('  - ' + bullet.text)
  for (const entry of body.experience) {
    lines.push(entry.org + ' · ' + entry.title + ' · ' + entry.dates)
    for (const bullet of entry.bullets) lines.push('  - ' + bullet.text)
  }
  for (const project of body.projects) {
    lines.push(project.name + ' · ' + project.date)
    for (const bullet of project.bullets) lines.push('  - ' + bullet.text)
  }
  return lines.join('\n')
}
