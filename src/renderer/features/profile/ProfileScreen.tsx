import { useIpcQuery, useInvoke, errorMessage } from '../../lib/api'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  Archive, ArchiveRestore, BadgeCheck, BookOpen, GraduationCap, Library, Link2,
  Pencil, Plus, Search, UserRound
} from 'lucide-react'
import type { ProfileData } from '../../../shared/ipc'
import type { Fact } from '../../../shared/types'
import { Badge, Button, Card, CardSection, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, EmptyState, Input, Label, Skeleton, Spinner, Textarea } from '../../components/ui'
import { cn } from '../../lib/cn'
import { routeWithQuery, type Route } from '../../lib/router'
import { SettingField, type SaveSetting } from '../settings/SettingField'

const SOURCE_LABEL = {
  resume: 'Resume', brain_dump: 'Note', chat: 'Chat', seed: 'Seed', manual: 'Manual'
} as const

function sourceRoute(source: Fact['sources'][number], factId: string): Route | undefined {
  if (source.type === 'resume') return routeWithQuery('resumes/source', { ref: source.ref, quote: source.quote, fact: factId })
  if (source.type === 'brain_dump') return routeWithQuery(`notes/${encodeURIComponent(source.ref)}`, { quote: source.quote })
  if (source.type === 'chat') return routeWithQuery('chat', { message: source.ref })
}

