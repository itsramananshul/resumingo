import { useState } from 'react'
import { Button, Spinner } from '../../components/ui'
import { errorMessage, useInvoke } from '../../lib/api'

import { useApprovalFeedback } from '../pending/useApproval'

export function SeedFolderImport({ disabled = false }: { disabled?: boolean }) {
  const invoke = useInvoke()
  const feedback = useApprovalFeedback()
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
      const result = await invoke('seed:propose', { directory })
      feedback(result, 'Seed profile imported')
      setStatus(result.sha ? '' : 'No profile changes were needed.')
      setError(result.rejectedAsInvalid.flatMap(({ reasons }) => reasons).join(' '))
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
