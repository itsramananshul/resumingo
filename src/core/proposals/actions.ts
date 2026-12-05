import { lintWorkspace } from '../lint'
import { extractNumbers } from '../import/seed'
import { applyBaseResume } from '../import/base'
import { modelAdapters, type AtsChecks, type Identity, type MyRules, type Profile, type Proposal,
  type ProposedFact, type ResumeBody, type ResumeBullet, type Settings, type Skill, type Skills } from '../../shared/types'
import type { RunState, RunStepId } from '../../shared/run'
import { restoreRunEducation } from '../pipeline/graduation'
import { invalidateRunOutputs } from '../pipeline/outputs'
import { rewriteTemplateQr, templateQrLink } from '../resume/qr'
import type { KnobValues } from '../resume/template'
import { isValidMaxRounds } from '../workspace/settings'
import { assertExact, assertText, Changes, safeId, StaleProposalError } from './storage'

const PROFILE = 'profile/profile.json'
const IDENTITY = 'profile/identity.json'
const SKILLS = 'profile/skills.json'
const RULES = 'rules/my_rules.json'
const CHECKS = 'rules/ats_checks.json'
const SETTINGS = 'settings.json'

export interface BaseSelection { id: string; version: string }

export type RunIntent =
  | { type: 'start_run'; jobDescription: string; applyUrl?: string }
  | { type: 'rerun_step'; runId: string; step: RunStepId | 'review' }
  | { type: 'pause_run' | 'resume_run' | 'continue_run' | 'finish_run'; runId: string }
  | { type: 'send_directive'; runId: string; text: string }
  | { type: 'answer_gaps'; runId: string; keywords: string[] }

export interface ActionResult {
  paths?: string[]
  factId?: string
  intent?: RunIntent
  base?: BaseSelection
  alreadyApplied?: boolean
}

type Apply = (proposal: Proposal, changes: Changes) => Promise<ActionResult>

function requireValue(value: string | null): string {
  if (value === null || !value.trim()) throw new Error('A new value is required.')
  return value
}

function jsonText(value: unknown): string | null {
  return value === undefined ? null : JSON.stringify(value)
}

