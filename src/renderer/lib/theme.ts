import { useSyncExternalStore } from 'react'

type Theme = 'dark' | 'light'
const storageKey = 'resume-tailor-theme'
let theme: Theme = localStorage.getItem(storageKey) === 'light' ? 'light' : 'dark'
const listeners = new Set<() => void>()

function applyTheme() {
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f7f8fc' : '#121317')
}
applyTheme()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useTheme() {
  return useSyncExternalStore(subscribe, () => theme)
}

export function toggleTheme() {
  theme = theme === 'light' ? 'dark' : 'light'
  localStorage.setItem(storageKey, theme)
  applyTheme()
  listeners.forEach((listener) => listener())
}