export default function ProfileScreen() {
  const invoke = useInvoke()
  const { data, loading, error, refetch } = useIpcQuery('profile:get')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [newFactSection, setNewFactSection] = useState<string>()
  const addFactTrigger = useRef<HTMLButtonElement>(null)

  function openAddFact(trigger: HTMLButtonElement, section = '') {
    addFactTrigger.current = trigger
    setNewFactSection(section)
  }

  const profile = data as ProfileData | undefined

  const filteredFacts = useMemo(() => {
    const facts = profile?.facts ?? []
    const needle = query.trim().toLowerCase()
    if (!needle) return facts
    return facts.filter((fact) => fact.text.toLowerCase().includes(needle) || fact.section.toLowerCase().includes(needle))
  }, [profile, query])

  const mutate = async (target: string, after: string | null, summary: string, restore?: string): Promise<boolean> => {
    setBusy(target)
    setNotice('')
    try {
      const result = restore ? await invoke('profile:restoreFact', { id: restore }) :
        await invoke('edit:manual', { target, after, summary })
      if (!result.applied.length) throw new Error(result.rejectedAsInvalid.flatMap(({ reasons }) => reasons).join(' ') || 'The change could not be saved.')
      refetch()
      return true
    } catch (cause) {
      setNotice(errorMessage(cause))
      return false
    } finally {
      setBusy('')
    }
  }

  const saveIdentity: SaveSetting = async (target, after, summary) => {
    const result = await invoke('edit:manual', { target, after, summary })
    if (!result.applied.length) throw new Error(result.rejectedAsInvalid.flatMap(({ reasons }) => reasons).join(' ') || 'The change could not be saved.')
    refetch()
  }

  if (loading && !profile) return <div className="mx-auto max-w-[980px] space-y-4 px-8 py-8">{[0, 1, 2].map((index) => <Skeleton key={index} className="h-24" />)}</div>
  if (error || !profile) return <p role="alert" className="p-6 text-sm text-bad">{error ?? 'Profile could not be loaded.'}</p>

  const factsBySection = groupFacts(filteredFacts)
  const activeCount = profile.facts.filter((fact) => fact.status === 'active').length
  const archivedCount = profile.facts.length - activeCount

  return (
    <div className="mx-auto max-w-[980px] px-8 py-8 max-[800px]:px-5">
      <h1 className="text-[29px] font-semibold tracking-tight">Profile</h1>
      <p className="mt-1 text-sm text-muted">
        Facts come only from your resumes, notes and approved edits. Nothing here is hardcoded.
      </p>

      {notice && (
        <div role="alert" className="mt-4 rounded-md border border-bad/25 bg-bad/5 px-3 py-2 text-sm text-bad">{notice}</div>
      )}

      <IdentityCard profile={profile} save={saveIdentity} />

      {/* Skills board */}
      <section className="mt-6">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <BadgeCheck size={15} className="text-accent" aria-hidden="true" /> Skills
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <SkillColumn title="Verified" list="verified" skills={profile.skills.verified.map((entry) => entry.skill)} onMove={mutate} />
          <SkillColumn title="Comfortable" list="comfortable" skills={profile.skills.comfortable.map((entry) => entry.skill)} onMove={mutate} />
        </div>
      </section>

      {/* Soft skills */}
      {profile.skills.soft.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <UserRound size={15} className="text-accent" aria-hidden="true" /> Soft skills
          </h2>
          <Card>
            <ul className="divide-y divide-border/60">
              {profile.skills.soft.map((entry) => (
                <li key={entry.competency} className="flex items-start gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1 text-sm font-medium text-foreground">{entry.competency}</span>
                  <span className="flex flex-wrap justify-end gap-1">
                    {entry.evidence.map((item) => <Badge key={item} className="bg-subtle text-muted">{item}</Badge>)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      {/* Bullet library */}
      <section className="mt-6">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <Library size={15} className="text-accent" aria-hidden="true" /> Bullet library
          <span className="text-xs font-normal text-muted">{profile.bulletLibrary.length} approved bullets</span>
        </h2>
        <Card>
          {profile.bulletLibrary.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted">Approve a base resume to build the bullet library.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {profile.bulletLibrary.map((bullet, index) => (
                <li key={index} className="flex items-start gap-3 px-4 py-2.5">
                  <span className="min-w-0 flex-1 text-sm leading-relaxed text-foreground/90">{bullet.text.replace(/\*\*/g, '')}</span>
                  <span className="flex shrink-0 flex-wrap justify-end gap-1">
                    {bullet.facts.map((id) => <FactChip key={id} id={id} facts={profile.facts} />)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>

      {/* Facts */}
      <section className="mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <BookOpen size={15} className="text-accent" aria-hidden="true" /> Facts
            <span className="text-xs font-normal text-muted">{activeCount} active{archivedCount ? ' · ' + archivedCount + ' archived' : ''}</span>
          </h2>
          <div className="relative max-w-xs flex-1">
            <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} type="search" placeholder="Search facts…" aria-label="Search facts"
              className="h-9 w-full rounded-md border border-border bg-panel pl-9 pr-3 text-sm text-foreground placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent" />
          </div>
          <Button size="sm" onClick={(event) => openAddFact(event.currentTarget)}><Plus size={14} aria-hidden /> Add fact</Button>
        </div>

        {filteredFacts.length === 0 ? (
          <Card><EmptyState icon={BookOpen} title="No facts" description={query.trim() ? 'Try a different search.' : 'Add a fact, import a resume, or seed the profile.'} /></Card>
        ) : (
          <div className="space-y-4">
            {Object.entries(factsBySection).map(([section, facts]) => (
              <section key={section}>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{section}</h3>
                  <Button variant="ghost" size="sm" aria-label={'Add fact to ' + section}
                    onClick={(event) => openAddFact(event.currentTarget, section)}><Plus size={13} aria-hidden /> Add fact</Button>
                </div>
                <Card>
                  <ul className="divide-y divide-border/60">
                    {facts.map((fact) => (
                      <FactRow key={fact.id} fact={fact}
                        busy={busy === 'fact:' + fact.id}
                        onEdit={(text) => mutate('fact:' + fact.id, text, 'Edit fact ' + fact.id)}
                        onArchive={() => void mutate('fact:' + fact.id, null, 'Archive fact ' + fact.id,
                          fact.status === 'archived' ? fact.id : undefined)} />
                    ))}
                  </ul>
                </Card>
              </section>
            ))}
          </div>
        )}
      </section>
      {newFactSection !== undefined && <AddFactDialog initialSection={newFactSection}
        returnFocus={() => addFactTrigger.current?.focus()}
        close={() => setNewFactSection(undefined)} onSaved={refetch} />}
    </div>
  )
}

function AddFactDialog({ initialSection, close, onSaved, returnFocus }: {
  initialSection: string; close: () => void; onSaved: () => void; returnFocus: () => void
}) {
  const invoke = useInvoke('edit:manual')
  const id = useId()
  const sectionInput = useRef<HTMLInputElement>(null)
  const textInput = useRef<HTMLTextAreaElement>(null)
  const resultMessage = useRef<HTMLDivElement>(null)
  const [section, setSection] = useState(initialSection)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const sectionMissing = attempted && !section.trim()
  const textMissing = attempted && !text.trim()

  useEffect(() => { if (errors.length) resultMessage.current?.focus() }, [errors])

  async function save() {
    if (busy) return
    setAttempted(true)
    setErrors([])
    const fact = { section: section.trim(), text: text.trim() }
    if (!fact.section || !fact.text) {
      const firstMissing = !fact.section ? sectionInput : textInput
      firstMissing.current?.focus()
      return
    }
    setBusy(true)
    try {
      const result = await invoke({ target: 'fact:new', after: fact.text, fact })
      if (result.applied.length) { onSaved(); close(); return }
      const reasons = result.rejectedAsInvalid.flatMap(({ reasons }) => reasons)
      setErrors(reasons.length ? reasons : ['The fact could not be saved.'])
    } catch (cause) {
      setErrors([errorMessage(cause)])
    } finally { setBusy(false) }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) close() }}>
    <DialogContent onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus() }}
      onOpenAutoFocus={(event) => { event.preventDefault(); (initialSection ? textInput : sectionInput).current?.focus() }}>
      <DialogHeader><DialogTitle>Add fact</DialogTitle><DialogDescription>Save a fact to your profile.</DialogDescription></DialogHeader>
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void save() }}>
        <div className="space-y-1.5">
          <Label htmlFor={id + '-section'}>Section</Label>
          <Input ref={sectionInput} id={id + '-section'} name="fact-section" value={section} readOnly={busy}
            aria-invalid={sectionMissing || undefined} aria-describedby={sectionMissing ? id + '-section-error' : undefined}
            onChange={(event) => setSection(event.target.value)} />
          {sectionMissing && <p id={id + '-section-error'} className="text-xs text-bad">Enter a section.</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id + '-text'}>Fact text</Label>
          <Textarea ref={textInput} id={id + '-text'} name="fact-text" value={text} readOnly={busy} rows={3}
            aria-invalid={textMissing || undefined} aria-describedby={textMissing ? id + '-text-error' : undefined}
            onChange={(event) => setText(event.target.value)} onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }} />
          {textMissing && <p id={id + '-text-error'} className="text-xs text-bad">Enter the fact text.</p>}
        </div>
        <div ref={resultMessage} tabIndex={errors.length ? -1 : undefined} aria-live="polite" className="space-y-1 break-words text-xs text-bad">
          {errors.map((error, index) => <p key={index}>{error}</p>)}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy && <Spinner />} Save fact</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

