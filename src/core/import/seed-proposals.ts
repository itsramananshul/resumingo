import { basename, join } from 'node:path'
import type { Identity, Proposal, Skill, Skills } from '../../shared/types'
import { ProposalStore, type ProposalInput } from '../proposals'
import type { Workspace } from '../workspace'
import { writeAtomic } from '../workspace/storage'
import { loadSeed, seedOriginRef } from './seed'

function candidate(fields: Pick<Proposal, 'action' | 'target' | 'before' | 'after' | 'summary'>): ProposalInput {
  return { ...fields, fact: null, reason: 'From the supplied seed profile.', confidence: 'high', questions: [] }
}

export function identityCandidates(current: Identity, next: Identity, quote: (value: string) => string = (value) => value,
  reason = 'From the uploaded resume.'): ProposalInput[] {
  const proposals: ProposalInput[] = []
  const push = (target: string, label: string, before: string, after: string, source: string): void => {
    if (!after || before === after) return
    proposals.push({
      ...candidate({ action: 'update_identity', target, before: before || null, after, summary: 'Update ' + label }),
      reason, sourceQuote: quote(source)
    })
  }
  push('identity.name', 'name', current.name, next.name, next.name)
  for (const field of ['school', 'degree', 'gpa', 'graduation'] as const) {
    push('identity.education.' + field, field === 'gpa' ? 'GPA' : field,
      current.education[field], next.education[field], next.education[field])
  }
  for (const field of ['email', 'phone'] as const) {
    push('identity.contact.' + field, field, current.contact?.[field] ?? '', next.contact?.[field] ?? '', next.contact?.[field] ?? '')
  }

  const reserved = new Set<number>()
  const matches = next.roles.map(({ org, title, dates }) => {
    const same = ({ org: previousOrg, title: previousTitle, dates: previousDates }: Identity['roles'][number]) =>
      previousOrg === org && previousTitle === title && previousDates === dates
    const index = current.roles.findIndex((role, position) => !reserved.has(position) && same(role))
    if (index >= 0) reserved.add(index)
    return index
  })
  const findUnique = (predicate: (role: Identity['roles'][number]) => boolean): number => {
    const indexes = current.roles.flatMap((role, index) =>
      !reserved.has(index) && predicate(role) ? [index] : [])
    return indexes.length === 1 ? indexes[0] : -1
  }
  for (let index = 0; index < next.roles.length; index += 1) {
    const role = next.roles[index]
    if (matches[index] !== -1) continue
    let previousIndex = findUnique(({ org, title }) => org === role.org && title === role.title)
    if (previousIndex < 0) previousIndex = findUnique(({ org, dates }) => org === role.org && dates === role.dates)
    if (previousIndex < 0) previousIndex = findUnique(({ org }) => org === role.org)
    if (previousIndex < 0) {
      proposals.push({
        ...candidate({ action: 'update_identity', target: 'identity.roles', before: null, after: JSON.stringify(role),
          summary: 'Add role at ' + role.org }),
        reason, sourceQuote: quote(role.org + '\n' + role.title + '\n' + role.dates)
      })
    } else {
      reserved.add(previousIndex)
      const prior = current.roles[previousIndex]
      const prefix = 'identity.roles[' + previousIndex + '].'
      push(prefix + 'title', 'title at ' + role.org, prior.title, role.title, role.title)
      push(prefix + 'dates', 'dates at ' + role.org, prior.dates, role.dates, role.dates)
    }
  }
  return proposals
}

function nameOf(entry: Skill | Skills['soft'][number] | string): string {
  return typeof entry === 'string' ? entry : 'skill' in entry ? entry.skill : entry.competency
}

async function seedImportInputs(workspace: Workspace, sourceDirectory?: string): Promise<ProposalInput[]> {
  const [seed, profile, identity, skills] = await Promise.all([
    loadSeed(workspace.packageDir, undefined, sourceDirectory),
    workspace.read('profile/profile.json'), workspace.read('profile/identity.json'), workspace.read('profile/skills.json')
  ])
  const inputs: ProposalInput[] = []
  const factIds = new Set(profile.facts.map(({ id }) => id))
  const reservedIds = new Set([...factIds, ...seed.facts.map(({ id }) => id)])
  const remappedIds = new Map<string, string>()
  for (const fact of seed.facts) {
    let id = fact.id
    if (sourceDirectory) {
      if (remappedIds.has(id)) continue
      const sameFact = profile.facts.find(({ section, text }) => section === fact.section && text === fact.text)
      if (sameFact) {
        remappedIds.set(fact.id, sameFact.id)
        continue
      }
      if (factIds.has(id)) {
        const prefix = id.replace(/\d+$/, '')
        let index = 1
        while (reservedIds.has(prefix + index)) index++
        id = prefix + index
        reservedIds.add(id)
      }
      remappedIds.set(fact.id, id)
    } else if (factIds.has(id)) continue
    factIds.add(id)
    inputs.push({
      ...candidate({ action: 'add_fact', target: 'fact:' + id, before: null, after: fact.text,
        summary: 'Add ' + id + ' from ' + fact.section }),
      fact: { id_suggestion: id, section: fact.section, text: fact.text, numbers: fact.numbers,
        source: { ...fact.sources[0], quote: fact.text } }
    })
  }
  inputs.push(...identityCandidates(identity, seed.identity, (value) => value, 'From the supplied seed identity.'))
  const inventory = new Set([...skills.verified, ...skills.comfortable].map((entry) =>
    nameOf(entry).toLowerCase()))
  const soft = new Set(skills.soft.map((entry) => nameOf(entry).toLowerCase()))
  for (const list of ['verified', 'comfortable', 'soft'] as const) {
    const known = list === 'soft' ? soft : inventory
    for (const entry of seed.skills[list]) {
      const name = nameOf(entry)
      if (known.has(name.toLowerCase())) continue
      known.add(name.toLowerCase())
      const skill = typeof entry === 'string' || !sourceDirectory ? entry : {
        ...entry, evidence: entry.evidence.map((id) => remappedIds.get(id) ?? id)
      }
      inputs.push(candidate({ action: 'add_skill', target: 'skills.' + list, before: null,
        after: JSON.stringify(skill), summary: 'Add ' + name + ' to ' + list.replace('_', ' ') }))
    }
  }
  if (seed.source && inputs.some(({ action }) => action === 'add_fact')) {
    await writeAtomic(join(workspace.directory, seed.source.ref), seed.source.markdown)
  }
  return inputs
}

export async function proposeSeedImport(workspace: Workspace, proposals = new ProposalStore(workspace), sourceDirectory?: string) {
  return proposals.addProposals({ type: 'seed', ref: seedOriginRef(sourceDirectory) }, await seedImportInputs(workspace, sourceDirectory))
}

export function importSeed(workspace: Workspace, proposals: ProposalStore, sourceDirectory?: string) {
  return proposals.applyImport({ type: 'seed', ref: seedOriginRef(sourceDirectory) },
    sourceDirectory ? basename(sourceDirectory) : 'sample profile', () => seedImportInputs(workspace, sourceDirectory))
}
