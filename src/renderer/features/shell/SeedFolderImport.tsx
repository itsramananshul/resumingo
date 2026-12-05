import { useState } from 'react'
import { Button, Spinner } from '../../components/ui'
import { errorMessage, useInvoke } from '../../lib/api'

export function SeedFolderImport({ onReview, disabled = false }: { onReview?: () => void; disabled?: boolean }) {
  const invoke = useInvoke()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  async function importFolder() {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const directory = await invoke('dialog:openFile', { title: 'Select a seed folder', directory: true })
      if (!directory) return
      const { proposals } = await invoke('seed:propose', { directory })
      if (proposals) onReview?.()
      if (!onReview || !proposals) {
        setStatus(proposals ? 'Review the imported proposals in Pending changes.' : 'There are no seed changes to review.')
      }
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }

  return <div className="space-y-2">
    <Button variant="outline" disabled={busy || disabled} onClick={() => void importFolder()}>
      {busy && <Spinner />} Import seed from a folder…
    </Button>
    {status && <p role="status" className="text-sm text-muted">{status}</p>}
    {error && <p role="alert" className="break-words text-sm text-bad">{error}</p>}
  </div>
}