function IdentityCard({ profile, save }: { profile: ProfileData; save: SaveSetting }) {
  const identity = profile.identity
  const [editing, setEditing] = useState(false)
  const fields: [string, string, string | undefined][] = [
    ['Name', 'name', identity.name],
    ['School', 'education.school', identity.education.school],
    ['Degree', 'education.degree', identity.education.degree],
    ['GPA', 'education.gpa', identity.education.gpa],
    ['Graduation', 'education.graduation', identity.education.graduation],
    ['Email', 'contact.email', identity.contact?.email],
    ['Phone', 'contact.phone', identity.contact?.phone],
    ...identity.roles.flatMap(({ org, title, dates }, index): [string, string, string][] => [
      [org + ' title', 'roles[' + index + '].title', title],
      [org + ' dates', 'roles[' + index + '].dates', dates]
    ])
  ]
  return (
    <Card className="mt-5">
      <CardSection>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <span className="grid size-10 place-items-center rounded-lg bg-accent/10 text-accent">
            <GraduationCap size={18} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-semibold">{identity.name}</h2>
            <p className="text-sm text-muted">
              {identity.education.degree} · {identity.education.school} · GPA {identity.education.gpa} · {identity.education.graduation}
            </p>
          </div>
          {identity.contact && (
            <div className="text-sm text-muted">
              {identity.contact.email && <p>{identity.contact.email}</p>}
              {identity.contact.phone && <p>{identity.contact.phone}</p>}
            </div>
          )}
          <Button className="ml-auto" variant="outline" size="sm" aria-expanded={editing}
            onClick={() => setEditing((value) => !value)}>{editing ? 'Close identity editor' : 'Edit identity'}</Button>
        </div>
      </CardSection>
      {editing && <CardSection className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fields.map(([label, field, value]) => <SettingField key={field} label={label} target={'identity.' + field}
          value={value ?? ''} save={save} serialize={String} />)}
      </CardSection>}
      {identity.roles.length > 0 && (
        <CardSection>
          <p className="mb-2 text-xs font-medium text-muted">Roles</p>
          <ul className="space-y-1">
            {identity.roles.map((role, index) => (
              <li key={index} className="flex flex-wrap items-baseline gap-x-3 text-sm">
                <span className="font-medium text-foreground">{role.org}</span>
                <span className="text-foreground/85">{role.title}</span>
                <span className="tabular-nums text-muted">{role.dates}</span>
              </li>
            ))}
          </ul>
        </CardSection>
      )}
    </Card>
  )
}

