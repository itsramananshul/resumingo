import { join } from 'node:path'
import type { BulletDiff, RunState } from '../../shared/run'
import type { ResumeBody, ResumeBullet } from '../../shared/types'
import { readBaseSelection, remapImportedBody, versionPath, type StoredResumeImport } from '../import/base'
import { ProposalStore } from '../proposals'
import { approvedSkillMatcher } from '../lint'
import { bodyBullets } from '../resume/body-paths'
import type { Workspace } from '../workspace'
import { readJson, readJsonIfExists } from '../workspace/storage'

export function bulletAt(body: ResumeBody, path: string): ResumeBullet | undefined {
  if (path === 'summary') return body.summary ?? undefined
  const match = /^(education|experience\[(\d+)\]|projects\[(\d+)\])\.bullets\[(\d+)\]$/.exec(path)
  if (!match) return undefined
  const [, owner, experience, project, index] = match
  const entry = owner === 'education' ? body.education : experience === undefined
    ? body.projects[Number(project)] : body.experience[Number(experience)]
  return entry?.bullets[Number(index)]
}

export function withPins(candidate: ResumeBody, state: RunState, beforeCall?: ResumeBody): ResumeBody {
  const body = structuredClone(candidate)
  if (!state.body) return body
  const paths = new Set(state.pinned)
  if (beforeCall) {
    for (const { where, text, facts } of locatedBullets(state.body)) {
      const previous = bulletAt(beforeCall, where)
      if (previous && (text !== previous.text || JSON.stringify(facts) !== JSON.stringify(previous.facts))) paths.add(where)
    }
  }
  for (const path of paths) {
    const source = bulletAt(state.body, path)
    if (!source) continue
    if (path === 'summary') {
      body.summary = structuredClone(source)
      continue
    }
    const target = bulletAt(body, path)
    if (target) {
      const moved = bodyBullets(body).find(({ where, text }) => where !== path && text === source.text && !paths.has(where))
      if (moved && target.text !== source.text) Object.assign(bulletAt(body, moved.where)!, structuredClone(target))
      Object.assign(target, structuredClone(source))
      continue
    }
    // Restore the minimum of the previous entry needed to preserve the pinned path.
    const [owner, index] = path.split('.bullets[')
    const end = Number(index.slice(0, -1)) + 1
    if (owner === 'education') {
      body.education.bullets.push(...structuredClone(state.body.education.bullets.slice(body.education.bullets.length, end)))
      continue
    }
    const match = /^(experience|projects)\[(\d+)\]$/.exec(owner)!
    const group = match[1] as 'experience' | 'projects'
    const position = Number(match[2])
    if (group === 'experience') body.experience.push(...structuredClone(state.body.experience.slice(body.experience.length, position + 1)))
    else body.projects.push(...structuredClone(state.body.projects.slice(body.projects.length, position + 1)))
    const bullets = body[group][position].bullets
    bullets.splice(Math.min(bullets.length, end - 1), Math.max(0, bullets.length - end + 1),
      ...structuredClone(state.body[group][position].bullets.slice(Math.min(bullets.length, end - 1), end)))
  }
  return body
}

export function preserveUnreportedFacts(before: ResumeBody, candidate: ResumeBody, removed: Set<string>): ResumeBody {
  const body = structuredClone(candidate)
  const included = new Set([...(body.summary?.facts ?? []), ...bodyBullets(body).flatMap(({ facts }) => facts)])
  const needed = ({ facts }: ResumeBullet) => facts.some((id) => !included.has(id) && !removed.has(id))
  function restore(original: ResumeBullet[], revised: ResumeBullet[]): void {
    for (const bullet of original.filter(needed)) {
      const match = revised.findIndex(({ facts }) => facts.some((id) => bullet.facts.includes(id)))
      if (match < 0) revised.push(structuredClone(bullet))
      else revised[match] = structuredClone(bullet)
    }
  }
  if (before.summary && needed(before.summary)) body.summary = structuredClone(before.summary)
  restore(before.education.bullets, body.education.bullets)
  for (const entry of before.experience) {
    const revised = body.experience.find(({ org, title }) => org === entry.org && title === entry.title)
    if (revised) restore(entry.bullets, revised.bullets)
    else if (entry.bullets.some(needed)) body.experience.push(structuredClone(entry))
  }
  for (const entry of before.projects) {
    const revised = body.projects.find(({ name }) => name === entry.name)
    if (revised) restore(entry.bullets, revised.bullets)
    else if (entry.bullets.some(needed)) body.projects.push(structuredClone(entry))
  }
  return body
}

