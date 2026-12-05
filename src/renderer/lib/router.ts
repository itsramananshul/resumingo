import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react'

const screens = ['runs', 'new-run', 'resumes', 'profile', 'notes', 'history', 'settings', 'doctor', 'chat'] as const
export type StaticScreen = (typeof screens)[number]
export type Route =
  | StaticScreen
  | `run/${string}`
  | `resumes/${string}/import`
  | 'resumes/source'
  | 'settings/license'
  | `notes/${string}`
  | `chat/${string}`
  | `${string}?${string}`
export type CurrentScreen =
  | { screen: Exclude<StaticScreen, 'notes' | 'chat' | 'settings'> }
  | { screen: 'settings'; section?: 'license' }
  | { screen: 'run'; runId: string }
  | { screen: 'import-review'; resumeId: string; version?: string; quote?: string }
  | { screen: 'resume-source'; reference: string; factId?: string; quote?: string }
  | { screen: 'notes'; noteId?: string; quote?: string }
  | { screen: 'chat'; session?: string; message?: string }

const dirty = new Set<symbol>()
let activeHash = window.location.hash

window.addEventListener('hashchange', (event) => {
  if (dirty.size && !window.confirm('Leave this screen and discard unsaved edits?')) {
    window.history.replaceState(window.history.state, '', activeHash || window.location.pathname + window.location.search)
    event.stopImmediatePropagation()
    return
  }
  activeHash = window.location.hash
})
window.addEventListener('beforeunload', (event) => {
  if (!dirty.size) return
  event.preventDefault()
  event.returnValue = ''
})

export function useUnsavedChanges(hasEdits: boolean): void {
  useLayoutEffect(() => {
    if (!hasEdits) return
    const item = Symbol()
    dirty.add(item)
    return () => { dirty.delete(item) }
  }, [hasEdits])
}

function decode(value: string | undefined): string | undefined {
  if (!value) return undefined
  try { return decodeURIComponent(value) } catch { return undefined }
}

export function readScreen(route: string): CurrentScreen {
  const [rawPath, query = ''] = route.split('?', 2)
  const path = rawPath.replace(/^\//, '')
  const params = new URLSearchParams(query)
  const quote = params.get('quote') || undefined
  const run = /^runs?\/([^/]+)$/.exec(path)
  const resume = /^resumes\/([^/]+)\/import$/.exec(path)
  const note = /^notes\/([^/]+)$/.exec(path)
  const chat = /^chat\/([^/]+)$/.exec(path)
  if (run) {
    const runId = decode(run[1])
    if (runId) return { screen: 'run', runId }
  }
  if (resume) {
    const resumeId = decode(resume[1])
    if (resumeId) return { screen: 'import-review', resumeId, version: params.get('version') || undefined, quote }
  }
  if (path === 'resumes/source' && params.get('ref')) {
    return { screen: 'resume-source', reference: params.get('ref')!, factId: params.get('fact') || undefined, quote }
  }
  if (note) {
    const noteId = decode(note[1])
    if (noteId) return { screen: 'notes', noteId, quote }
  }
  if (chat || path === 'chat') {
    return { screen: 'chat', session: decode(chat?.[1]), message: params.get('message') || undefined }
  }
  if (path === 'settings/license') return { screen: 'settings', section: 'license' }
  return { screen: screens.find((name) => name === path) ?? 'runs' }
}

export function routeWithQuery(base: Route, params: Record<string, string | undefined>): Route {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value)
  const suffix = query.toString()
  return (suffix ? base + '?' + suffix : base) as Route
}

export function navigate(route: Route): void {
  window.location.hash = route
}

function subscribe(callback: () => void) {
  window.addEventListener('hashchange', callback)
  return () => window.removeEventListener('hashchange', callback)
}

export function useCurrentScreen(): CurrentScreen {
  const hash = useSyncExternalStore(subscribe, () => activeHash)
  return useMemo(() => readScreen(hash.slice(1)), [hash])
}
