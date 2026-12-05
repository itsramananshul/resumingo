import { useEffect, useRef, useState } from 'react'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

export function PdfPreview({ data, pageNumber = 1, zoom = 1 }: {
  data: Uint8Array
  pageNumber?: number
  zoom?: number
}) {
  const container = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let disposed = false
    setError('')
    setPdf(undefined)
    setReady(false)
    const loading = getDocument({
      data: new Uint8Array(data), isEvalSupported: false, useWorkerFetch: false
    })
    void loading.promise.then((document) => {
      if (!disposed) setPdf(document)
    }).catch((cause: unknown) => {
      if (!disposed) setError(cause instanceof Error ? cause.message : String(cause))
    })
    return () => {
      disposed = true
      void loading.destroy()
    }
  }, [data])

  useEffect(() => {
    if (!pdf || !container.current || !canvas.current) return
    const element = container.current
    const surface = canvas.current
    let task: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined
    let version = 0
    const renderPage = async (): Promise<void> => {
      const current = ++version
      task?.cancel()
      setError('')
      try {
        const page = await pdf.getPage(pageNumber)
        if (current !== version || !element.clientWidth) return
        const base = page.getViewport({ scale: 1 })
        const cssScale = element.clientWidth / base.width * zoom
        const density = window.devicePixelRatio || 1
        const viewport = page.getViewport({ scale: cssScale * density })
        surface.width = Math.ceil(viewport.width)
        surface.height = Math.ceil(viewport.height)
        surface.style.width = viewport.width / density + 'px'
        surface.style.height = viewport.height / density + 'px'
        task = page.render({ canvas: surface, viewport })
        await task.promise
        if (current === version) setReady(true)
      } catch (cause) {
        if (current === version) setError(cause instanceof Error ? cause.message : String(cause))
      }
    }
    let frame = 0
    const refresh = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => { void renderPage() })
    }
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      if (width !== lastWidth) {
        lastWidth = width
        refresh()
      }
    })
    let lastWidth = -1
    observer.observe(element)
    window.addEventListener('resize', refresh)
    return () => {
      version += 1
      cancelAnimationFrame(frame)
      task?.cancel()
      observer.disconnect()
      window.removeEventListener('resize', refresh)
    }
  }, [pdf, pageNumber, zoom])

  return (
    <div ref={container} className="w-full overflow-auto">
      {error ? <p role="alert" className="text-sm text-bad">{error}</p> :
        !ready && <p role="status" className="text-sm text-muted">Loading PDF…</p>}
      <canvas ref={canvas} role="img" aria-label={'Resume PDF, page ' + pageNumber} hidden={!ready || Boolean(error)} />
    </div>
  )
}
