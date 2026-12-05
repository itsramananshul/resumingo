import { useId, useState } from 'react'
import type { RequirementChoice, RunRequirement } from '../../../shared/run'
import { Button, Input, Spinner } from '../../components/ui'

export function RequirementCard({ requirements, busy, onSave, onEditing }: {
  requirements: RunRequirement[]
  busy: boolean
  onSave: (kind: RunRequirement['kind'], choice: RequirementChoice, value?: string) => Promise<boolean>
  onEditing: (kind: RunRequirement['kind'], editing: boolean) => void
}) {
  return <section aria-label="Job requirements" className="mt-3 space-y-2 rounded-md border border-border bg-panel px-3 py-2">
    <h2 className="text-sm font-semibold">Job requirements</h2>
    {requirements.map((item) => item.kind === 'work_authorization'
      ? <p key={item.kind} className="break-words text-sm text-muted">
        <strong className="text-foreground">Work authorization.</strong> This job asks for {item.posting} Check your eligibility before applying.
      </p>
      : <RequirementField key={item.kind} item={item} busy={busy} onSave={onSave} onEditing={onEditing} />)}
  </section>
}

function RequirementField({ item, busy, onSave, onEditing }: {
  item: RunRequirement
  busy: boolean
  onSave: (kind: RunRequirement['kind'], choice: RequirementChoice, value?: string) => Promise<boolean>
  onEditing: (kind: RunRequirement['kind'], editing: boolean) => void
}) {
  const id = useId()
  const [custom, setCustom] = useState(item.answer?.choice === 'custom')
  const [value, setValue] = useState(item.answer?.choice === 'custom' ? item.answer.value : '')
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  async function save(choice: RequirementChoice, value?: string) {
    setSaving(true)
    if (await onSave(item.kind, choice, value)) {
      setCustom(choice === 'custom')
      setDirty(false)
      onEditing(item.kind, false)
    }
    setSaving(false)
  }
  return <fieldset disabled={busy || saving} className="min-w-0 border-t border-border pt-2">
    <legend className="float-left w-full break-words pb-1 text-sm">
      This job asks for {item.posting}. Your resume says {item.current || 'nothing for this requirement'}.
    </legend>
    <div className="clear-both flex flex-wrap gap-x-4 gap-y-1">
      {(['job', 'keep', 'custom'] as const).map((choice) => <label key={choice} className="inline-flex min-h-8 cursor-pointer items-center gap-2 text-sm">
        <input type="radio" name={id} value={choice} checked={(custom ? 'custom' : item.answer?.choice) === choice}
          className="accent-accent focus-visible:outline-accent" onChange={() => {
            if (choice === 'custom') {
              setCustom(true)
              setDirty(true)
              onEditing(item.kind, true)
            } else void save(choice)
          }} />
        {choice === 'job' ? "Use the job's value (" + item.suggested + ')' : choice === 'keep' ? 'Keep mine' : 'Type another'}
      </label>)}
    </div>
    {custom && <form className="mt-1 flex flex-wrap items-end gap-2" onSubmit={(event) => {
      event.preventDefault()
      void save('custom', value)
    }}>
      <div>
        <label htmlFor={id + '-value'} className="block text-xs text-muted">{item.kind === 'gpa' ? 'GPA' : 'Graduation month and year'}</label>
        <Input id={id + '-value'} name={item.kind} value={value} onChange={(event) => {
          setValue(event.target.value)
          setDirty(true)
          onEditing(item.kind, true)
        }} autoComplete="off" required inputMode={item.kind === 'gpa' ? 'decimal' : 'text'} />
      </div>
      <Button type="submit" size="sm" disabled={!dirty || saving}>{saving && <Spinner />} Save answer</Button>
    </form>}
  </fieldset>
}
