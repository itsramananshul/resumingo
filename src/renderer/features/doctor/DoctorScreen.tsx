import { useEffect, useState } from 'react'
import { Activity, Check, Mic, Minus, RefreshCw, X } from 'lucide-react'
import { Badge, Button, Card, Spinner } from '../../components/ui'
import { errorMessage, useInvoke } from '../../lib/api'
import type { IpcResponse, SpeechStatus } from '../../../shared/ipc'
import { SpeechSetup } from '../voice/SpeechSetup'
import type { useDoctor } from './useDoctor'

export default function DoctorScreen({ doctor }: { doctor: ReturnType<typeof useDoctor> }) {
  const invoke = useInvoke()
  const [speech, setSpeech] = useState<SpeechStatus>()
  const [test, setTest] = useState<IpcResponse<'speech:test'>>()
  const [testBusy, setTestBusy] = useState(false)
  const [speechError, setSpeechError] = useState('')
  const [setup, setSetup] = useState(false)
  const passing = doctor.checks.filter(({ ok }) => ok).length
  const attention = doctor.checks.filter(({ ok, optional }) => !ok && !optional).length

  useEffect(() => {
    let active = true
    void invoke('speech:status', undefined).then(
      (result) => { if (active) setSpeech(result) },
      (error: unknown) => { if (active) setSpeechError(errorMessage(error)) }
    )
    return () => { active = false }
  }, [invoke])

  async function testSpeech() {
    setTestBusy(true)
    setSpeechError('')
    setTest(undefined)
    try { setTest(await invoke('speech:test', undefined)) }
    catch (cause) { setSpeechError(errorMessage(cause)) }
    finally { setTestBusy(false) }
  }

  return <div className="mx-auto max-w-5xl space-y-5 p-5 sm:p-8">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <a href="#settings" className="text-sm text-muted hover:text-foreground">Settings</a>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Doctor</h1>
      </div>
      <Button onClick={() => void doctor.run()} disabled={doctor.busy}>
        {doctor.busy ? <Spinner /> : <RefreshCw size={15} aria-hidden />} Run checks
      </Button>
    </header>
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Activity size={16} className="text-accent" aria-hidden /> Environment checks</h2>
        <p role="status" className="text-xs tabular-nums text-muted">
          {doctor.busy ? 'Running checks…' : passing + ' passed · ' + attention + ' need attention'}
        </p>
      </div>
      {doctor.error && <p role="alert" className="break-words p-4 text-sm text-bad">{doctor.error}</p>}
      <ul className="divide-y divide-border" aria-busy={doctor.busy}>
        {doctor.checks.map((check) => <li key={check.id} className="flex items-start gap-3 px-4 py-3">
          <span className={'grid size-7 shrink-0 place-items-center rounded-full ' +
            (check.ok ? 'bg-good/10 text-good' : check.optional ? 'bg-subtle text-muted' : 'bg-bad/10 text-bad')}>
            {check.ok ? <Check size={15} aria-hidden /> : check.optional ? <Minus size={15} aria-hidden /> : <X size={15} aria-hidden />}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <h3 className="text-sm font-semibold">{check.label}</h3>
              <Badge variant={check.ok ? 'good' : check.optional ? 'secondary' : 'bad'}>
                {check.ok ? 'Passed' : check.optional ? 'Optional' : 'Needs attention'}
              </Badge>
            </div>
            <p className="break-words text-sm text-muted">{check.detail}</p>
            {!check.ok && !check.optional && check.fixHint && <p className="break-words text-xs text-warn">{check.fixHint}</p>}
          </div>
        </li>)}
      </ul>
      {doctor.busy && !doctor.checks.length && <p role="status" className="flex items-center gap-2 p-4 text-sm text-muted"><Spinner /> Checking the environment…</p>}
    </Card>
    {doctor.report && <Card className="space-y-3 p-4">
      <h2 className="text-sm font-semibold">Detected CLI flags</h2>
      <dl className="space-y-2 text-sm">
        {Object.entries(doctor.report.flags).map(([adapter, capability]) => <div key={adapter} className="grid gap-1">
          <dt className="font-medium capitalize">{adapter === 'opencode' ? 'OpenCode' : adapter}</dt>
          <dd className="break-words text-muted">{Object.entries(capability.flags).filter(([, supported]) => supported).map(([flag]) => flag).join(', ') || 'No flags detected'}</dd>
        </div>)}
      </dl>
    </Card>}
    <Card className="space-y-3 p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Mic size={16} className="text-accent" aria-hidden /> Speech transcription</h2>
      {speech?.reason && !speech.ready && <p className="text-sm text-muted">{speech.reason}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void testSpeech()} disabled={testBusy}>{testBusy && <Spinner />} Test speech</Button>
        {speech && !speech.models.every(({ installed }) => installed) && <Button variant="ghost" onClick={() => setSetup(true)}>Install speech model</Button>}
      </div>
      {speechError && <p role="alert" className="text-sm text-bad">{speechError}</p>}
      {test && <p role="status" className={'break-words text-sm ' + (test.ok ? 'text-good' : 'text-bad')}>
        {test.ok ? 'Transcribed in ' + (test.durationMs / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' s: ' + test.text : test.error || 'Speech test failed.'}
      </p>}
    </Card>
    <SpeechSetup open={setup} onOpenChange={setSetup} onInstalled={(result) => { setSpeech(result); void doctor.run() }} />
  </div>
}
