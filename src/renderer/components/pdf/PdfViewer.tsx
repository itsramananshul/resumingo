// Crisp, DPR aware PDF preview used by the run workspace and the resume import review.
// Renders every page with pdf.js at window.devicePixelRatio times the CSS scale, so text
// is never rasterized at low resolution. Re renders on zoom, container resize and device
// pixel ratio changes (moving between monitors).
import { useEffect, useRef, useState } from 'react'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { Minus, Plus, Scan } from 'lucide-react'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { cn } from '../../lib/cn'

GlobalWorkerOptions.workerSrc = workerUrl

interface RenderTask {
  cancel: () => void
  promise: Promise<unknown>
}

function pageAreaWidth(host: HTMLElement): number {
  const style = getComputedStyle(host)
  return host.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
}

export function PdfViewer({ data, className, badge }: {
  data: Uint8Array
  className?: string
  /** When provided, overrides the automatic page count badge label and tone. */
  badge?: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  // Absolute CSS scale when zoomed; null means fit to width.
  const [zoom, setZoom] = useState<number | null>(null)

  useEffect(() => {
    let disposed = false
    setError('')
    setPdf(undefined)
    setReady(false)
    const loading = getDocument({
      data: new Uint8Array(data), isEvalSupported: false, useWorkerFetch: false
    })
    loading.promise.then((document) => { if (!disposed) setPdf(document) })
      .catch((cause: unknown) => { if (!disposed) setError(cause instanceof Error ? cause.message : String(cause)) })
    return () => {
      disposed = true
      void loading.destroy().catch(() => {})
    }
  }, [data])

  useEffect(() => {
    const host = containerRef.current
    const pagesHost = pagesRef.current
    if (!pdf || !host || !pagesHost) return
    let pages: Promise<PDFPageProxy[]> | undefined
    let tasks: RenderTask[] = []
    let generation = 0
    let width = -1
    let density = -1
    let dprQuery: MediaQueryList | undefined
    const cancel = () => { generation += 1; tasks.forEach((task) => task.cancel()); tasks = [] }
    const render = () => {
      const nextWidth = pageAreaWidth(host)
      const nextDpr = window.devicePixelRatio || 1
      if (nextWidth <= 0 || (nextWidth === width && nextDpr === density)) return
      width = nextWidth
      density = nextDpr
      cancel()
      const current = generation
      pages ??= Promise.all(Array.from({ length: pdf.numPages }, (_, index) => pdf.getPage(index + 1)))
      void pages.then(async (loaded) => {
        if (current !== generation) return
        const scale = zoom ?? nextWidth / Math.max(...loaded.map((page) => page.getViewport({ scale: 1 }).width))
        const surfaces = loaded.map((page) => {
          const canvas = document.createElement('canvas')
          canvas.className = 'block mx-auto'
          const viewport = page.getViewport({ scale })
          canvas.width = Math.ceil(viewport.width * nextDpr)
          canvas.height = Math.ceil(viewport.height * nextDpr)
          canvas.style.width = viewport.width + 'px'
          canvas.style.height = viewport.height + 'px'
          tasks.push(page.render({ canvas, viewport, transform: [nextDpr, 0, 0, nextDpr, 0, 0] }))
          return canvas
        })
        await Promise.all(tasks.map((task) => task.promise))
        if (current === generation) {
          pagesHost.replaceChildren(...surfaces)
          setError('')
          setReady(true)
        }
      }).catch((cause: unknown) => {
        if (current === generation) setError(cause instanceof Error ? cause.message : String(cause))
      })
    }
    const watchDpr = () => {
      dprQuery?.removeEventListener('change', watchDpr)
      dprQuery = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)')
      dprQuery.addEventListener('change', watchDpr)
      render()
    }
    const observer = new ResizeObserver(render)
    observer.observe(host)
    watchDpr()
    return () => {
      cancel()
      observer.disconnect()
      dprQuery?.removeEventListener('change', watchDpr)
    }
  }, [pdf, zoom])

  const pageCount = pdf?.numPages ?? 0
  const multiPage = pageCount > 1

  const zoomBy = (factor: number): void => {
    const host = containerRef.current
    if (!host || !pdf) return
    void pdf.getPage(1).then((page) => {
      const pageWidth = page.getViewport({ scale: 1 }).width
      const current = zoom ?? pageAreaWidth(host) / pageWidth
      setZoom(Math.min(4, Math.max(0.25, current * factor)))
    })
  }

  const fitWidth = (): void => setZoom(null)

  const controls = (
    <div className="flex items-center gap-1">
      <button type="button" onClick={() => zoomBy(0.8)} aria-label="Zoom out"
        className="grid size-7 place-items-center rounded-md text-muted hover:bg-subtle hover:text-foreground">
        <Minus size={15} aria-hidden="true" />
      </button>
      <button type="button" onClick={() => zoomBy(1.25)} aria-label="Zoom in"
        className="grid size-7 place-items-center rounded-md text-muted hover:bg-subtle hover:text-foreground">
        <Plus size={15} aria-hidden="true" />
      </button>
      <button type="button" onClick={fitWidth} aria-label="Fit width" aria-pressed={zoom === null}
        className={cn('grid size-7 place-items-center rounded-md',
          zoom === null ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-subtle hover:text-foreground')}>
        <Scan size={15} aria-hidden="true" />
      </button>
    </div>
  )

  return (
    <div className={cn('flex min-h-0 min-w-0 flex-col', className)}>
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-2">
        <span className={cn('inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium',
          multiPage ? 'bg-bad/10 text-bad' : 'bg-subtle text-muted')}>
          {badge ?? (pageCount ? pageCount + ' page' + (multiPage ? 's' : '') : '…')}
        </span>
        {controls}
      </div>
      <div ref={containerRef} className="min-h-0 flex-1 overflow-auto px-3 pb-3 [scrollbar-gutter:stable]">
        {error ? <p role="alert" className="py-4 text-sm text-bad">{error}</p> :
          !ready && <p role="status" className="py-4 text-sm text-muted">Loading PDF…</p>}
        <div ref={pagesRef} className="space-y-3" role="img" aria-label={badge ?? 'Resume PDF'} hidden={!ready || Boolean(error)} />
      </div>
    </div>
  )
}