function parseValue(value: string | null): unknown {
  if (value === null) throw new Error('A JSON value is required.')
  try { return JSON.parse(value) as unknown } catch { throw new Error('Enter a valid JSON value.') }
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function leaf(root: unknown, path: string[]): { node: Record<string, unknown>; key: string } {
  if (path.some((key) => !/^\w+$/.test(key) || ['__proto__', 'prototype', 'constructor'].includes(key))) {
    throw new Error('Invalid JSON path.')
  }
  const key = path.at(-1)!
  let node = root
  for (const part of path.slice(0, -1)) {
    if (!object(node) || !Object.hasOwn(node, part)) throw new Error('The target path does not exist.')
    node = node[part]
  }
  if (!object(node)) throw new Error('The target path does not exist.')
  return { node, key }
}

function sameType(existing: unknown, value: unknown): boolean {
  if (existing === null || existing === undefined) return value === null || typeof value === 'string'
  if (Array.isArray(existing)) {
    return Array.isArray(value) && (!existing.length || value.every((item) => sameType(existing[0], item)))
  }
  if (object(existing)) {
    if (!object(value)) return false
    if (Object.values(existing).every((item) => typeof item === 'string')) {
      return Object.values(value).every((item) => typeof item === 'string')
    }
    return Object.keys(existing).length === Object.keys(value).length &&
      Object.entries(existing).every(([key, item]) => Object.hasOwn(value, key) && sameType(item, value[key]))
  }
  return typeof existing === typeof value && (typeof value !== 'number' || Number.isFinite(value))
}

function factPayload(proposal: Proposal): ProposedFact {
  const { fact, after } = proposal
  if (!fact || !fact.section.trim() || !fact.text.trim() || !fact.source.quote.trim() || fact.text !== after) {
    throw new Error('The fact needs a section, source quote and text matching the new value.')
  }
  const quoted = new Set(extractNumbers(fact.source.quote))
  const unsupported = [...new Set(extractNumbers(fact.text))].filter((number) => !quoted.has(number))
  if (unsupported.length) throw new Error('The source quote does not contain these numbers: ' + unsupported.join(', ') + '.')
  return fact
}

function factTarget(target: string): string {
  const id = /^fact:([A-Z]+\d+|new)$/.exec(target)?.[1]
  if (!id) throw new Error('Expected fact:<ID> or fact:new.')
  return id
}

const addFact: Apply = async (proposal, changes) => {
  factTarget(proposal.target)
  assertExact(proposal.before, null)
  const fact = factPayload(proposal)
  const profile = await changes.readJson<Profile>(PROFILE)
  const used = new Set(profile.facts.map(({ id }) => id))
  const suggestion = /^([A-Z]+)[1-9]\d*$/.exec(fact.id_suggestion)
  const prefix = suggestion?.[1] ?? /^[A-Z]+/.exec(fact.id_suggestion)?.[0] ?? 'F'
  let id = fact.id_suggestion
  if (!suggestion || used.has(id)) {
    let index = 1
    while (used.has(prefix + index)) index += 1
    id = prefix + index
  }
  const now = new Date().toISOString()
  profile.facts.push({
    id, section: fact.section, text: fact.text, numbers: [...new Set(extractNumbers(fact.text))],
    sources: [fact.source], status: 'active', created: now, updated: now
  })
  changes.setJson(PROFILE, profile)
  return { paths: [PROFILE], factId: id }
}

async function activeFact(proposal: Proposal, changes: Changes) {
  const id = factTarget(proposal.target)
  const profile = await changes.readJson<Profile>(PROFILE)
  const current = profile.facts.find((fact) => fact.id === id && fact.status === 'active')
  if (!current) {
    const archived = profile.facts.find((fact) => fact.id === id && fact.status === 'archived')
    if (archived && proposal.action === 'archive_fact' && proposal.after === null) {
      throw new StaleProposalError('The fact is already archived.', null, true, true)
    }
    throw new Error('The target must be an active fact.')
  }
  assertText(proposal.before, current.text)
  return { profile, current }
}

const updateFact: Apply = async (proposal, changes) => {
  const { profile, current } = await activeFact(proposal, changes)
  const fact = factPayload(proposal)
  const sources = current.sources.some((source) => source.type === fact.source.type &&
    source.ref === fact.source.ref && source.quote === fact.source.quote)
    ? current.sources : [...current.sources, fact.source]
  Object.assign(current, {
    section: fact.section, text: fact.text, numbers: [...new Set(extractNumbers(fact.text))],
    updated: new Date().toISOString(), sources
  })
  changes.setJson(PROFILE, profile)
  return { paths: [PROFILE], factId: current.id }
}

const archiveFact: Apply = async (proposal, changes) => {
  const { profile, current } = await activeFact(proposal, changes)
  if (proposal.after !== null) throw new Error('An archive proposal needs null as the new value.')
  current.status = 'archived'
  current.updated = new Date().toISOString()
  changes.setJson(PROFILE, profile)
  return { paths: [PROFILE], factId: current.id }
}

const restoreFact: Apply = async (proposal, changes) => {
  const id = factTarget(proposal.target)
  const profile = await changes.readJson<Profile>(PROFILE)
  const fact = profile.facts.find((entry) => entry.id === id)
  if (!fact || proposal.after !== 'active') throw new Error('Select a fact to restore.')
  if (fact.status === 'active') throw new StaleProposalError('The fact is already active.', 'active', true, true)
  assertExact(proposal.before, fact.status)
  fact.status = 'active'
  fact.updated = new Date().toISOString()
  changes.setJson(PROFILE, profile)
  return { paths: [PROFILE] }
}

type IdentityField = { node: Record<string, unknown>; key: string }

function identityField(identity: Identity, target: string): IdentityField {
  if (target === 'identity.name') return leaf(identity, ['name'])
  const education = /^identity\.education\.(school|degree|gpa|graduation)$/.exec(target)
  if (education) return { node: identity.education, key: education[1] }
  const contact = /^identity\.contact\.(email|phone)$/.exec(target)
  if (contact) return { node: identity.contact ??= {}, key: contact[1] }
  const match = /^identity\.roles\[(?:org=(.+)|(\d+))\]\.(title|dates)$/.exec(target)
  if (!match) throw new Error('Invalid identity target.')
  const roles = match[1] === undefined ? [identity.roles[Number(match[2])]].filter(Boolean) :
    identity.roles.filter(({ org }) => org === match[1])
  if (roles.length !== 1) throw new Error('Select an existing role by its array index.')
  return { node: roles[0], key: match[3] }
}

export function currentIdentityValue(identity: Identity, target: string): string | null {
  if (target === 'identity.roles') return null
  const { node, key } = identityField(identity, target)
  const current = node[key]
  return typeof current === 'string' && current ? current : null
}

const updateIdentity: Apply = async (proposal, changes) => {
  const identity = await changes.readJson<Identity>(IDENTITY)
  if (proposal.target === 'identity.roles') {
    const role = parseValue(proposal.after)
    if (!object(role) || !['org', 'title', 'dates'].every((key) => typeof role[key] === 'string' && role[key].trim()) ||
      Object.keys(role).length !== 3) throw new Error('A role needs org, title and dates in JSON.')
    const { org, title, dates } = role as Identity['roles'][number]
    const existing = identity.roles.find((entry) => entry.org === org && entry.title === title && entry.dates === dates)
    if (existing) throw new StaleProposalError('That role already exists.', JSON.stringify(existing), true, true)
    assertExact(proposal.before, null)
    identity.roles.push({ org, title, dates })
  } else {
    const { node, key } = identityField(identity, proposal.target)
    const current = node[key]
    assertText(proposal.before, current)
    node[key] = proposal.after ?? ''
  }
  changes.setJson(IDENTITY, identity)
  return { paths: [IDENTITY] }
}

type SkillList = keyof Skills
type SkillEntry = Skill | Skills['soft'][number] | string

function skillList(value: string | null): SkillList {
  if (value === 'verified' || value === 'comfortable' || value === 'soft') return value
  throw new Error('Select verified, comfortable or soft.')
}

function skillName(entry: SkillEntry): string {
  return typeof entry === 'string' ? entry : 'skill' in entry ? entry.skill : entry.competency
}

export function currentSkillList(skills: Skills, name: string): SkillList | null {
  const lists: SkillList[] = ['verified', 'comfortable', 'soft']
  return lists.find((list) => skills[list].some((entry) => skillName(entry) === name)) ?? null
}

function skillIndex(entries: SkillEntry[], name: string): number {
  return entries.findIndex((entry) => skillName(entry).toLowerCase() === name.toLowerCase())
}

function makeSkill(list: SkillList, name: string, entry?: SkillEntry): SkillEntry {
  const evidence = typeof entry !== 'object' ? [] : entry.evidence
  return list === 'soft' ? { competency: name, evidence } :
    { skill: name, category: typeof entry === 'object' && 'category' in entry ? entry.category : '', evidence }
}

function suppliedSkill(list: SkillList, after: string | null): SkillEntry {
  const raw = requireValue(after)
  if (!raw.trimStart().startsWith('{') && !raw.trimStart().startsWith('"')) return makeSkill(list, raw)
  const value = parseValue(raw)
  if (typeof value === 'string' && value.trim()) return makeSkill(list, value)
  if (!object(value) ||
      !Array.isArray(value.evidence) || value.evidence.some((item) => typeof item !== 'string')) {
    throw new Error('Invalid skill entry.')
  }
  const name = list === 'soft' ? value.competency : value.skill
  if (typeof name !== 'string' || !name.trim() || (list !== 'soft' && typeof value.category !== 'string')) {
    throw new Error('Invalid skill entry.')
  }
  return makeSkill(list, name, value as Exclude<SkillEntry, string>)
}

function keepSkillUnique(skills: Skills, list: SkillList, name: string, from?: SkillList): void {
  const rivals: SkillList[] = list === 'soft' ? ['soft'] : ['verified', 'comfortable']
  if (rivals.some((key) => key !== from && skillIndex(skills[key], name) !== -1)) {
    throw new Error('That skill is already in the inventory. Use a move proposal to change its list.')
  }
}

const addSkill: Apply = async (proposal, changes) => {
  const list = skillList(/^skills\.(\w+)$/.exec(proposal.target)?.[1] ?? null)
  const skills = await changes.readJson<Skills>(SKILLS)
  const entry = suppliedSkill(list, proposal.after)
  const name = skillName(entry)
  const current = skills[list][skillIndex(skills[list], name)]
  const currentText = current === undefined ? null :
    proposal.after?.trimStart().startsWith('{') ? JSON.stringify(current) : skillName(current)
  if (current !== undefined && JSON.stringify(current) === JSON.stringify(entry)) {
    throw new StaleProposalError('The skill is already in this list.', currentText, true, true)
  }
  if (current !== undefined) {
    throw new StaleProposalError('This skill already has a different entry in this list.', currentText, false)
  }
  assertExact(proposal.before, null)
  keepSkillUnique(skills, list, name)
  const entries: SkillEntry[] = skills[list]
  entries.push(entry)
  changes.setJson(SKILLS, skills)
  return { paths: [SKILLS] }
}

const removeSkill: Apply = async (proposal, changes) => {
  const list = skillList(/^skills\.(\w+)$/.exec(proposal.target)?.[1] ?? null)
  const skills = await changes.readJson<Skills>(SKILLS)
  const name = requireValue(proposal.before)
  const index = skillIndex(skills[list], name)
  if (index < 0 && proposal.after === null) {
    throw new StaleProposalError('The skill is already absent from this list.', null, true, true)
  }
  assertExact(proposal.before, index < 0 ? null : skillName(skills[list][index]))
  if (proposal.after !== null) throw new Error('A remove skill proposal needs null as the new value.')
  skills[list].splice(index, 1)
  changes.setJson(SKILLS, skills)
  return { paths: [SKILLS] }
}

const moveSkill: Apply = async (proposal, changes) => {
  const name = /^skill:(.+)$/.exec(proposal.target)?.[1]
  if (!name) throw new Error('Expected skill:<name>.')
  const from = skillList(proposal.before)
  const to = skillList(proposal.after)
  if (from === to) throw new Error('Choose a different destination list.')
  const skills = await changes.readJson<Skills>(SKILLS)
  const index = skills[from].findIndex((entry) => skillName(entry) === name)
  if (index < 0) {
    const current = currentSkillList(skills, name)
    throw new StaleProposalError('The skill is no longer in its original list.', current,
      current !== null && skills[current].some((entry) => skillName(entry) === name),
      current === to && skills[to].some((entry) => skillName(entry) === name))
  }
  keepSkillUnique(skills, to, name, from)
  const [entry] = skills[from].splice(index, 1)
  const entries: SkillEntry[] = skills[to]
  entries.push(makeSkill(to, name, entry))
  changes.setJson(SKILLS, skills)
  return { paths: [SKILLS] }
}

async function editMarkdown(proposal: Proposal, changes: Changes, path: string): Promise<ActionResult> {
  const current = await changes.readText(path)
  const { before, after } = proposal
  let next: string
  if (before === null) {
    const ending = current.includes('\r\n') ? '\r\n' : '\n'
    const appended = requireValue(after)
    if (current === appended || current.split(/\r?\n/).includes(appended)) {
      throw new StaleProposalError('The rule already exists.', appended, true, true)
    }
    next = current + (current && !current.endsWith('\n') ? ending : '') + appended +
      (appended.endsWith('\n') ? '' : ending)
  } else {
    if (!before && current) throw new Error('Use null to append, or select an exact excerpt.')
    const index = current.indexOf(before)
    if (index < 0) {
      throw new StaleProposalError('The original excerpt is missing. Create a new proposal for the current text.', current, false)
    }
    if (before && current.indexOf(before, index + 1) >= 0) throw new Error('Select an excerpt that occurs only once.')
    next = current.slice(0, index) + (after ?? '') + current.slice(index + before.length)
  }
  if (next === current) throw new Error('The proposed rule is unchanged.')
  changes.setText(path, next)
  return { paths: [path] }
}

const updateRule: Apply = async (proposal, changes) => {
  if (proposal.target === 'rules.md' || proposal.target === 'my_rules.md') {
    return editMarkdown(proposal, changes, 'rules/my_rules.md')
  }
  const key = /^rules\.(\w+)$/.exec(proposal.target)?.[1]
  if (!key) throw new Error('Expected rules.<key> or rules.md.')
  const rules = await changes.readJson<MyRules>(RULES)
  const entry = leaf(rules, [key])
  const current = Object.hasOwn(entry.node, entry.key) ? entry.node[entry.key] : undefined
  assertExact(proposal.before, jsonText(current))
  if (proposal.after === null) {
    if (current === undefined) throw new Error('The rule is already absent.')
    delete entry.node[entry.key]
  } else {
    const value = parseValue(proposal.after)
    const defaultValues: Record<string, unknown> = {
      banned_titles: [''], banned_phrases: [''], protected_terms: {}, hyphen_allow: [''],
      max_keyword_repeats: 0, max_bullets_per_opening_verb: 0, show_scholarship_amounts: true
    }
    const expected = Object.hasOwn(defaultValues, key) ? defaultValues[key] : current
    if (expected !== undefined && !sameType(expected, value)) throw new Error('The rule has the wrong JSON type.')
    entry.node[entry.key] = value
  }
  changes.setJson(RULES, rules)
  return { paths: [RULES] }
}

const updateStyleRule: Apply = async (proposal, changes) => {
  if (!['style_rules.md', 'style_rules'].includes(proposal.target)) throw new Error('Expected style_rules.md.')
  return editMarkdown(proposal, changes, 'rules/style_rules.md')
}

const updateAtsRules: Apply = async (proposal, changes) => {
  if (!['ats_rules.md', 'ats_rules'].includes(proposal.target)) throw new Error('Expected ats_rules.md.')
  return editMarkdown(proposal, changes, 'rules/ats_rules.md')
}

const updateCheckWeight: Apply = async (proposal, changes) => {
  const match = /^checks\.([\w-]+)\.(weight|threshold|visible)$/.exec(proposal.target)
  if (!match) throw new Error('Expected checks.<id>.weight, threshold or visible.')
  const [, id, key] = match
  const checks = await changes.readJson<AtsChecks>(CHECKS)
  const check = checks.checks.find((entry) => entry.id === id)
  if (!check) throw new Error('The fixed ATS check does not exist.')
  assertExact(proposal.before, jsonText(check[key]))
  const value = parseValue(proposal.after)
  const valid = key === 'visible' ? typeof value === 'boolean' :
    typeof value === 'number' && Number.isFinite(value) && value >= 0
  if (!valid) throw new Error('Enter a nonnegative number for weight or threshold, or a boolean for visibility.')
  check[key] = value
  changes.setJson(CHECKS, checks)
  return { paths: [CHECKS] }
}

function checkKnobRanges(settings: Settings): void {
  const limits = settings.layout_knobs
  for (const key of rangeNames) {
    const { min, max, default: value } = limits[key]
    if (![min, max, value].every(Number.isFinite) || min > value || value > max) {
      throw new Error('The knob default must be within its minimum and maximum.')
    }
  }
  const { min_any, max_any = Infinity } = limits.margins_in
  for (const side of marginNames) {
    const value = limits.margins_in[side]
    if (!Number.isFinite(min_any) || !Number.isFinite(value) || !(value >= min_any && value <= max_any)) {
      throw new Error('The margin must be within its minimum and maximum.')
    }
  }
}

const updateSetting: Apply = async (proposal, changes) => {
  if (!proposal.target.startsWith('settings.')) throw new Error('Expected settings.<dot path>.')
  const path = proposal.target.slice('settings.'.length).split('.')
  const settings = await changes.readJson<Settings>(SETTINGS)
  const { node, key } = leaf(settings, path)
  const current = Object.hasOwn(node, key) ? node[key] : undefined
  const optional: Record<string, string> = {
    'models.codex_reasoning_effort': 'string', 'layout_knobs.margins_in.max_any': 'number', mock_mode: 'boolean'
  }
  const optionalType = optional[path.join('.')]
  if (current === undefined && !optionalType) throw new Error('The setting does not exist.')
  assertExact(proposal.before, jsonText(current))
  const value = parseValue(proposal.after)
  const graduationOverride = path.join('.') === 'resume.graduation_override'
  const rightType = graduationOverride ? value === null || typeof value === 'string' :
    current === undefined ? typeof value === optionalType : sameType(current, value)
  if (!rightType) {
    throw new Error('The setting has the wrong JSON type.')
  }
  if (path[0] === 'roles') {
    const choices: readonly unknown[] = ['auto', ...modelAdapters]
    const roles = Object.keys(settings.roles)
    const valid = path.length === 1
      ? object(value) && Object.keys(value).length === roles.length && roles.every((role) => Object.hasOwn(value, role) && choices.includes(value[role]))
      : path.length === 2 && choices.includes(value)
    if (!valid) throw new Error('Each model role must use auto, claude, codex, or opencode.')
  }
  if (path.length === 1 && path[0] !== 'roles' && object(current)) throw new Error('Select an individual setting.')
  if (path.join('.') === 'resume.job_title_rule' && !['off', 'summary_line'].includes(String(value))) {
    throw new Error('The job title rule must be off or summary_line.')
  }
  if (path.join('.') === 'debate.max_rounds' && !isValidMaxRounds(value)) {
    throw new Error('Enter a nonnegative whole number for max rewrite rounds.')
  }
  node[key] = value
  if (path[0] === 'layout_knobs') checkKnobRanges(settings)
  changes.setJson(SETTINGS, settings)
  return { paths: [SETTINGS] }
}

type RunMetadata = Partial<Omit<RunState, 'knobs'>> & {
  knobs?: Partial<KnobValues> & Record<string, unknown>
}

function runTarget(target: string, suffix: string): { runId: string; path: string } {
  const parsed = new RegExp('^run\\.(.+?)\\.(' + suffix + ')$').exec(target)
  if (!parsed) throw new Error('Invalid run target.')
  return { runId: safeId(parsed[1]), path: parsed[2] }
}

const bulletPath = 'summary|(?:education|(?:experience|projects)\\[\\d+\\])\\.bullets\\[\\d+\\]'

async function runBullet(target: string, changes: Changes) {
  const { runId, path } = runTarget(target, bulletPath)
  const file = 'runs/' + runId + '/body.json'
  const body = await changes.readJson<ResumeBody>(file)
  let bullet: ResumeBullet | null | undefined = body.summary
  if (path !== 'summary') {
    const match = /^(education|experience|projects)(?:\[(\d+)\])?\.bullets\[(\d+)\]$/.exec(path)!
    const owner = match[1] === 'education' ? body.education :
      body[match[1] as 'experience' | 'projects'][Number(match[2])]
    bullet = owner?.bullets[Number(match[3])]
  }
  if (!bullet) throw new Error('The target bullet does not exist.')
  return { runId, path: path.replace(/\[(\d+)\]/g, (_, index) => '[' + Number(index) + ']'), file, body, bullet }
}

export async function currentRunBulletValue(target: string, after: string | null, changes: Changes): Promise<string> {
  const { bullet } = await runBullet(target, changes)
  return after?.trimStart().startsWith('{') ? JSON.stringify(bullet) : bullet.text
}

const editRunBullet: Apply = async (proposal, changes) => {
  const { runId, body, bullet, file } = await runBullet(proposal.target, changes)
  const after = requireValue(proposal.after)
  const structured = after.trimStart().startsWith('{')
  const current = structured && proposal.before?.trimStart().startsWith('{') ? JSON.stringify(bullet) : bullet.text
  assertText(proposal.before, current)
  if (structured) {
    const value = parseValue(after)
    if (!object(value) || typeof value.text !== 'string' || !value.text.trim() ||
      !Array.isArray(value.facts) || value.facts.some((id) => typeof id !== 'string') ||
      Object.keys(value).length !== 2) throw new Error('A bullet needs text and a list of fact IDs.')
    Object.assign(bullet, value)
  } else {
    bullet.text = after
  }
  const runFile = 'runs/' + runId + '/run.json'
  const metadata = await changes.readOptionalJson<RunState>(runFile)
  if (metadata) restoreRunEducation(body, metadata)
  const errors = (await lintWorkspace(body, changes.workspace, metadata, (key) => changes.readJson(key)))
    .filter(({ severity }) => severity !== 'minor')
  if (errors.length) throw new Error(errors.map(({ rule, detail }) => rule + ': ' + detail).join('\n'))
  changes.setJson(file, body)
  return { paths: [file] }
}

async function setPin(proposal: Proposal, changes: Changes, pin: boolean): Promise<ActionResult> {
  const { runId, path, bullet } = await runBullet(proposal.target, changes)
  const file = 'runs/' + runId + '/run.json'
  const run = await changes.readJson<RunMetadata>(file)
  const pinned = run.pinned ?? []
  const hasPin = pinned.includes(path)
  const current = hasPin ? proposal.before === 'true' ? 'true' : bullet.text :
    proposal.before === 'false' ? 'false' : null
  const valid = pin ? proposal.after === 'true' || proposal.after === bullet.text :
    proposal.after === 'false' || proposal.after === null
  if (!valid) throw new Error('The new value must be the requested pin state.')
  if (hasPin === pin) {
    throw new StaleProposalError('The bullet already has the requested pin state.', String(hasPin), true, true)
  }
  assertExact(proposal.before, current)
  run.pinned = pin ? [...pinned, path] : pinned.filter((entry) => entry !== path)
  changes.setJson(file, run)
  return { paths: [file] }
}

const pinBullet: Apply = (proposal, changes) => setPin(proposal, changes, true)
const unpinBullet: Apply = (proposal, changes) => setPin(proposal, changes, false)

const rangeNames = ['line_spacing', 'bullet_gap_pt', 'entry_gap_pt', 'section_spacing_pt'] as const
const marginNames = ['left', 'right', 'top', 'bottom'] as const

const updateTemplateKnob: Apply = async (proposal, changes) => {
  const match = /^knob:(.+)$/.exec(proposal.target)
  const run = match ? undefined : runTarget(proposal.target, 'knob:.+')
  const name = match?.[1] ?? run!.path.slice('knob:'.length)
  const settings = await changes.readJson<Settings>(SETTINGS)
  const limits = settings.layout_knobs
  const range = rangeNames.find((key) => key === name)
  const margin = marginNames.find((side) => name === 'margins_in.' + side)
  if (!range && !margin) throw new Error('The layout knob does not exist.')
  const file = run ? 'runs/' + run.runId + '/run.json' : SETTINGS
  const metadata = run ? await changes.readJson<RunMetadata>(file) : undefined
  const knobs = metadata ? metadata.knobs ??= {} : undefined
  const current = knobs ? knobs[name] ?? (margin ? knobs.margins_in?.[margin] : undefined) :
    range ? limits[range].default : limits.margins_in[margin!]
  assertExact(proposal.before, jsonText(current))
  const value = proposal.after === null && knobs ? undefined : parseValue(proposal.after)
  const min = range ? limits[range].min : limits.margins_in.min_any
  const max = range ? limits[range].max : limits.margins_in.max_any ?? Infinity
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)) {
    throw new Error('The value is outside the allowed layout knob range.')
  }
  if (knobs) {
    if (margin && typeof metadata!.id !== 'string') {
      const margins = knobs.margins_in ??= {}
      if (value === undefined) delete margins[margin]
      else margins[margin] = value
    } else {
      if (value === undefined) delete knobs[name]
      else knobs[name] = value
      if (margin && knobs.margins_in) delete knobs.margins_in[margin]
    }
    if (knobs.margins_in && !Object.keys(knobs.margins_in).length) delete knobs.margins_in
    if (current !== value) invalidateRunOutputs(metadata!)
    changes.setJson(file, metadata)
  } else {
    if (range) limits[range].default = value as number
    else limits.margins_in[margin!] = value as number
    changes.setJson(file, settings)
  }
  return { paths: [file] }
}

