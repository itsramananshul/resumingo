import { useId, useState } from 'react'
import { Download } from 'lucide-react'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Label, Progress, Spinner } from '../../components/ui'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import type { SpeechStatus } from '../../../shared/ipc'
import type { WhisperModel } from '../../../core/speech/types'

export function SpeechSetup({ open, onOpenChange, onInstalled }: {
  open: boolean; onOpenChange: (open: boolean) => void; onInstalled?: (status: SpeechStatus) => void
}) {
  const invoke = useInvoke()
  const id = useId()
  const [model, setModel] = useState<WhisperModel>('small.en')
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [progress, setProgress] = useState<{ received: number; total: number }>()
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [setupHint, setSetupHint] = useState('')
  useAppEvent('speech:installProgress', (event) => {
    if (busy && event.model === model) setProgress(event)
  })

  async function install() {
    setBusy(true)
    setError('')
    setProgress(undefined)
    try {
      const status = await invoke('speech:installModel', { model })
      if (!status.models.some((entry) => entry.name === model && entry.installed)) {
        throw new Error(status.reason || 'The speech model was not installed.')
      }
      setDone(true)
      setSetupHint(status.cliFound ? '' : status.reason || 'Open Doctor to configure the speech executable.')
      onInstalled?.(status)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
      setCancelling(false)
    }
  }

  async function cancel() {
    setCancelling(true)
    try { await invoke('speech:cancelInstall', undefined) }
    catch (cause) { setError(errorMessage(cause)); setCancelling(false) }
  }

  const percent = progress?.total ? Math.min(100, Math.round(100 * progress.received / progress.total)) : undefined

  return <Dialog open={open} onOpenChange={(next) => {
    if (busy) return
    if (!next) { setError(''); setDone(false) }
    onOpenChange(next)
  }}>
    <DialogContent onEscapeKeyDown={(event) => { if (busy) event.preventDefault() }}
      onInteractOutside={(event) => { if (busy) event.preventDefault() }}>
      <DialogHeader>
        <DialogTitle>Set up voice input</DialogTitle>
        <DialogDescription>Download an English speech model to transcribe recordings on this computer.</DialogDescription>
      </DialogHeader>
      <form onSubmit={(event) => { event.preventDefault(); if (!busy && !done) void install() }}>
        <div className="space-y-2">
          <Label htmlFor={id}>Speech model</Label>
          <select id={id} name="speech-model" className="block h-9 w-full rounded-md border border-border px-2 text-sm" value={model}
            disabled={busy || done} onChange={(event) => setModel(event.target.value === 'base.en' ? 'base.en' : 'small.en')}>
            <option value="small.en">small.en · Higher accuracy</option>
            <option value="base.en">base.en · Faster and smaller</option>
          </select>
        </div>
        {busy && <div className="mt-4 space-y-1.5">
          <p role="status" className="text-sm text-muted">{cancelling ? 'Cancelling download…' :
            percent === undefined ? 'Downloading model…' : 'Downloading model · ' + percent + '%'}</p>
          <Progress aria-label="Speech model download" value={percent} />
        </div>}
        {done && <p role="status" className="mt-3 text-sm text-good">Model installed.</p>}
        {done && setupHint && <p className="mt-2 text-sm text-muted">{setupHint}</p>}
        {error && <p role="alert" className="mt-3 break-words text-sm text-bad">{error}</p>}
        <DialogFooter>
          {done ? <Button onClick={() => { setDone(false); onOpenChange(false) }}>Done</Button> : <>
            {busy && <Button variant="outline" disabled={cancelling} onClick={() => void cancel()}>Cancel download</Button>}
            <Button type="submit" disabled={busy}>{busy ? <Spinner /> : <Download size={15} aria-hidden />} Download model</Button>
          </>}
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
