import * as Dialog from '@radix-ui/react-dialog'
import { useRef, useState, type ReactNode } from 'react'
import courierMascot from '../../../../docs/branding/round4/logos/png/01-resumingo-courier.png'
import { Button, Card, Spinner } from '../../components/ui'
import { errorMessage, useInvoke, useIpcQuery } from '../../lib/api'
import { LegalDocumentTabs } from './LegalDocumentTabs'

export function LegalGate({ children }: { children: ReactNode }) {
  const { data, error, loading, refetch, setData } = useIpcQuery('app:legal')
  const invoke = useInvoke()
  const title = useRef<HTMLHeadingElement>(null)
  const [checked, setChecked] = useState(false)
  const [declined, setDeclined] = useState(false)
  const [working, setWorking] = useState<'agree' | 'quit'>()
  const [actionError, setActionError] = useState('')

  async function agree() {
    if (!data || !checked || working) return
    setWorking('agree')
    setActionError('')
    try {
      await invoke('app:acceptLegal', { version: data.version, agreed: true })
      setData({ ...data, accepted: true })
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      setWorking(undefined)
    }
  }

  async function quit() {
    setWorking('quit')
    setActionError('')
    try {
      await invoke('app:quitLegal')
      setDeclined(true)
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      setWorking(undefined)
    }
  }

  if (data?.accepted) return <>{children}</>
  if (loading) return <p role="status" className="flex min-h-dvh items-center justify-center gap-2 text-sm text-muted">
    <Spinner /> Loading Resumingo…
  </p>

  return <Dialog.Root open>
    <Dialog.Portal>
      <Dialog.Content className="fixed inset-0 overflow-y-auto overscroll-contain bg-canvas"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => { event.preventDefault(); title.current?.focus({ preventScroll: true }) }}>
        <div className="grid min-h-full place-items-center p-4 sm:p-7">
          <Card className="w-full max-w-3xl space-y-4 p-4 sm:space-y-5 sm:p-6">
            <header className="flex items-center gap-4">
              <img src={courierMascot} alt="" width={76} height={76} className="size-[76px] shrink-0" />
              <Dialog.Title asChild><h1 ref={title} tabIndex={-1} className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Before you start
              </h1></Dialog.Title>
            </header>
            {declined ? <Dialog.Description role="status" className="text-sm text-muted">
              Resumingo cannot be used without accepting the Privacy Policy and Terms. You can close this tab.
            </Dialog.Description> : <>
              <Dialog.Description className="sr-only">Review the Privacy Policy and Terms of Use to continue.</Dialog.Description>
              {data ? <>
                <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-muted marker:text-accent">
                  <li>Your workspace is stored locally. Resumingo has no account or telemetry.</li>
                  <li>Live AI features send relevant facts, rules, job details, resume text, or chat to Anthropic, OpenAI, or the provider configured in OpenCode.</li>
                  <li>Voice is transcribed on this device. Your audio stays here.</li>
                  <li>Personal use is free. Commercial use requires a license.</li>
                </ul>
                <LegalDocumentTabs documents={data} />
                <div className="flex flex-wrap items-center justify-between gap-x-4">
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                    <input type="checkbox" name="agree-to-legal" required checked={checked} disabled={Boolean(working)}
                      onChange={(event) => setChecked(event.target.checked)} className="size-4 shrink-0 accent-accent" />
                    I have read and agree to the Privacy Policy and Terms
                  </label>
                  <div className="ml-auto flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="ghost" className="min-h-11 sm:min-h-9" disabled={Boolean(working)} onClick={() => void quit()}>
                      {working === 'quit' && <Spinner />} Quit
                    </Button>
                    <Button type="button" className="min-h-11 sm:min-h-9" disabled={!checked || Boolean(working)} onClick={() => void agree()}>
                      {working === 'agree' && <Spinner />} Agree and continue
                    </Button>
                  </div>
                </div>
              </> : <>
                <p role="alert" className="break-words text-sm text-bad">{error || 'The Privacy Policy and Terms could not be loaded.'}</p>
                <Button variant="outline" onClick={refetch}>Retry</Button>
              </>}
              {actionError && <p role="alert" className="break-words text-sm text-bad">{actionError}</p>}
            </>}
          </Card>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
