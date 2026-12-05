import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, Maximize2, MessageSquare, Mic, Minimize2, Plus, Square, X } from 'lucide-react'
import { Button, EmptyState, Kbd, Progress, Spinner, Textarea, useToast } from '../../components/ui'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import { cn } from '../../lib/cn'
import { navigate } from '../../lib/router'
import type { ChatSessionInfo } from '../../../shared/ipc'
import type { ChatMessage, ProposalRecord } from '../../../shared/types'
import { insertText, readTextFile } from '../../lib/textFile'
import { DroppedProposalCard, ProposalCard } from '../pending/ProposalCard'
import { SpeechSetup } from '../voice/SpeechSetup'
import { useVoiceInput } from '../voice/useVoiceInput'
import { Markdown } from './Markdown'

const newSession = () => crypto.randomUUID()
const mergeTranscript = (draft: string, text: string) => draft.trimEnd() + (draft.trimEnd() ? ' ' : '') + text
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

export function ChatPanel({ visible, full, currentScreen, currentRunId, sourceSession, sourceMessage, onClose, onToggleFull, onRequestOpen }: {
  visible: boolean; full: boolean; currentScreen: string; currentRunId?: string
  sourceSession?: string; sourceMessage?: string
  onClose: () => void; onToggleFull: () => void; onRequestOpen: () => void
}) {
  const invoke = useInvoke()
  const toast = useToast()
  const [undoneActions, setUndoneActions] = useState<string[]>([])
  const [session, setSession] = useState<string>(newSession)
  const [sessions, setSessions] = useState<ChatSessionInfo[]>([])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [proposals, setProposals] = useState<Record<string, ProposalRecord>>({})
  const [clarifications, setClarifications] = useState<Record<string, string[]>>({})
  const [draft, setDraft] = useState('')
  const [voiceDraft, setVoiceDraft] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [findingSource, setFindingSource] = useState(false)
  const [loadedSession, setLoadedSession] = useState<string>()
  const [working, setWorking] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [status, setStatus] = useState<{ elapsedMs: number; message?: string }>()
  const [log, setLog] = useState('')
  const [started, setStarted] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [revision, refresh] = useState(0)
  const composer = useRef<HTMLTextAreaElement>(null)
  const draftRef = useRef('')
  const conversation = useRef<HTMLDivElement>(null)
  const sourceArticle = useRef<HTMLElement>(null)
  const jumpedMessage = useRef<string | undefined>(undefined)
  const autoFollow = useRef(true)
  const workingSession = useRef<string | undefined>(undefined)
  const sessionRef = useRef(session)
  sessionRef.current = session

  const updateDraft = (next: string) => {
    draftRef.current = next
    setDraft(next)
  }
  const requestSessions = useCallback(() => {
    void invoke('chat:sessions', undefined).then(setSessions).catch((cause: unknown) => setError(errorMessage(cause)))
  }, [invoke])

  useEffect(() => { if (visible) requestSessions() }, [requestSessions, visible])
  useEffect(() => {
    if (!visible || workingSession.current === session) return
    let active = true
    setLoading(true)
    void invoke('chat:messages', { session }).then(
      (result) => { if (active) { setMessages(result); setLoadedSession(session) } },
      (cause: unknown) => { if (active) setError(errorMessage(cause)) }
    ).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [invoke, session, visible])

  useAppEvent('proposals:changed', () => refresh((value) => value + 1))
  useAppEvent('workspace:changed', () => {
    if (workingSession.current) void invoke('chat:cancel', { session: workingSession.current }).catch(() => {})
    workingSession.current = undefined
    setWorking(false)
    setStopping(false)
    setSession(newSession())
    setSessions([])
    setMessages([])
    setLoadedSession(undefined)
    setProposals({})
    setClarifications({})
    updateDraft('')
    setVoiceDraft(false)
    if (visible) requestSessions()
  })

  useEffect(() => {
    if (!visible || !messages.some(({ proposalIds }) => proposalIds.length)) return
    let active = true
    void invoke('proposals:history', { limit: 10000 }).then((records) => {
      if (active) setProposals(Object.fromEntries(records.map((record) => [record.id, record])))
    }).catch((cause: unknown) => { if (active) setError(errorMessage(cause)) })
    return () => { active = false }
  }, [invoke, messages, revision, visible])

  useAppEvent('chat:status', (event) => {
    if (event.session === workingSession.current) setStatus(event)
  })
  useAppEvent('chat:log', (event) => {
    if (event.session !== workingSession.current) return
    const lastLine = event.text.trim().split('\n').filter(Boolean).at(-1)
    if (lastLine) setLog(lastLine.slice(0, 180))
  })
  useEffect(() => {
    if (!working) return
    const timer = window.setInterval(() => setElapsed(performance.now() - started), 350)
    return () => window.clearInterval(timer)
  }, [started, working])

  useEffect(() => {
    const element = conversation.current
    if (visible && autoFollow.current && element) element.scrollTop = element.scrollHeight
  }, [messages, visible, working])
  useEffect(() => { if (visible && !working && !sourceMessage) composer.current?.focus() }, [visible, full, sourceMessage])

  const voice = useVoiceInput({
    enabled: !working,
    onRequestOpen,
    onFinal: (text, autoSend) => {
      const combined = mergeTranscript(draftRef.current, text)
      updateDraft(combined)
      setVoiceDraft(true)
      composer.current?.focus()
      if (autoSend) void send(combined, 'voice')
    }
  })

  function choose(next: string) {
    if (next === sessionRef.current) return
    void voice.cancel()
    setError('')
    setMessages([])
    updateDraft('')
    setVoiceDraft(false)
    autoFollow.current = true
    setSession(next)
  }

  const chooseSession = useRef(choose)
  chooseSession.current = choose
  useEffect(() => {
    jumpedMessage.current = undefined
    setFindingSource(false)
    if (!visible || (!sourceSession && !sourceMessage)) return
    setError('')
    if (sourceSession) {
      chooseSession.current(sourceSession)
      return
    }
    let active = true
    setFindingSource(true)
    async function findMessage() {
      const available = await invoke('chat:sessions')
      const current = sessionRef.current
      const ordered = [current, ...available.map(({ id }) => id).filter((id) => id !== current)]
      for (const id of ordered) {
        if (!active) return
        const messages = await invoke('chat:messages', { session: id })
        if (messages.some(({ id }) => id === sourceMessage)) {
          if (active) chooseSession.current(id)
          return
        }
      }
      throw new Error('The referenced chat message could not be found.')
    }
    void findMessage().catch((cause: unknown) => { if (active) setError(errorMessage(cause)) })
      .finally(() => { if (active) setFindingSource(false) })
    return () => { active = false }
  }, [invoke, sourceSession, sourceMessage, visible])

  useLayoutEffect(() => {
    const article = sourceArticle.current
    if (!visible || !sourceMessage || !article || jumpedMessage.current === sourceMessage) return
    jumpedMessage.current = sourceMessage
    autoFollow.current = false
    article.focus({ preventScroll: true })
    article.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [messages, sourceMessage, visible])

  function selectConversation(next: string) {
    if (full && (sourceSession || sourceMessage)) navigate(`chat/${encodeURIComponent(next)}`)
    choose(next)
  }

  async function send(value = draftRef.current, inputMode: 'text' | 'voice' = voiceDraft ? 'voice' : 'text') {
    const text = value.trim()
    if (!text || workingSession.current) return
    const pending: ChatMessage = { id: crypto.randomUUID(), role: 'user', text, input_mode: inputMode, ts: new Date().toISOString(), proposalIds: [] }
    workingSession.current = session
    setWorking(true)
    autoFollow.current = true
    setStarted(performance.now())
    setElapsed(0)
    setStatus(undefined)
    setLog('')
    setError('')
    setMessages((previous) => [...previous, pending])
    updateDraft('')
    setVoiceDraft(false)
    async function restoreMessage() {
      const stored = await invoke('chat:messages', { session }).catch(() => undefined)
      if (workingSession.current !== session) return
      if (stored) setMessages(stored)
      else setMessages((previous) => previous.filter(({ id }) => id !== pending.id))
      if (!draftRef.current && !stored?.some((message) => message.role === 'user' && message.text === text && message.ts >= pending.ts)) {
        updateDraft(value)
        setVoiceDraft(inputMode === 'voice')
      }
    }
    try {
      const result = await invoke('chat:send', { session, text, inputMode, currentScreen, currentRunId })
      if (sessionRef.current !== session || workingSession.current !== session) return
      if (result === null) {
        await restoreMessage()
        return
      }
      const message = { ...result.message, dropped: result.dropped ?? result.message.dropped }
      setMessages((previous) => [...previous.filter(({ id }) => id !== pending.id), result.userMessage, message])
      setProposals((previous) => ({ ...previous, ...Object.fromEntries(result.proposals.map((record) => [record.id, record])) }))
      setClarifications((previous) => ({ ...previous, [result.message.id]: result.needsClarification }))
    } catch (cause) {
      if (sessionRef.current !== session || workingSession.current !== session) return
      setError(errorMessage(cause))
      await restoreMessage()
    } finally {
      if (workingSession.current === session) {
        workingSession.current = undefined
        setWorking(false)
        setStopping(false)
        requestSessions()
      }
    }
  }

  async function undoChatAction(messageId: string, index: number) {
    const key = messageId + ':' + index
    if (undoneActions.includes(key)) return
    setUndoneActions((previous) => [...previous, key])
    try {
      await invoke('chat:undoAction', { session, messageId, index })
      toast({ title: 'Change undone' })
    } catch (cause) {
      setUndoneActions((previous) => previous.filter((item) => item !== key))
      toast({ title: 'Could not undo the change', description: errorMessage(cause), variant: 'error' })
    }
  }

  async function stopChat() {
    setStopping(true)
    try { await invoke('chat:cancel', { session }) }
    catch (cause) { setError(errorMessage(cause)); setStopping(false) }
  }

  function insertFile(file: File, target: HTMLTextAreaElement) {
    const { selectionStart, selectionEnd, value } = target
    void readTextFile(file).then((text) => {
      if (sessionRef.current === session) updateDraft(draftRef.current === value
        ? insertText(value, text, selectionStart, selectionEnd) : insertText(draftRef.current, text))
    }).catch((cause: unknown) => setError(errorMessage(cause)))
  }

  const recording = voice.phase === 'recording'
  const audioBusy = voice.phase !== 'idle'
  const seconds = Math.floor(voice.elapsed / 1000)
  const shownDraft = voice.partial && audioBusy ? mergeTranscript(draft, voice.partial) : draft

  return <section hidden={!visible} aria-label="Assistant chat" className={visible ? 'flex h-full min-h-0 min-w-0 flex-col bg-panel' : 'hidden'}>
    <header className="flex min-h-14 items-center justify-between gap-2 border-b border-border px-3">
      <div className="flex min-w-0 items-center gap-2">
        <MessageSquare size={16} className="shrink-0 text-accent" aria-hidden />
        {full ? <h1 className="truncate text-sm font-semibold">Assistant</h1> : <h2 className="truncate text-sm font-semibold">Assistant</h2>}
      </div>
      <div className="flex gap-1">
        <Button variant="ghost" size="icon" aria-label="New conversation" title="New conversation" disabled={working} onClick={() => selectConversation(newSession())}><Plus size={17} aria-hidden /></Button>
        <Button variant="ghost" size="icon" aria-label={full ? 'Dock chat' : 'Open full page chat'} title={full ? 'Dock chat' : 'Open full page chat'} onClick={onToggleFull}>
          {full ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
        </Button>
        <Button variant="ghost" size="icon" aria-label="Close chat" title="Close chat" onClick={() => { void voice.cancel(); onClose() }}><X size={17} aria-hidden /></Button>
      </div>
    </header>
    <div className="border-b border-border px-3 py-2">
      <select aria-label="Conversation" name="chat-session" value={session} onChange={(event) => selectConversation(event.target.value)} disabled={working || findingSource}
        className="h-9 w-full rounded-md border border-border px-2 text-sm">
        {!sessions.some(({ id }) => id === session) && <option value={session}>New conversation</option>}
        {sessions.map(({ id, title }) => <option key={id} value={id}>{title || 'Untitled conversation'}</option>)}
      </select>
    </div>
    <div ref={conversation} className="min-h-0 flex-1 overflow-auto overscroll-contain" onScroll={(event) => {
      const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
      autoFollow.current = scrollHeight - scrollTop - clientHeight < 100
    }}>
      <div className="mx-auto w-full max-w-3xl space-y-4 p-4">
        {(loading || findingSource) && <p role="status" className="flex items-center gap-2 text-sm text-muted"><Spinner /> {findingSource ? 'Finding source message…' : 'Loading conversation…'}</p>}
        {!loading && !findingSource && !messages.length && <EmptyState icon={MessageSquare} title="Ask about your workspace" description="Discuss a run, clarify a fact, or ask for a change you can review." />}
        {sourceSession && sourceMessage && loadedSession === sourceSession && !messages.some(({ id }) => id === sourceMessage) &&
          <p role="status" className="text-sm text-warn">The referenced message could not be found in this conversation.</p>}
        {messages.map((message) => <article key={message.id} ref={message.id === sourceMessage ? sourceArticle : undefined}
          data-source-message={message.id === sourceMessage ? message.id : undefined} tabIndex={message.id === sourceMessage ? -1 : undefined}
          className={cn('min-w-0 space-y-2 rounded-lg p-3 text-sm', message.role === 'user' ? 'ml-4 bg-subtle' : 'border border-border',
            message.id === sourceMessage && 'ring-2 ring-inset ring-warn/70')}>
          <header className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span className="font-semibold text-foreground">{message.role === 'user' ? 'You' : 'Assistant'}</span>
            {message.input_mode === 'voice' && <span className="inline-flex items-center gap-1" aria-label="Voice message" title="Voice message"><Mic size={12} aria-hidden /></span>}
            <time dateTime={message.ts} className="ml-auto">{timeFormat.format(new Date(message.ts))}</time>
          </header>
          {message.role === 'user' ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</p> : <Markdown text={message.text} />}
          {clarifications[message.id]?.length > 0 && <ul className="list-disc space-y-1 pl-5 text-warn">{clarifications[message.id].map((question, i) => <li key={i}>{question}</li>)}</ul>}
          {message.actionResults?.map(({ message: result, undo, undoSha, undone }, index) => (
            <div key={index} className="mt-1 flex w-fit max-w-full flex-wrap items-center gap-x-2 rounded-md border border-border bg-subtle px-2 text-xs">
              <span className="min-w-0 break-words py-1.5">{result}</span>
              {(undo || undoSha) && !undone && !undoneActions.includes(message.id + ':' + index) &&
                <Button size="sm" variant="ghost" onClick={() => void undoChatAction(message.id, index)}>Undo</Button>}
            </div>
          ))}
          {message.proposalIds.map((id) => proposals[id] && <ProposalCard key={id} proposal={proposals[id]} onChange={(next) => setProposals((previous) => ({ ...previous, [id]: next }))} />)}
          {message.dropped?.map(({ proposal, reason }, index) => <DroppedProposalCard key={index} proposal={proposal} reason={reason} />)}
        </article>)}
        {working && <div className="space-y-1 rounded-lg border border-border p-3 text-sm text-muted">
          <p role="status" className="flex items-center gap-2"><Spinner /> {stopping ? 'Stopping…' : status?.message || 'Thinking…'}</p>
          <p className="text-xs tabular-nums">{Math.floor(Math.max(status?.elapsedMs ?? 0, elapsed) / 1000)} s elapsed</p>
          {log && <p className="break-words text-xs">{log}</p>}
        </div>}
      </div>
    </div>
    <form className="border-t border-border p-3" onSubmit={(event) => { event.preventDefault(); if (!audioBusy) void send() }}>
      <div className="mx-auto max-w-3xl space-y-2">
        {(error || voice.error) && <p role="alert" className="break-words text-xs text-bad">{error || voice.error}</p>}
        {audioBusy && <div className="flex items-center gap-2 text-xs text-bad" role="status">
          {recording ? <><span className="size-2 shrink-0 rounded-full bg-bad" aria-hidden /> Recording
            <span className="tabular-nums">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
            <Progress aria-label="Microphone level" className="ml-auto max-w-24" value={voice.level} max={1} />
          </> : <><Spinner /> {voice.phase === 'starting' ? 'Opening microphone…' : 'Transcribing…'}</>}
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => void voice.cancel()}>Discard</Button>
        </div>}
        <Textarea ref={composer} aria-label="Message" name="chat-message" className="min-h-[4.4rem] resize-none" rows={2}
          value={shownDraft} readOnly={audioBusy} placeholder="Ask about your resume…"
          onPaste={(event) => {
            const file = event.clipboardData.files[0]
            if (!file) return
            event.preventDefault()
            if (!audioBusy) insertFile(file, event.currentTarget)
          }}
          onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }}
          onDrop={(event) => {
            const file = event.dataTransfer.files[0]
            if (!file) return
            event.preventDefault()
            if (!audioBusy) insertFile(file, event.currentTarget)
          }}
          onChange={(event) => { updateDraft(event.target.value); if (!event.target.value) setVoiceDraft(false) }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              if (!audioBusy) event.currentTarget.form?.requestSubmit()
            }
          }} />
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted">{voiceDraft ? 'Voice transcript' : <><Kbd>Ctrl+Space</Kbd> to talk</>}</p>
          <div className="flex items-center gap-2">
            <Button variant={recording ? 'destructive' : 'ghost'} size="icon" aria-label={recording ? 'Stop recording' : 'Start recording'}
              title={recording ? 'Stop recording' : 'Start recording'} disabled={working || voice.phase === 'transcribing'}
              onClick={() => void (audioBusy ? voice.stop() : voice.start())}>
              {voice.phase === 'starting' ? <Spinner /> : recording ? <Square size={15} aria-hidden /> : <Mic size={17} aria-hidden />}
            </Button>
            {working ? <Button variant="outline" size="sm" disabled={stopping} onClick={() => void stopChat()}>{stopping ? <Spinner /> : <Square size={13} aria-hidden />} Stop</Button> :
              <Button type="submit" size="icon" aria-label="Send message" title="Send message" disabled={!draft.trim() || audioBusy || loading}><ArrowUp size={18} aria-hidden /></Button>}
          </div>
        </div>
      </div>
    </form>
    <SpeechSetup open={voice.setupOpen} onOpenChange={voice.setSetupOpen} onInstalled={() => composer.current?.focus()} />
  </section>
}
