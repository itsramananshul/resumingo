import { useEffect, useState } from 'react'
import { FileText } from 'lucide-react'
import { EmptyState, Spinner } from '../../components/ui'
import { errorMessage, useInvoke } from '../../lib/api'
import { sourceFinder } from '../../../core/import/resume-source'
import ImportReview from './ImportReview'

function versionRef(reference: string) {
  const match = /^resumes\/([^/]+)\/versions\/([^/]+)$/.exec(reference)
  return match ? { id: match[1], version: match[2] } : undefined
}

export default function ResumeFactSource({ reference, factId, quote }: { reference: string; factId?: string; quote?: string }) {
  const invoke = useInvoke()
  const [source, setSource] = useState<{ id: string; version: string; quote?: string }>()
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    async function resolve() {
      let exact = versionRef(reference)
      if (!exact && factId) {
        const history = await invoke('proposals:history', { limit: 10000 })
        const record = history.find(({ origin, appliedDiff, fact, status, target }) => origin.type === 'import' &&
          (status === 'approved' || status === 'edited_and_approved') &&
          (appliedDiff?.factId === factId || target === 'fact:' + factId) &&
          fact?.source.ref === reference && fact.source.quote === quote)
        if (record) exact = versionRef(record.origin.ref)
      }
      if (exact) return { ...exact, quote }

      const resumes = await invoke('resumes:list')
      const candidates = resumes.flatMap(({ id, versions }) => [...versions].reverse().flatMap((version) =>
        id === reference || version.id === reference || version.name === reference ? [{ id, version }] : []))
      for (const { id, version } of candidates) {
        if (!active) return undefined
        if (!quote) return { id, version: version.id }
        const { text } = await invoke('resumes:get', { id, version: version.id })
        const match = sourceFinder(text, version.format === 'tex')(quote)
        if (match) return { id, version: version.id, quote: match }
      }
      const first = candidates[0]
      if (first) return { id: first.id, version: first.version.id, quote }
      throw new Error('The referenced resume could not be found.')
    }
    void resolve().then((result) => { if (active) setSource(result) })
      .catch((cause: unknown) => { if (active) setError(errorMessage(cause)) })
    return () => { active = false }
  }, [factId, invoke, quote, reference])

  if (error) return <EmptyState icon={FileText} title="Resume source unavailable" description={error}
    action={<a href="#profile" className="text-sm text-accent hover:underline">Back to profile</a>} />
  if (!source) return <p role="status" className="flex items-center gap-2 p-5 text-sm text-muted"><Spinner /> Finding resume source…</p>
  return <ImportReview resumeId={source.id} version={source.version} quote={source.quote} />
}
