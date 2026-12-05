import { useState } from 'react'
import { FileUp, UserRound } from 'lucide-react'
import { Button, Card, Spinner } from '../../components/ui'
import { errorMessage, useInvoke, useIpcQuery } from '../../lib/api'
import { SeedFolderImport } from './SeedFolderImport'

import { useApprovalFeedback } from '../pending/useApproval'

export function Welcome() {
  const invoke = useInvoke()
  const feedback = useApprovalFeedback()
  const settings = useIpcQuery('settings:get')
  const [dismissing, setDismissing] = useState(false)
  const [noticeError, setNoticeError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function dismissLicense() {
    setDismissing(true)
    setNoticeError('')
    try {
      const result = await invoke('edit:manual', {
        target: 'settings.license_notice_dismissed', after: 'true', summary: 'Dismiss welcome license notice'
      })
      if (!result.applied.length) {
        const current = await invoke('settings:get')
        if (!current.license_notice_dismissed) throw new Error('The license notice dismissal could not be saved.')
      }
      settings.setData((current) => current && { ...current, license_notice_dismissed: true })
    } catch (cause) { setNoticeError(errorMessage(cause)) }
    finally { setDismissing(false) }
  }

  async function importSeed() {
    setBusy(true)
    setError('')
    try {
      const result = await invoke('seed:propose', undefined)
      feedback(result, 'Sample profile imported')
      setError(result.rejectedAsInvalid.flatMap(({ reasons }) => reasons).join(' '))
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }

  return <Card className="mx-5 mt-5 space-y-3 p-5 sm:mx-8 sm:mt-8">
    <span className="inline-flex rounded-lg bg-accent/10 p-2 text-accent"><UserRound size={20} aria-hidden /></span>
    <h2 className="text-xl font-semibold tracking-tight">Set up your <span translate="no">Resumingo</span> profile</h2>
    <p className="max-w-2xl text-sm text-muted">Import the sample profile, choose a folder with your own seed files, or upload a resume you wrote.</p>
    {settings.data && !settings.data.license_notice_dismissed && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-subtle px-3 py-2 text-sm">
      <p className="mr-auto">Resumingo is free for personal use. Commercial use needs a license.</p>
      <Button asChild size="sm" variant="outline"><a href="#settings/license">View license</a></Button>
      <Button size="sm" variant="ghost" disabled={dismissing} onClick={() => void dismissLicense()}>
        {dismissing && <Spinner />} Dismiss license notice
      </Button>
      {noticeError && <p role="alert" className="w-full break-words text-bad">{noticeError}</p>}
    </div>}
    <div className="flex flex-wrap items-start gap-2">
      <Button onClick={() => void importSeed()} disabled={busy}>{busy && <Spinner />} Import seed profile</Button>
      <SeedFolderImport disabled={busy} />
      <Button asChild variant="outline"><a href="#resumes"><FileUp size={16} aria-hidden /> Upload my current resume</a></Button>
    </div>
    {error && <p role="alert" className="break-words text-sm text-bad">{error}</p>}
  </Card>
}
