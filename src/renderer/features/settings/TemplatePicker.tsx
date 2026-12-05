import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Files, LayoutTemplate } from 'lucide-react'
import type { IpcResponse } from '../../../shared/ipc'
import type { TemplateChoice, TemplateDraft, TemplateOptions, TemplatePreview, TemplateResume } from '../../../shared/template'
import { PdfPreview } from '../../components/PdfPreview'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
  Spinner, useToast } from '../../components/ui'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import { useApprovalFeedback } from '../pending/useApproval'
import { TemplateOptionsForm } from './TemplateOptionsForm'

export function TemplatePicker({ target, trigger, onSaved }: { target?: TemplateResume; trigger: ReactElement; onSaved?: () => void }) {
  const invoke = useInvoke()
  const toast = useToast()
  const feedback = useApprovalFeedback()
  const [open, setOpen] = useState(false)
  const [library, setLibrary] = useState<IpcResponse<'template:list'>>()
  const [choice, setChoice] = useState<TemplateChoice>('current')
  const [draft, setDraft] = useState<TemplateDraft>()
  const [options, setOptions] = useState<TemplateOptions>({})
  const [preview, setPreview] = useState<TemplatePreview>()
  const [busy, setBusy] = useState<'generate' | 'save'>()
  const [compiling, setCompiling] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [confirmDiscard, setConfirmDiscard] = useState<'close' | 'change'>()
  const request = useRef('')
  const dirty = !!draft && JSON.stringify(options) !== JSON.stringify(draft.options)

  useAppEvent('template:progress', ({ requestId, message }) => {
    if (request.current === requestId) setProgress(message)
  })

  useEffect(() => {
    if (!open) return
    let active = true
    void invoke('template:list', undefined).then((result) => {
      if (!active) return
      setLibrary(result)
      setChoice(target ? 'keep' : 'current')
    }).catch((cause) => { if (active) setError(errorMessage(cause)) })
    return () => { active = false }
  }, [invoke, open, target?.id, target?.version])

  useEffect(() => {
    if (!draft) return
    let active = true
    const wait = setTimeout(() => {
      void invoke('template:preview', { id: draft.id, options }).then((result) => {
        if (active) setPreview(result)
      }).catch((cause) => {
        if (active) setError(errorMessage(cause))
      }).finally(() => { if (active) setCompiling(false) })
    }, 350)
    return () => { active = false; clearTimeout(wait) }
  }, [draft, invoke, options])

  const reset = () => {
    setDraft(undefined)
    setPreview(undefined)
    setOptions({})
    setCompiling(false)
    setAdjusting(false)
    setError('')
    setConfirmDiscard(undefined)
  }

  const close = (discard = false) => {
    if (busy) return
    if (dirty && !discard) { setConfirmDiscard('close'); return }
    reset()
    setLibrary(undefined)
    setOpen(false)
  }

  const generate = async () => {
    setBusy('generate')
    setError('')
    setProgress('Reading the resume layout.')
    const requestId = crypto.randomUUID()
    request.current = requestId
    try {
      const next = await invoke('template:generate', { choice, target, requestId })
      setCompiling(true)
      setPreview(undefined)
      if (!draft) setOptions(next.options)
      setDraft(next)
      if (choice === 'current') setAdjusting(true)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(undefined)
      request.current = ''
    }
  }

  const save = async () => {
    if (!draft || !preview || compiling) return
    setBusy('save')
    setError('')
    try {
      const result = await invoke('template:save', { id: draft.id, revision: preview.revision })
      if (result.approval) feedback(result.approval, 'Base resume and template saved')
      else toast({ title: result.sha ? 'Template saved' : 'Template is up to date' })
      reset()
      setLibrary(undefined)
      setOpen(false)
      onSaved?.()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(undefined)
    }
  }

  return <Dialog open={open} onOpenChange={(next) => next ? setOpen(true) : close()}>
    <DialogTrigger asChild>{trigger}</DialogTrigger>
    <DialogContent className={draft ? 'max-w-[1120px]' : 'max-w-[850px]'}>
      <DialogHeader>
        <DialogTitle>{draft ? 'Preview resume template' : 'Choose a resume template'}</DialogTitle>
        <DialogDescription>{draft ? 'Review the compiled resume before saving.' :
          target ? 'Choose the format to use when this resume becomes the Base.' : 'Choose a template or adjust your current one.'}</DialogDescription>
      </DialogHeader>
      {!library && !error && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Spinner /> Loading templates…</p>}
      {library && !draft && <fieldset disabled={!!busy} className="space-y-4">
        <legend className="sr-only">Resume format</legend>
        <div className={target ? 'grid gap-2' : 'grid gap-2 sm:grid-cols-2'}>
          {!target && <Choice title="Customize current template" selected={choice === 'current'} value="current" choose={setChoice}>
            <LayoutTemplate size={18} aria-hidden className="text-muted" />
          </Choice>}
          {(target || library.base) && <Choice title="Keep my resume’s format" selected={choice === 'keep'} value="keep" choose={setChoice}>
            <Files size={18} aria-hidden className="text-muted" />
          </Choice>}
        </div>
        <div>
          <p className="mb-2 text-sm font-medium">Use a Resumingo template</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {library.presets.map((preset) => <Choice key={preset.id} title={preset.name} detail={preset.description}
              selected={choice === preset.id} value={preset.id} choose={setChoice}>
              <img alt="" src={preset.thumbnail} width={170} height={220}
                className="mx-auto h-32 w-auto rounded-sm border border-border object-contain" />
            </Choice>)}
          </div>
        </div>
      </fieldset>}
      {draft && <div className={adjusting ? 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_250px]' : ''}>
        <div className={draft.original ? 'grid min-w-0 gap-3 sm:grid-cols-2' : 'mx-auto w-full max-w-[540px]'}>
          {draft.original && <div className="min-w-0">
            <h3 className="mb-1.5 text-sm font-medium">Original resume</h3>
            {draft.original.pdfPath ? <Page path={draft.original.pdfPath} total={draft.original.pageCount} /> :
              <div className="max-h-[55dvh] overflow-auto rounded bg-white p-5 text-sm text-slate-900">
                {draft.original.paragraphs?.map(({ style, text, bold, italic }, index) => <p key={index}
                  className={'whitespace-pre-line ' + (style.startsWith('h') ? 'mt-2 font-bold ' : '') +
                    (bold ? 'font-bold ' : '') + (italic ? 'italic' : '')}>{style === 'li' ? '• ' : ''}{text}</p>)}
              </div>}
          </div>}
          <div className="min-w-0">
            <h3 className="mb-1.5 text-sm font-medium">Compiled template{compiling ? ' · Updating…' : ''}</h3>
            {preview ? <Page path={preview.pdfPath} total={preview.pageCount} /> :
              <div className="grid min-h-48 place-items-center rounded border border-border bg-subtle text-sm text-muted">
                {compiling ? <span role="status" className="flex items-center gap-2"><Spinner /> Compiling preview…</span> : 'Preview unavailable'}
              </div>}
            {preview && preview.pageCount > 1 && <p className="mt-2 text-xs text-muted">This preview spans {preview.pageCount} pages.</p>}
          </div>
        </div>
        {adjusting && <TemplateOptionsForm defaults={draft.defaults} options={options} disabled={!!busy}
          onChange={(value) => { setError(''); setCompiling(true); setOptions(value) }} />}
      </div>}
      {error && <p role="alert" className="mt-3 whitespace-pre-wrap break-words text-sm text-bad">{error}</p>}
      {busy === 'generate' && <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted"><Spinner /> {progress}</p>}
      {confirmDiscard && <p role="status" className="mt-3 text-sm text-muted">Discard the unsaved template adjustments?</p>}
      <DialogFooter>
        {confirmDiscard ? <>
          <Button variant="ghost" onClick={() => confirmDiscard === 'close' ? close(true) : reset()}>Discard adjustments</Button>
          <Button variant="outline" onClick={() => setConfirmDiscard(undefined)}>Keep editing</Button>
        </> : <>
          <Button variant="ghost" disabled={!!busy} onClick={() => close()}>Cancel</Button>
          {draft ? <>
            <Button variant="outline" disabled={!!busy}
              onClick={() => dirty ? setConfirmDiscard('change') : reset()}>Change template</Button>
            {choice === 'keep' && <Button variant="outline" disabled={!!busy} onClick={() => void generate()}>Retry</Button>}
            <Button variant="outline" disabled={!!busy} aria-expanded={adjusting} onClick={() => setAdjusting(!adjusting)}>
              {adjusting ? 'Hide adjustments' : 'Adjust'}
            </Button>
            <Button disabled={!!busy || compiling || !!error || !preview} onClick={() => void save()}>
              {busy === 'save' && <Spinner />}{draft.original || target ? 'Accept template' : 'Save template'}
            </Button>
          </> : <Button disabled={!!busy || !library} onClick={() => void generate()}>
            {busy === 'generate' && <Spinner />} Preview template
          </Button>}
        </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>
}

function Choice({ title, detail, selected, value, choose, children }: {
  title: string; detail?: string; selected: boolean; value: TemplateChoice
  choose: (choice: TemplateChoice) => void; children: ReactElement
}) {
  return <label className={'flex min-w-0 cursor-pointer gap-2 rounded-lg border p-3 hover:border-accent/60 focus-within:ring-2 focus-within:ring-accent/70 ' +
    (selected ? 'border-accent bg-accent/10' : 'border-border bg-subtle')}>
    <input type="radio" name="resume-template-choice" value={value} checked={selected} onChange={() => choose(value)}
      className="mt-0.5 size-4 shrink-0 accent-accent" />
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      {children}<span className="text-sm font-semibold">{title}</span>
      {detail && <span className="text-xs text-muted">{detail}</span>}
    </span>
  </label>
}

function Page({ path, total }: { path: string; total: number }) {
  const invoke = useInvoke()
  const [loaded, setLoaded] = useState<{ path: string; bytes: Uint8Array }>()
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  useEffect(() => {
    let active = true
    setError('')
    setPage(1)
    void invoke('pdf:read', { path }).then((bytes) => { if (active) setLoaded({ path, bytes }) })
      .catch((cause) => { if (active) setError(errorMessage(cause)) })
    return () => { active = false }
  }, [invoke, path])
  return <>
    <div className="max-h-[55dvh] min-h-40 overflow-auto rounded border border-border bg-canvas [scrollbar-gutter:stable]">
      {error ? <p role="alert" className="p-3 text-sm text-bad">{error}</p> :
        loaded?.path === path ? <PdfPreview data={loaded.bytes} pageNumber={Math.min(page, total)} /> :
        <p role="status" className="p-3 text-sm text-muted">Loading PDF…</p>}
    </div>
    {total > 1 && <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
      <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page} of {total}</span>
      <Button size="sm" variant="outline" disabled={page >= total} onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
  </>
}
