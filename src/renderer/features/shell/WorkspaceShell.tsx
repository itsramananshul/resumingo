import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { CircleHelp, ClipboardList, Files, FolderOpen, History, List, MessageSquare, Moon, Plus, Settings, StickyNote, Sun, UserRound } from 'lucide-react'
import courierMascot from '../../../../docs/branding/round4/logos/png/01-resumingo-courier.png'
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, Kbd } from '../../components/ui'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'
import { cn } from '../../lib/cn'
import { navigate, routeWithQuery, type CurrentScreen, type Route } from '../../lib/router'
import { toggleTheme, useTheme } from '../../lib/theme'
import { ChatPanel } from '../chat/ChatPanel'
import type { useDoctor } from '../doctor/useDoctor'
import { PendingTray } from '../pending/PendingTray'
import { Welcome } from './Welcome'
import type { WorkspaceInfo } from '../../../shared/types'

const navigation = [
  { id: 'runs', label: 'Runs', icon: List },
  { id: 'new-run', label: 'New Run', icon: Plus },
  { id: 'resumes', label: 'Resumes', icon: Files },
  { id: 'profile', label: 'Profile', icon: UserRound },
  { id: 'notes', label: 'Notes', icon: StickyNote },
  { id: 'history', label: 'History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings }
] as const
const shortcuts = [
  ['Ctrl+J', 'Toggle assistant chat'], ['Ctrl+Shift+N', 'Open New Run'], ['Ctrl+Shift+P', 'Review pending changes'],
  ['Ctrl+Space', 'Hold to talk. Release to transcribe.'], ['Esc', 'Discard a recording or close a dialog'],
  ['?', 'Show keyboard shortcuts']
]
const minDock = 300
const maxDock = 680

function routeFor(screen: CurrentScreen): Route {
  if (screen.screen === 'settings' && screen.section === 'license') return 'settings/license'
  if (screen.screen === 'run') return 'run/' + encodeURIComponent(screen.runId) as Route
  if (screen.screen === 'import-review') return routeWithQuery(`resumes/${encodeURIComponent(screen.resumeId)}/import`,
    { version: screen.version, quote: screen.quote })
  if (screen.screen === 'resume-source') return routeWithQuery('resumes/source', { ref: screen.reference, fact: screen.factId, quote: screen.quote })
  if (screen.screen === 'notes' && screen.noteId) return routeWithQuery(`notes/${encodeURIComponent(screen.noteId)}`, { quote: screen.quote })
  return screen.screen
}

export function WorkspaceShell({ screen, doctor, children }: {
  screen: CurrentScreen; doctor: ReturnType<typeof useDoctor>; children: ReactNode
}) {
  const invoke = useInvoke()
  const theme = useTheme()
  const [workspace, setWorkspace] = useState<WorkspaceInfo>()
  const [error, setError] = useState('')
  const [count, setCount] = useState(0)
  const [emptyProfile, setEmptyProfile] = useState(false)
  const [pending, setPending] = useState(false)
  const [help, setHelp] = useState(false)
  const [dock, setDock] = useState(false)
  const [dockWidth, setDockWidth] = useState(425)
  const [resizing, setResizing] = useState(false)
  const drag = useRef<{ x: number; width: number } | undefined>(undefined)
  const [lastScreen, setLastScreen] = useState<CurrentScreen>({ screen: 'runs' })
  const content = useRef<HTMLElement>(null)
  const scrollPositions = useRef(new Map<string, number>())
  const route = routeFor(screen)
  const chatFull = screen.screen === 'chat'
  const chatContext = chatFull ? lastScreen : screen
  const importReview = screen.screen === 'import-review' || screen.screen === 'resume-source'
  const active = screen.screen === 'run' ? 'runs' : importReview ? 'resumes' : screen.screen === 'doctor' ? 'settings' : screen.screen
  const title = screen.screen === 'doctor' ? 'Doctor' : screen.screen === 'chat' ? 'Assistant' :
    screen.screen === 'run' ? 'Run workspace' : importReview ? 'Import review' :
    navigation.find(({ id }) => id === active)?.label ?? 'Runs'

  function refreshProfile() {
    void invoke('profile:get', undefined).then(({ facts, identity, skills, bulletLibrary }) =>
      setEmptyProfile(!facts.length && !identity.name && !identity.roles.length &&
        !skills.verified.length && !skills.comfortable.length && !skills.soft.length && !skills.never_claim.length && !bulletLibrary.length)
    ).catch(() => {})
  }

  useEffect(() => {
    let current = true
    void invoke('workspace:get', undefined).then((info) => { if (current) setWorkspace(info) })
      .catch((cause: unknown) => { if (current) setError(errorMessage(cause)) })
    void invoke('proposals:pending', undefined).then((records) => { if (current) setCount(records.length) }).catch(() => {})
    refreshProfile()
    return () => { current = false }
  }, [invoke])
  useAppEvent('proposals:changed', ({ pendingCount }) => { setCount(pendingCount); refreshProfile() })
  useAppEvent('history:changed', refreshProfile)
  useAppEvent('workspace:changed', (next) => {
    setWorkspace(next)
    setError('')
    setCount(0)
    setEmptyProfile(false)
    refreshProfile()
    void invoke('proposals:pending', undefined).then((records) => setCount(records.length)).catch(() => {})
  })

  useLayoutEffect(() => {
    if (screen.screen !== 'chat') setLastScreen(screen)
    document.title = title + ' | Resumingo'
    if (content.current) {
      content.current.scrollTop = scrollPositions.current.get(route) ?? 0
    }
  }, [route, screen, title])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target
      if (event.defaultPrevented || (target instanceof HTMLElement && target.closest('[role="dialog"]'))) return
      if (event.ctrlKey && !event.altKey && !event.metaKey) {
        if (!event.shiftKey && event.code === 'KeyJ') {
          event.preventDefault()
          if (chatFull) { setDock(false); navigate(routeFor(lastScreen)) }
          else setDock((open) => !open)
        }
        if (event.shiftKey && event.code === 'KeyN') { event.preventDefault(); navigate('new-run') }
        if (event.shiftKey && event.code === 'KeyP') { event.preventDefault(); setPending((open) => !open) }
      }
      if (event.key === '?' && !event.ctrlKey && !event.altKey && !event.metaKey &&
        !(target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]'))) {
        event.preventDefault()
        setHelp((open) => !open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [chatFull, lastScreen])

  const failures = doctor.checks.filter(({ ok }) => !ok)
  const critical = failures.some(({ id }) => !/^(whisper|speech|microphone|mic)/.test(id))
  const doctorTone = doctor.error || critical ? 'bg-bad' : doctor.busy || failures.length ? 'bg-warn' : 'bg-good'
  const doctorStatus = doctor.error ? 'Checks could not finish' : doctor.busy ? 'Checks running' :
    failures.length ? failures.length + ' checks need attention' : 'Ready'
  const adjustWidth = (width: number) => setDockWidth(Math.min(maxDock, Math.max(minDock, width)))

  return <div className="grid h-dvh grid-cols-[184px_minmax(0,1fr)] overflow-hidden max-[1100px]:grid-cols-[60px_minmax(0,1fr)]">
    <a href="#app-main" onClick={(event) => { event.preventDefault(); content.current?.focus() }}
      className="sr-only z-[80] focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:rounded-md focus:bg-panel focus:p-3">Skip to content</a>
    <aside className="flex min-h-0 flex-col border-r border-border bg-panel/65">
      <a href="#runs" aria-label="Resumingo home" className="flex h-14 shrink-0 items-center gap-2.5 border-b border-border px-4 max-[1100px]:justify-center max-[1100px]:px-0">
        <img src={courierMascot} alt="" width={32} height={32} className="size-8 shrink-0" />
        <span className="truncate text-sm font-semibold tracking-tight max-[1100px]:sr-only" translate="no">Resumingo</span>
      </a>
      <nav aria-label="Workspace" className="flex-1 space-y-1 overflow-auto p-2.5 max-[1100px]:p-2">
        {navigation.map(({ id, label, icon: Icon }) => <a key={id} href={'#' + id} title={label}
          aria-current={id === active ? 'page' : undefined}
          className={cn('flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium max-[1100px]:justify-center max-[1100px]:px-0',
            active === id ? 'bg-accent/10 text-accent' : 'text-muted hover:bg-subtle hover:text-foreground')}>
          <Icon size={16} className="shrink-0" aria-hidden /><span className="max-[1100px]:sr-only">{label}</span>
        </a>)}
      </nav>
      <Dialog open={help} onOpenChange={setHelp}>
        <DialogTrigger asChild><Button variant="ghost" className="m-2.5 justify-start max-[1100px]:m-2 max-[1100px]:justify-center max-[1100px]:p-0"
          aria-label="Keyboard shortcuts" title="Keyboard shortcuts"><CircleHelp size={16} aria-hidden /><span className="max-[1100px]:sr-only">Shortcuts</span></Button></DialogTrigger>
        <DialogContent>
          <DialogHeader><DialogTitle>Keyboard shortcuts</DialogTitle><DialogDescription>Navigate the workspace and control chat from the keyboard.</DialogDescription></DialogHeader>
          <dl className="divide-y divide-border">{shortcuts.map(([keys, label]) => <div key={keys} className="flex items-center justify-between gap-3 py-2 text-sm">
            <dt>{label}</dt><dd><Kbd className="whitespace-nowrap">{keys}</Kbd></dd>
          </div>)}</dl>
          <Button asChild variant="outline" className="justify-self-start">
            <a href="#settings/license" onClick={() => setHelp(false)}>About Resumingo</a>
          </Button>
        </DialogContent>
      </Dialog>
    </aside>
    <div className="flex min-h-0 min-w-0 flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4 max-[640px]:px-2">
        <div className="flex min-w-0 items-center gap-2" title={workspace?.path}>
          <FolderOpen size={16} className="shrink-0 text-muted" aria-hidden />
          <span className="truncate text-sm font-medium">{workspace?.name || 'Workspace'}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <PendingTray open={pending} onOpenChange={setPending} trigger={<Button variant="ghost" size="sm"
            aria-label={'Pending changes, ' + count} title="Pending changes">
            <ClipboardList size={16} aria-hidden /><span className="max-[700px]:sr-only">Pending changes</span>
            {count > 0 && <Badge className="tabular-nums">{count}</Badge>}
          </Button>} />
          <Button variant="ghost" size="icon" aria-label="Toggle assistant chat" title="Assistant chat (Ctrl+J)" aria-pressed={dock || chatFull}
            className={(dock || chatFull) ? 'bg-accent/10 text-accent' : undefined} onClick={() => {
              if (chatFull) { setDock(false); navigate(routeFor(lastScreen)) }
              else setDock((open) => !open)
            }}><MessageSquare size={17} aria-hidden /></Button>
          <Button asChild variant="ghost" size="sm"><a href="#doctor" aria-label={'Doctor, ' + doctorStatus} title={doctorStatus}
            aria-current={screen.screen === 'doctor' ? 'page' : undefined}>
            <span className={cn('size-2 shrink-0 rounded-full', doctorTone)} aria-hidden /><span className="max-[700px]:sr-only">Doctor</span>
          </a></Button>
          <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
            {theme === 'dark' ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
          </Button>
        </div>
      </header>
      <div className={cn('relative flex min-h-0 min-w-0 flex-1', resizing && 'select-none')}>
        <main ref={content} id="app-main" tabIndex={-1} inert={resizing} hidden={chatFull}
          className={cn('min-w-0 flex-1 overflow-auto overscroll-contain', chatFull && 'hidden')}
          onScroll={(event) => scrollPositions.current.set(route, event.currentTarget.scrollTop)}>
          {error && <p role="alert" className="m-4 break-words text-sm text-bad">{error}</p>}
          {emptyProfile && screen.screen === 'runs' && <Welcome key={workspace?.path} onReview={() => setPending(true)} />}
          {children}
        </main>
        {dock && !chatFull && <div role="separator" aria-label="Assistant width" aria-orientation="vertical"
          aria-valuemin={minDock} aria-valuemax={maxDock} aria-valuenow={dockWidth} tabIndex={0}
          className="relative z-10 -mx-1 hidden w-2 shrink-0 cursor-col-resize touch-none hover:bg-accent/20 motion-safe:transition-colors lg:block"
          onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, width: dockWidth }; setResizing(true) }}
          onPointerMove={(event) => { if (drag.current) adjustWidth(drag.current.width + drag.current.x - event.clientX) }}
          onLostPointerCapture={() => { drag.current = undefined; setResizing(false) }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault()
              adjustWidth(dockWidth + (event.key === 'ArrowLeft' ? 24 : -24))
            }
          }} />}
        <div inert={resizing} hidden={!dock && !chatFull}
          className={cn('min-w-0', chatFull ? 'flex-1' : 'absolute inset-y-0 right-0 z-20 max-w-full border-l border-border shadow-lg lg:static lg:max-w-[55%] lg:shadow-none')}
          style={chatFull ? undefined : { width: dockWidth }}>
          <ChatPanel visible={dock || chatFull} full={chatFull} currentScreen={chatContext.screen === 'resume-source' ? 'import-review' : chatContext.screen}
            currentRunId={chatContext.screen === 'run' ? chatContext.runId : undefined}
            sourceSession={screen.screen === 'chat' ? screen.session : undefined}
            sourceMessage={screen.screen === 'chat' ? screen.message : undefined}
            onRequestOpen={() => { if (!chatFull) setDock(true) }}
            onClose={() => { setDock(false); if (chatFull) navigate(routeFor(lastScreen)) }}
            onToggleFull={() => { setDock(true); navigate(chatFull ? routeFor(lastScreen) : 'chat') }} />
        </div>
      </div>
    </div>
  </div>
}