const startRun: Apply = async (proposal) => {
  if (proposal.target !== 'run:new') throw new Error('Expected run:new.')
  assertExact(proposal.before, null)
  const value = parseValue(proposal.after)
  if (!object(value) || typeof value.jobDescription !== 'string' || !value.jobDescription.trim() ||
    Object.keys(value).some((key) => key !== 'jobDescription' && key !== 'applyUrl')) {
    throw new Error('A new run needs a job description.')
  }
  if (value.applyUrl !== undefined) {
    if (typeof value.applyUrl !== 'string' || !URL.canParse(value.applyUrl) ||
      !['http:', 'https:'].includes(new URL(value.applyUrl).protocol)) {
      throw new Error('Enter an HTTP or HTTPS application URL.')
    }
  }
  return { intent: { type: 'start_run', jobDescription: value.jobDescription,
    ...(value.applyUrl === undefined ? {} : { applyUrl: value.applyUrl }) } }
}

const rerunStep: Apply = async (proposal, changes) => {
  const { runId, path } = runTarget(proposal.target, 'step:[a-z_]+')
  const step = path.slice('step:'.length)
  assertExact(proposal.before, null)
  const steps = ['extract', 'baseline_ats', 'draft', 'review', 'agreement', 'compile', 'layout', 'final_ats', 'export'] as const
  const selected = steps.find((value) => value === step)
  if (!selected || proposal.after !== selected) throw new Error('Select an existing pipeline step.')
  await changes.readJson('runs/' + runId + '/run.json')
  return { intent: { type: 'rerun_step', runId, step: selected } }
}