export async function loadBaseline(workspace: Workspace, warnings: string[] = []): Promise<ResumeBody> {
  const [selection, identity, library, profile] = await Promise.all([
    readBaseSelection(workspace), workspace.read('profile/identity.json'), workspace.read('profile/bullet_library.json'),
    workspace.read('profile/profile.json')
  ])
  const active = new Set(profile.facts.filter(({ status }) => status === 'active').map(({ id }) => id))
  let body: ResumeBody
  if (selection) {
    const relative = versionPath(selection.id, selection.version)
    const directory = join(workspace.directory, relative)
    const stored = await readJsonIfExists<ResumeBody>(join(directory, 'base_body.json'))
    if (stored) body = stored
    else {
      const [imported, history] = await Promise.all([
        readJson<StoredResumeImport>(join(directory, 'import.json')),
        new ProposalStore(workspace).listHistory(Infinity)
      ])
      const remap = new Map<string, string>()
      for (const record of history.reverse()) {
        const actual = record.appliedDiff?.factId
        if (record.origin.type === 'import' && record.origin.ref === relative && record.fact && actual &&
            (record.status === 'approved' || record.status === 'edited_and_approved')) {
          remap.set(record.fact.id_suggestion, actual)
        }
      }
      body = remapImportedBody(imported, remap)
    }
  } else body = await loadLibraryBody(workspace, library)

  const keep = (bullet: ResumeBullet, where: string) => {
    bullet.facts = bullet.facts.filter((id) => active.has(id))
    if (bullet.facts.length) return true
    warnings.push('Omitted base bullet at ' + where + ' because it has no active approved facts.')
    return false
  }
  if (body.summary && !keep(body.summary, 'summary')) body.summary = null
  const prune = (entry: { bullets: ResumeBullet[] }, where: string) => {
    entry.bullets = entry.bullets.filter((bullet, index) => keep(bullet, where + '.bullets[' + index + ']'))
  }
  prune(body.education, 'education')
  body.experience.forEach((entry, index) => prune(entry, 'experience[' + index + ']'))
  body.projects.forEach((entry, index) => prune(entry, 'projects[' + index + ']'))
  if (!selection && !bodyBullets(body).length && !body.summary) {
    throw new Error('No approved bullets could be placed in the base template. Select an approved base resume.')
  }

  if (identity.education.school) body.education.school = identity.education.school
  if (identity.education.graduation) body.education.date = identity.education.graduation
  if (identity.education.degree) body.education.degree_line = identity.education.degree +
    (identity.education.gpa ? ' | GPA: ' + identity.education.gpa : '')
  for (const entry of body.experience) {
    const roles = identity.roles.filter(({ org }) => org === entry.org)
    const role = roles.find(({ title, dates }) => title === entry.title && dates === entry.dates) ??
      roles.find(({ title }) => title === entry.title) ?? roles.find(({ dates }) => dates === entry.dates) ??
      (roles.length === 1 ? roles[0] : undefined)
    if (role) Object.assign(entry, role)
  }
  return body
}

async function loadLibraryBody(workspace: Workspace, library: ResumeBullet[]): Promise<ResumeBody> {
  if (!library.length) throw new Error('Approve the seed profile or select an approved base resume before analyzing a job.')
  // The seed library stores bullets as a flat list. Use the bundled source only to locate them.
  const body = await readJson<ResumeBody>(join(workspace.packageDir, 'templates', 'body_baseline.json'))
  const skills = await workspace.read('profile/skills.json')
  const available = [...library]
  const approved = (bullets: ResumeBullet[]): ResumeBullet[] => bullets.flatMap(({ text, facts }) => {
    const match = available.find((candidate) => candidate.text === text) ??
      available.find((candidate) => candidate.facts.some((id) => facts.includes(id)))
    return match ? available.splice(available.indexOf(match), 1) : []
  })
  body.summary = approved(body.summary ? [body.summary] : [])[0] ?? null
  body.education.bullets = approved(body.education.bullets)
  body.experience = body.experience.map((entry) => ({ ...entry, bullets: approved(entry.bullets) })).filter(({ bullets }) => bullets.length)
  body.projects = body.projects.map((entry) => ({ ...entry, bullets: approved(entry.bullets) })).filter(({ bullets }) => bullets.length)
  body.awards = []
  const permitted = approvedSkillMatcher(skills)
  body.skills = body.skills.map(({ label, items }) => ({ label,
    items: items.split(',').map((item) => item.trim()).filter(permitted).join(', ')
  })).filter(({ items }) => items)
  body.notes = ''
  return body
}

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? [])
}

function similarity(before: ReturnType<typeof bodyBullets>[number], after: typeof before): number {
  const left = words(before.text)
  const right = words(after.text)
  const shared = [...left].filter((word) => right.has(word)).length
  const overlap = shared / (new Set([...left, ...right]).size || 1)
  if (before.text === after.text) return 3 + (before.where === after.where ? 0.1 : 0)
  if (before.facts.some((id) => after.facts.includes(id))) return 1 + overlap
  return overlap >= 0.6 ? overlap : 0
}

function locatedBullets(body: ResumeBody) {
  return [...(body.summary ? [{ ...body.summary, where: 'summary' }] : []), ...bodyBullets(body)]
}

export function diffBodies(baseline: ResumeBody, body: ResumeBody): BulletDiff[] {
  const before = locatedBullets(baseline)
  const after = locatedBullets(body)
  const candidates = after.flatMap((next, to) => before.map((prior, from) => ({ from, to, score: similarity(prior, next) })))
    .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score)
  const matches = new Map<number, number>()
  const used = new Set<number>()
  for (const { from, to } of candidates) {
    if (!matches.has(to) && !used.has(from)) {
      matches.set(to, from)
      used.add(from)
    }
  }
  return [...after.map((next, index): BulletDiff => {
    const prior = before[matches.get(index) ?? -1]
    const status = !prior ? 'added' : prior.text !== next.text ? 'edited' : prior.where === next.where ? 'unchanged' : 'moved'
    return { path: next.where, status, ...(prior ? { before: prior.text } : {}), after: next.text, facts: next.facts }
  }), ...before.flatMap((prior, index): BulletDiff[] => used.has(index) ? [] :
    [{ path: prior.where, status: 'removed', before: prior.text, facts: prior.facts }])]
}
