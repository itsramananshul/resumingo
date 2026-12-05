import { useState } from 'react'
import type { RunState } from '../../../shared/run'
import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger, Input, Spinner
} from '../../components/ui'
import { errorMessage, useInvoke } from '../../lib/api'
import { useUnsavedChanges } from '../../lib/router'

const profileHelp = "Your profile stays the same. Only this run's resume and exports use this date. You are responsible for it being accurate."
const pendingHelp = "Filled from the posting's graduation window after Analyze"

export function GraduationOverrideOption({ enabled, onChange, pending }: {
  enabled: boolean; onChange: (enabled: boolean) => void; pending: boolean
}) {
  return (
    <>
      <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" name="graduation-override" checked={enabled}
          onChange={(event) => onChange(event.target.checked)} className="size-4 shrink-0 accent-accent" />
        Use the posting's graduation window on this run's resume
      </label>
      {pending && enabled && <p className="text-xs text-muted">{pendingHelp}</p>}
    </>
  )
}

export function GraduationOverrideHelp() {
  return <p className="text-xs text-muted">{profileHelp}</p>
}

export function GraduationOverrideControl({ state, disabled, onSave }: {
  state: RunState; disabled: boolean; onSave: (state: RunState) => void
}) {
  const invoke = useInvoke()
  const [open, setOpen] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const option = state.options.graduationOverride
  const initialValue = option?.value ?? state.baselineBody?.education.date ?? ''
  const changed = enabled !== (option?.enabled ?? false) || value.trim() !== initialValue
  const pending = !state.job
  useUnsavedChanges(open && changed)

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (saving || (!next && changed && !window.confirm('Discard the unsaved graduation date change?'))) return
      if (next) {
        setEnabled(option?.enabled ?? false)
        setValue(initialValue)
        setError('')
      }
      setOpen(next)
    }}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={disabled}>Graduation date</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Graduation date for this run</DialogTitle>
          <DialogDescription>{profileHelp}</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={async (event) => {
          event.preventDefault()
          if (saving) return
          setSaving(true)
          setError('')
          try {
            const updated = await invoke('runs:setGraduationOverride', { id: state.id, enabled, value: value.trim() || null })
            onSave(updated)
            setOpen(false)
          } catch (cause) {
            setError(errorMessage(cause))
          } finally {
            setSaving(false)
          }
        }}>
          <GraduationOverrideOption enabled={enabled} onChange={setEnabled} pending={pending} />
          {!pending && (
            <div className="space-y-1">
              <label htmlFor="run-graduation-date" className="block text-sm font-medium">Date on the resume</label>
              <Input id="run-graduation-date" name="graduation-date" autoComplete="off" value={enabled ? value : state.graduationOverride?.profile ?? state.baselineBody?.education.date ?? ''}
                onChange={(event) => setValue(event.target.value)} disabled={!enabled || saving}
                placeholder="Expected May 2028…" className="max-sm:text-base" />
            </div>
          )}
          {error && <p role="alert" className="break-words text-sm text-bad">{error}</p>}
          <DialogFooter>
            <Button type="submit" disabled={saving || !changed}>{saving && <Spinner />} Save graduation date</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