const controlRun: Apply = async (proposal, changes) => {
  const runId = /^run\.([^/]+)$/.exec(proposal.target)?.[1]
  if (!runId || proposal.before !== null) throw new Error('Select a run to control.')
  await changes.readJson('runs/' + safeId(runId) + '/run.json')
  const action = proposal.action
  if (action === 'send_directive') return { intent: { type: action, runId, text: requireValue(proposal.after).trim() } }
  if (action === 'answer_gaps') {
    const keywords = parseValue(proposal.after)
    if (!Array.isArray(keywords) || keywords.some((keyword) => typeof keyword !== 'string')) {
      throw new Error('Select keywords from this run.')
    }
    return { intent: { type: action, runId, keywords } }
  }
  if (proposal.after !== null || (action !== 'pause_run' && action !== 'resume_run' && action !== 'continue_run' && action !== 'finish_run')) {
    throw new Error('Select a run to pause, resume, continue or finish.')
  }
  return { intent: { type: action, runId } }
}

const setQrCode: Apply = async (proposal, changes) => {
  if (proposal.target !== 'template.qr_code_link') throw new Error('Select the template QR code link.')
  const value = parseValue(proposal.after)
  if (!object(value) || typeof value.url !== 'string' || !value.url.trim() || Object.keys(value).length !== 1) {
    throw new Error('Enter a QR code link.')
  }
  const path = 'template/resume_template.tex'
  const template = await changes.readText(path)
  if (proposal.before !== null) assertExact(proposal.before, jsonText(templateQrLink(template) || null))
  changes.setText(path, rewriteTemplateQr(template, value.url))
  const settings = await changes.readJson<Settings>('settings.json')
  if (!settings.template) return { paths: [path] }
  changes.setJson('settings.json', { ...settings, template: { ...settings.template, qr_enabled: true, qr_code_link: value.url.trim() } })
  return { paths: [path, 'settings.json'] }
}

