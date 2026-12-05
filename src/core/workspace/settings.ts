import { join } from 'node:path'
import type { Settings } from '../../shared/types'
import { readJson, readJsonIfExists } from './storage'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function mergeDefaults(defaults: unknown, saved: unknown): unknown {
  if (saved === undefined) return defaults
  if (!isRecord(defaults) || !isRecord(saved)) return saved
  return Object.fromEntries(
    [...new Set([...Object.keys(defaults), ...Object.keys(saved)])].map((key) => [
      key,
      mergeDefaults(Object.hasOwn(defaults, key) ? defaults[key] : undefined,
        Object.hasOwn(saved, key) ? saved[key] : undefined)
    ])
  )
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
  return mergeDefaults(defaults, saved) as Settings
}
