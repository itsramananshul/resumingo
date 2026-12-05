import { useEffect, useId, useState } from 'react'
import { Button, Input, Label, Spinner, Switch } from '../../components/ui'
import { errorMessage } from '../../lib/api'
import { useUnsavedChanges } from '../../lib/router'

export type SettingValue = string | number | boolean
export type SaveSetting = (target: string, after: string | null, summary: string) => Promise<void>

export function SettingField({ label, target, value, type = 'text', choices, min, max, step, placeholder, save, serialize = JSON.stringify }:
  { label: string; target: string; value: SettingValue; type?: 'text' | 'number' | 'switch'; choices?: { value: string; label: string }[];
    min?: number; max?: number; step?: number | 'any'; placeholder?: string; save: SaveSetting; serialize?: (value: SettingValue) => string }) {
  const id = useId()
  const [draft, setDraft] = useState(String(value))
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const dirty = draft !== String(value)
  useUnsavedChanges(dirty || saving)
  useEffect(() => { setDraft(String(value)) }, [value])

  async function submit() {
    if (!dirty || saving) return
    setError('')
    if (type === 'number' && (!draft.trim() || !Number.isFinite(Number(draft)) || (min !== undefined && Number(draft) < min))) {
      setError(min === undefined ? 'Enter a number.' : 'Enter a number of at least ' + min + '.')
      return
    }
    if (type === 'number' && max !== undefined && Number(draft) > max) {
      setError('Enter a number of at most ' + max + '.')
      return
    }
    const next = type === 'number' ? Number(draft) : type === 'switch' ? draft === 'true' : draft.trim()
    if (next === value) { setDraft(String(value)); return }
    setSaving(true)
    try { await save(target, serialize(next), 'Edit ' + label) }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setSaving(false) }
  }

  return <form className="min-w-0 space-y-1.5" onSubmit={(event) => { event.preventDefault(); void submit() }}>
    <Label htmlFor={id} className="text-xs">{label}</Label>
    <div className="flex min-w-0 items-center gap-2">
      {type === 'switch' ? <div className="flex min-h-9 flex-1 items-center gap-2">
        <Switch id={id} name={target} aria-describedby={error ? id + '-error' : undefined} checked={draft === 'true'}
          disabled={saving} onCheckedChange={(next) => setDraft(String(next))} />
        <span className="text-xs text-muted">{draft === 'true' ? 'On' : 'Off'}</span>
      </div> : choices ? <select id={id} name={target} className="h-9 min-w-0 flex-1 rounded-md border border-border px-2 text-sm"
        value={draft} disabled={saving} onChange={(event) => setDraft(event.target.value)}>
        {!choices.some((choice) => choice.value === draft) && <option value={draft}>{draft || 'Default'}</option>}
        {choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
      </select> : <Input id={id} name={target} type={type} min={min} max={max} step={step ?? (type === 'number' ? 'any' : undefined)}
        aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined} spellCheck={false}
        placeholder={placeholder} value={draft} disabled={saving} onChange={(event) => setDraft(event.target.value)} />}
      <Button type="submit" size="sm" variant="outline" disabled={saving || !dirty}>{saving && <Spinner />} Save</Button>
    </div>
    {error && <p id={id + '-error'} role="alert" className="break-words text-xs text-bad">{error}</p>}
  </form>
}