export function isImmediateChatAction(proposal: Pick<Proposal, 'action' | 'target'>): boolean {
  return ['start_run', 'rerun_step', 'rerun_from', 'pause_run', 'resume_run', 'continue_run', 'finish_run', 'send_directive',
    'pin_bullet', 'unpin_bullet', 'set_qr_code', 'answer_gaps'].includes(proposal.action) ||
    (proposal.action === 'update_template_knob' && /^run\..+\.knob:/.test(proposal.target))
}

export const applyAction: Record<Proposal['action'], Apply> = {
  add_fact: addFact, update_fact: updateFact, archive_fact: archiveFact, restore_fact: restoreFact, update_identity: updateIdentity,
  add_skill: addSkill, remove_skill: removeSkill, move_skill: moveSkill, update_rule: updateRule,
  update_style_rule: updateStyleRule, update_ats_rules: updateAtsRules, update_check_weight: updateCheckWeight,
  update_setting: updateSetting, edit_run_bullet: editRunBullet, pin_bullet: pinBullet, unpin_bullet: unpinBullet,
  update_template_knob: updateTemplateKnob, set_base_resume: applyBaseResume, start_run: startRun, rerun_step: rerunStep,
  pause_run: controlRun, resume_run: controlRun, continue_run: controlRun, finish_run: controlRun, send_directive: controlRun,
  rerun_from: rerunStep, set_qr_code: setQrCode, answer_gaps: controlRun
}
