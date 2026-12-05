import { useIpcQuery, useInvoke, errorMessage } from '../../lib/api'
import { useEffect, useState } from 'react'
import { FileText, ScanEye } from 'lucide-react'
import { PdfViewer } from '../../components/pdf/PdfViewer'
import { Skeleton } from '../../components/ui'
import { cn } from '../../lib/cn'

type Variant = 'normal' | 'ats_safe' | 'ats'

function usePdfBytes(path: string | null | undefined, revision?: string): { data?: Uint8Array; loading: boolean; error: string } {
  const invoke = useInvoke()
  const [state, setState] = useState<{ data?: Uint8Array; loading: boolean; error: string }>({ loading: true, error: '' })
  useEffect(() => {
    if (!path) {
      setState({ loading: false, error: '' })
      return
    }
    let alive = true
    setState({ loading: true, error: '' })
    invoke('pdf:read', { path }).then((data) => {
      if (alive) setState({ data, loading: false, error: '' })
    }).catch((cause: unknown) => {
      if (alive) setState({ loading: false, error: errorMessage(cause) })
    })
    return () => { alive = false }
  }, [invoke, path, revision])
  return state
}

export function PdfPanel({ runId, revision, hasAtsText }: { runId: string; revision?: string; hasAtsText: boolean }) {
  const [variant, setVariant] = useState<Variant>('normal')

  const normalPath = useIpcQuery('runs:pdfPath', { id: runId, variant: 'normal' })
  const safePath = useIpcQuery('runs:pdfPath', { id: runId, variant: 'ats_safe' })
  const { refetch: refreshNormal } = normalPath
  const { refetch: refreshSafe } = safePath
  useEffect(() => {
    if (revision) { refreshNormal(); refreshSafe() }
  }, [revision, refreshNormal, refreshSafe])

  const activePath = variant === 'normal' ? normalPath.data : variant === 'ats_safe' ? safePath.data : undefined
  const bytes = usePdfBytes(variant === 'ats' ? null : activePath, revision)

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-border/70">
      <div className="flex shrink-0 items-center gap-0.5 border-b border-border/70 p-1.5">
        {(['normal', 'ats_safe', 'ats'] as const).map((key) => (
          <button key={key} type="button" onClick={() => setVariant(key)}
            aria-pressed={variant === key}
            className={cn('inline-flex min-h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium',
              variant === key ? 'bg-subtle text-foreground' : 'text-muted hover:bg-subtle/50 hover:text-foreground')}>
            {key === 'ats' ? <ScanEye size={13} aria-hidden="true" /> : <FileText size={13} aria-hidden="true" />}
            {key === 'normal' ? 'Normal' : key === 'ats_safe' ? 'ATS safe' : 'What the ATS sees'}
          </button>
        ))}
      </div>

      {variant === 'ats' ? (
        <div className="min-h-0 flex-1 overflow-auto p-3">
          {hasAtsText ? <AtsText key={revision} runId={runId} /> :
            <p className="text-sm text-muted">Extracted text appears after the resume is compiled.</p>}
        </div>
      ) : bytes.error ? (
        <p role="alert" className="p-3 text-sm text-bad">{bytes.error}</p>
      ) : bytes.data ? (
        <PdfViewer data={bytes.data} />
      ) : bytes.loading ? (
        <div className="flex-1 space-y-3 p-3">{[0, 1].map((index) => <Skeleton key={index} className="h-40" />)}</div>
      ) : (
        <div className="flex flex-1 items-center justify-center p-4 text-sm text-muted">
          <p className="max-w-xs text-center">No PDF yet. It compiles after the debate agrees and the layout fits one page.</p>
        </div>
      )}
    </div>
  )
}

function AtsText({ runId }: { runId: string }) {
  const { data, loading, error } = useIpcQuery('runs:readText', { id: runId, file: 'extracted_text.txt' })
  if (loading) return <Skeleton className="h-full min-h-40" />
  if (error) return <p role="alert" className="text-sm text-bad">{error}</p>
  return <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-muted">{data ?? ''}</pre>
}
