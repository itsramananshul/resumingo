import { join } from 'node:path'
import type { Settings } from '../../shared/types'
import { readJson, readJsonIfExists, writeJsonAtomic } from './storage'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function mergeDefaults(defaults: unknown, saved: unknown): unknown {
  if (saved === undefined) return defaults
  if (!isRecord(defaults) || !isRecord(saved)) return saved
  return Object.fromEntries(
    [...new Set([...Object.keys(saved), ...Object.keys(defaults)])].map((key) => [
      key,
      mergeDefaults(Object.hasOwn(defaults, key) ? defaults[key] : undefined,
        Object.hasOwn(saved, key) ? saved[key] : undefined)
    ])
  )
}

function mergeSettings(defaults: Settings, saved: unknown): Settings {
  const merged = mergeDefaults(defaults, saved) as Settings
  const debate: unknown = merged.debate
  if (isRecord(debate)) {
    if (!isValidMaxRounds(debate.max_rounds)) debate.max_rounds = defaults.debate.max_rounds
    delete debate.stop_when
    delete debate.on_deadlock
  }
  return merged
}

export function isValidMaxRounds(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function loadDefaultSettings(packageDir: string): Promise<Settings> {
  return readJson<Settings>(join(packageDir, 'config', 'settings.example.json'))
}

export async function loadSettings(workspaceDir: string, packageDir: string): Promise<Settings> {
  const [defaults, saved] = await Promise.all([
    loadDefaultSettings(packageDir),
    readJsonIfExists<Partial<Settings>>(join(workspaceDir, 'settings.json'))
  ])
  if (saved !== undefined && !isRecord(saved)) throw new Error('settings.json must contain an object.')
  const merged = mergeSettings(defaults, saved)
  if (!['own_facts', 'loose', 'none', 'strict'].includes(merged.resume.strictness ?? '')) merged.resume.strictness = 'own_facts'
  return merged
}

// History-backed manual edits require the keys to exist in the saved file.
export async function initializeTailoringSettings(workspaceDir: string, packageDir: string): Promise<void> {
  const file = join(workspaceDir, 'settings.json')
  const [saved, defaults] = await Promise.all([readJsonIfExists<Partial<Settings>>(file), loadDefaultSettings(packageDir)])
  if (!isRecord(saved)) return
  const merged = mergeSettings(defaults, saved)
  if (JSON.stringify(merged) !== JSON.stringify(saved)) await writeJsonAtomic(file, merged)
}