function FactRow({ fact, busy, onEdit, onArchive }: {
  fact: Fact; busy: boolean; onEdit: (text: string) => Promise<boolean>; onArchive: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(fact.text)
  const archived = fact.status === 'archived'

  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          {editing ? (
            <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={2} autoFocus aria-label={'Edit ' + fact.id}
              className="w-full rounded border border-accent/40 bg-canvas px-2.5 py-1.5 text-sm text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" />
          ) : (
            <p className={cn('text-sm leading-relaxed', archived ? 'text-muted line-through' : 'text-foreground/90')}>{fact.text}</p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-muted">{fact.id}</span>
            {fact.numbers.map((number) => <span key={number} className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted">{number}</span>)}
            {fact.sources.map((source, index) => {
              const route = sourceRoute(source, fact.id)
              const label = <><Link2 size={10} className="shrink-0" aria-hidden />
                <span className="break-all">{SOURCE_LABEL[source.type]} · {source.ref}</span></>
              const classes = 'inline-flex min-h-6 max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-[10px]'
              return route ? <a key={index} href={'#' + route} title={source.quote}
                className={cn(classes, 'bg-accent/10 text-accent hover:bg-accent/20 hover:underline')}>{label}</a> :
                <span key={index} title={source.quote} className={cn(classes, 'bg-subtle text-muted')}>{label}</span>
            })}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {editing ? (
            <>
              <button type="button" disabled={busy}
                onClick={() => {
                  const text = draft.trim()
                  if (text === fact.text) setEditing(false)
                  else if (text) void onEdit(text).then((saved) => { if (saved) setEditing(false) })
                }}
                className="inline-flex min-h-7 items-center gap-1 rounded-md bg-accent px-2 text-xs font-medium text-canvas hover:bg-accent/90 disabled:opacity-50">
                {busy ? <Spinner /> : 'Save'}
              </button>
              <button type="button" disabled={busy} onClick={() => setEditing(false)} className="rounded-md px-2 py-1 text-xs text-muted hover:text-foreground">Cancel</button>
            </>
          ) : (
            <>
              <button type="button" disabled={archived} title={archived ? 'Restore this fact before editing it.' : undefined}
                onClick={() => { setDraft(fact.text); setEditing(true) }} aria-label={'Edit fact ' + fact.id}
                className="grid size-7 place-items-center rounded-md text-muted hover:bg-subtle hover:text-foreground disabled:opacity-50">
                <Pencil size={14} aria-hidden="true" />
              </button>
              <button type="button" disabled={busy} onClick={onArchive} aria-label={archived ? 'Restore fact ' + fact.id : 'Archive fact ' + fact.id}
                className="grid size-7 place-items-center rounded-md text-muted hover:bg-subtle hover:text-foreground disabled:opacity-50">
                {archived ? <ArchiveRestore size={14} aria-hidden="true" /> : <Archive size={14} aria-hidden="true" />}
              </button>
            </>
          )}
        </div>
      </div>
    </li>
  )
}

function SkillColumn({ title, list, skills, onMove }: {
  title: string; list: 'verified' | 'comfortable'; skills: string[]
  onMove: (target: string, after: string | null, summary: string) => void
}) {
  const [over, setOver] = useState(false)
  return (
    <Card
      onDragOver={(event) => { event.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        const name = event.dataTransfer.getData('text/skill')
        if (name) onMove('skill:' + name, list, 'Move ' + name + ' to ' + list)
      }}
      className={cn(over && 'ring-2 ring-accent/50')}
    >
      <div className="flex items-center justify-between border-b border-border/70 px-3 py-2">
        <span className="text-xs font-semibold text-foreground">{title}</span>
        <span className="text-[11px] tabular-nums text-muted">{skills.length}</span>
      </div>
      <div className="flex min-h-16 flex-wrap gap-1.5 p-2">
        {skills.length === 0 ? <p className="w-full px-1 py-2 text-center text-xs text-muted">Empty</p> :
          skills.map((skill) => (
            <span key={skill} draggable
              onDragStart={(event) => event.dataTransfer.setData('text/skill', skill)}
              className="cursor-grab rounded-md border border-border bg-subtle px-2 py-1 text-xs text-foreground/90">
              {skill}
            </span>
          ))}
      </div>
    </Card>
  )
}

function FactChip({ id, facts }: { id: string; facts: Fact[] }) {
  const fact = facts.find((entry) => entry.id === id)
  return (
    <span title={fact?.text ?? id} className="rounded border border-border bg-subtle px-1 py-0.5 font-mono text-[10px] text-muted">{id}</span>
  )
}

function groupFacts(facts: Fact[]): Record<string, Fact[]> {
  const groups: Record<string, Fact[]> = Object.create(null)
  for (const fact of facts) (groups[fact.section] ??= []).push(fact)
  for (const key of Object.keys(groups)) groups[key].sort((left, right) => left.id.localeCompare(right.id))
  return groups
}
