import { randomUUID } from 'node:crypto'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import Ajv2020 from 'ajv/dist/2020.js'
import type { ValidateFunction } from 'ajv'
import type { MyRules, Profile, Proposal, ProposedFact, ProposalOrigin, ProposalRecord,
  ResumeBody, Settings } from '../../shared/types'
import { approvedBulletLibrary, readBaseSelection, stageBaseBulletLibrary, syncBaseMetadata, verifyBaseResume, versionPath,
  type BaseCheck } from '../import/base'
import { bundledSeedRef, extractNumbers } from '../import/seed'
import type { Workspace } from '../workspace'
import { readJson, readJsonIfExists, writeAtomic, writeJsonAtomic } from '../workspace/storage'
import { applyAction, currentIdentityValue, currentRunBulletValue, currentSkillList, type ActionResult, type BaseSelection,
  type RunIntent } from './actions'
import { Changes, readJsonLines, readOptional, serializeWorkspace, StaleProposalError } from './storage'
import { verifyFactSource } from './evidence'

export { TARGET_FORMATS_APPENDIX } from './targets'
export type { BaseCheck, BaseSelection, RunIntent }
export type { Proposal, ProposalOrigin, ProposalRecord } from '../../shared/types'

export type ProposalInput = Omit<Proposal, 'id'> & { id?: string; sourceQuote?: string }
export interface ProposalEdit { after?: string | null; fact?: Partial<ProposedFact> | null }
export interface ProposalValidation { ok: boolean; reasons: string[]; stale?: true }
export interface InvalidApproval { id: string; reasons: string[]; stale?: true }
export interface ApprovalResult {
  sha: string | null
  applied: ProposalRecord[]
  rejectedAsInvalid: InvalidApproval[]
  intents: RunIntent[]
  baseCheck?: BaseCheck
  warnings: string[]
}

const validators = new Map<string, Promise<ValidateFunction<Proposal>>>()

function schemaFields(proposal: Proposal): Proposal {
  const { id, action, target, summary, before, after, fact, reason, confidence, questions } = proposal
  return { id, action, target, summary, before, after, fact, reason, confidence, questions }
}

function validator(workspace: Workspace): Promise<ValidateFunction<Proposal>> {
  const path = join(workspace.packageDir, 'schemas', 'proposal.schema.json')
  let result = validators.get(path)
  if (!result) {
    result = readJson<Record<string, unknown>>(path).then((schema) =>
      new Ajv2020({ allErrors: true }).compile<Proposal>(schema))
    validators.set(path, result)
    void result.catch(() => { if (validators.get(path) === result) validators.delete(path) })
  }
  return result
}

function singleLine(message: string): string {
  return message.replace(/[\r\n\u2013\u2014]/g, ' ').trim()
}

export async function proposalSchemaErrors(proposal: unknown, workspace: Workspace): Promise<string[]> {
  const check = await validator(workspace)
  return check(proposal) ? [] : (check.errors ?? []).map((error) =>
    (error.instancePath || 'Proposal') + ' ' + error.message)
}

async function validateAction(proposal: Proposal, changes: Changes, origin?: ProposalOrigin):
  Promise<{ result: ActionResult } | { invalid: ProposalValidation }> {
  const errors = await proposalSchemaErrors(proposal, changes.workspace)
  if (errors.length) return { invalid: { ok: false, reasons: errors } }
  try {
    await verifyFactSource(proposal, changes.workspace, origin)
    const result = await applyAction[proposal.action](proposal, changes)
    return { result }
  } catch (error) {
    return { invalid: { ok: false, reasons: (error instanceof Error ? error.message : String(error)).split('\n'),
      ...(error instanceof StaleProposalError ? { stale: true as const } : {}) } }
  }
}

export async function validate(proposal: Proposal | ProposalRecord, workspace: Workspace): Promise<ProposalValidation> {
  const result = 'origin' in proposal
    ? await validateAction(schemaFields(proposal), new Changes(workspace), proposal.origin)
    : await validateAction(proposal, new Changes(workspace))
  return 'invalid' in result ? result.invalid : { ok: true, reasons: [] }
}

function edited(record: ProposalRecord, edit: ProposalEdit): ProposalRecord {
  const next = { ...record, ...('after' in edit ? { after: edit.after ?? null } : {}) }
  if (edit.fact === null) next.fact = null
  else if (edit.fact || (record.fact && 'after' in edit)) {
    const merged = { ...record.fact, ...edit.fact } as ProposedFact
    if (edit.fact?.text !== undefined) next.after = edit.fact.text
    const text = next.after ?? merged.text
    next.fact = { ...merged, text, numbers: typeof text === 'string' ? [...new Set(extractNumbers(text))] : [] }
  }
  const now = new Date().toISOString()
  return { ...next, editedAt: now, updatedAt: now, validationReasons: undefined }
}

function addRemap(remaps: Map<string, Map<string, string>>, record: ProposalRecord): void {
  const suggested = record.fact?.id_suggestion
  const actual = record.appliedDiff?.factId
  if (!suggested || !actual || (record.action !== 'add_fact' &&
    (record.origin.type !== 'import' || record.action !== 'update_fact'))) return
  const map = remaps.get(record.origin.ref) ?? new Map<string, string>()
  map.set(suggested, actual)
  remaps.set(record.origin.ref, map)
}

interface ManualOptions {
  action?: Proposal['action']
  before?: string | null
  fact?: ProposedFact
  newFact?: { section: string; text: string; quote?: string }
  summary?: string
}

export class ProposalStore {
  private readonly historyPath: string

  constructor(readonly workspace: Workspace) {
    this.historyPath = join(workspace.directory, 'proposals', 'history.jsonl')
  }

  private history(): Promise<ProposalRecord[]> {
    return readJsonLines<ProposalRecord>(this.historyPath)
  }

  private current(events: ProposalRecord[]): Map<string, ProposalRecord> {
    const records = new Map<string, ProposalRecord>()
    for (const event of events) {
      records.delete(event.id)
      records.set(event.id, event)
    }
    return records
  }

  private async append(records: ProposalRecord[]): Promise<void> {
    if (records.length) await appendFile(this.historyPath, records.map((record) => JSON.stringify(record) + '\n').join(''))
  }

  async listHistory(limit = 100): Promise<ProposalRecord[]> {
    return [...this.current(await this.history()).values()].reverse().slice(0, limit)
  }

  async listPending(): Promise<ProposalRecord[]> {
    return [...this.current(await this.history()).values()].filter(({ status }) => status === 'pending')
  }

  async get(id: string): Promise<ProposalRecord | undefined> {
    return this.current(await this.history()).get(id)
  }

  addProposals(origin: ProposalOrigin, proposals: readonly ProposalInput[]): Promise<ProposalRecord[]> {
    return serializeWorkspace(this.workspace, async () => {
      const now = new Date().toISOString()
      const records = proposals.map((input) => this.pendingRecord(input, origin, now))
      await this.append(records)
      return records
    })
  }

  private pendingRecord(input: ProposalInput, origin: ProposalOrigin, now: string): ProposalRecord {
    return { ...schemaFields({ ...input, id: randomUUID() }), status: 'pending', origin, createdAt: now, updatedAt: now,
      ...(input.sourceQuote === undefined ? {} : { sourceQuote: input.sourceQuote }) }
  }

  replaceImportProposals(ref: string, proposals: readonly ProposalInput[],
    save: (records: ProposalRecord[]) => Promise<void>): Promise<ProposalRecord[]> {
    return serializeWorkspace(this.workspace, async () => {
      const reason = 'Replaced after an answer to an import question.'
      const existing = [...this.current(await this.history()).values()].filter((record) =>
        record.origin.type === 'import' && record.origin.ref === ref && record.action !== 'set_base_resume' &&
        record.rejectionReason !== reason)
      const now = new Date().toISOString()
      const replaced = existing.filter(({ status }) => status === 'pending').map((record): ProposalRecord => ({
        ...record, status: 'rejected', rejectionReason: reason, updatedAt: now
      }))
      const handled = existing.filter(({ status }) => status !== 'pending')
      const signature = ({ action, target, after }: ProposalInput) => JSON.stringify([action, target, after])
      const seen = new Set(handled.map(signature))
      const records: ProposalRecord[] = []
      for (const input of proposals) {
        const key = signature(input)
        if (seen.has(key)) continue
        seen.add(key)
        records.push(this.pendingRecord(input, { type: 'import', ref }, now))
      }
      await save([...handled, ...records])
      await this.append([...replaced, ...records])
      return records
    })
  }

  reject(id: string, reason?: string): Promise<ProposalRecord | undefined> {
    return serializeWorkspace(this.workspace, async () => {
      const record = await this.get(id)
      if (!record || (record.status !== 'pending' && record.status !== 'stale')) return undefined
      const rejected: ProposalRecord = { ...record, status: 'rejected', rejectionReason: reason,
        updatedAt: new Date().toISOString() }
      await this.append([rejected])
      return rejected
    })
  }

  editProposal(id: string, edit: ProposalEdit): Promise<ProposalRecord | undefined> {
    return serializeWorkspace(this.workspace, async () => {
      const record = await this.get(id)
      if (record?.status !== 'pending') return undefined
      const next = edited(record, edit)
      await this.append([next])
      return next
    })
  }

  clearPending(): Promise<ProposalRecord[]> {
    return serializeWorkspace(this.workspace, async () => {
      const updatedAt = new Date().toISOString()
      const rejected = (await this.listPending()).map((record): ProposalRecord => ({
        ...record, status: 'rejected', rejectionReason: 'Cleared from pending changes.', updatedAt
      }))
      await this.append(rejected)
      return rejected
    })
  }

  approveBatch(ids: readonly string[], edits: Readonly<Record<string, ProposalEdit>> = {}): Promise<ApprovalResult> {
    return serializeWorkspace(this.workspace, async () => this.approve(ids, edits))
  }

  private async approve(ids: readonly string[], edits: Readonly<Record<string, ProposalEdit>>): Promise<ApprovalResult> {
    const records = this.current(await this.history())
    const changes = new Changes(this.workspace)
    const previousBase = await readBaseSelection(this.workspace)
    for (const record of records.values()) {
      if (['approved', 'edited_and_approved'].includes(record.status)) addRemap(changes.factRemaps, record)
    }

    const applied: ProposalRecord[] = []
    const events: ProposalRecord[] = []
    const rejectedAsInvalid: InvalidApproval[] = []
    const intents: RunIntent[] = []
    let base: BaseSelection | undefined
    let baseApproval: ProposalRecord | undefined
    const updatedAt = new Date().toISOString()

    for (const id of new Set(ids)) {
      const original = records.get(id)
      if (original?.status !== 'pending') {
        rejectedAsInvalid.push({ id, reasons: original?.validationReasons ?? ['This proposal is not pending.'],
          ...(original?.status === 'stale' ? { stale: true } : {}) })
        continue
      }
      const record = Object.hasOwn(edits, id) ? edited(original, edits[id]) : original
      const action = await validateAction(schemaFields(record), changes, record.origin)
      if ('invalid' in action) {
        const { reasons, stale } = action.invalid
        rejectedAsInvalid.push({ id, reasons, ...(stale ? { stale } : {}) })
        events.push({ ...record, status: stale ? 'stale' : 'pending', updatedAt, validationReasons: reasons })
        continue
      }
      const { paths = [], factId, intent, base: nextBase } = action.result
      if (intent) intents.push(intent)
      const approved: ProposalRecord = { ...record, status: record.editedAt ? 'edited_and_approved' : 'approved',
        updatedAt, validationReasons: undefined,
        appliedDiff: { paths, before: record.before, after: record.after, ...(factId ? { factId } : {}) } }
      addRemap(changes.factRemaps, approved)
      if (nextBase) {
        base = nextBase
        baseApproval = approved
      }
      applied.push(approved)
      events.push(approved)
    }

    const sampleSeed = applied.find(({ origin }) => origin.type === 'seed' && origin.ref === bundledSeedRef)
    const selectedBase = base ?? previousBase
    if (selectedBase) {
      const source = versionPath(selectedBase.id, selectedBase.version)
      const importApproval = applied.find(({ origin, action }) =>
        origin.type === 'import' && origin.ref === source && (action === 'add_fact' || action === 'update_fact'))
      const owner = baseApproval ?? importApproval
      if (owner) owner.appliedDiff!.paths.push(...await stageBaseBulletLibrary(changes, selectedBase))
    } else if (sampleSeed) {
      const path = 'profile/bullet_library.json'
      const baseline = await readJson<ResumeBody>(join(this.workspace.packageDir, 'templates', 'body_baseline.json'))
      const profile = await changes.readJson<Profile>('profile/profile.json')
      changes.setJson(path, approvedBulletLibrary(baseline, profile, changes.factRemaps.get(sampleSeed.origin.ref)))
      sampleSeed.appliedDiff!.paths.push(path)
    }

    const diff = await changes.contentChanges()
    const origins = new Set(applied.map(({ origin }) => origin.type))
    const summaries = applied.slice(0, 3).map(({ summary }) => singleLine(summary)).filter(Boolean)
    const message = 'Approved ' + applied.length + (applied.length === 1 ? ' change from ' : ' changes from ') +
      (origins.size === 1 ? [...origins][0] : 'multiple sources') + (summaries.length ? ': ' + summaries.join(', ') : '')
    const sha = await changes.commit(message, diff) ?? null
    const warnings: string[] = []
    if (sha) {
      const generatedOriginals = diff.flatMap(({ path, original }) =>
        original && /^runs\/[^/]+\/(?:run|body)\.json$/.test(path) ? [{ path, text: original.toString('utf8') }] : [])
      if (generatedOriginals.length) {
        try {
          await writeJsonAtomic(join(this.workspace.directory, 'proposals', 'run-undo', sha + '.json'), generatedOriginals)
        } catch (error) {
          warnings.push('Could not save the original generated run files for undo: ' + (error instanceof Error ? error.message : String(error)))
        }
      }
    }
    const touched = new Set(diff.map(({ path }) => path))
    for (const record of applied) {
      record.appliedDiff!.paths = record.appliedDiff!.paths.filter((path) => touched.has(path))
      if (sha && record.appliedDiff!.paths.length) record.commitSha = sha
    }
    await this.append(events)

    let baseCheck: BaseCheck | undefined
    if (base) {
      try { await syncBaseMetadata(this.workspace, previousBase) } catch (error) {
        warnings.push('Could not update the resume metadata: ' + (error instanceof Error ? error.message : String(error)))
      }
      baseCheck = await verifyBaseResume(this.workspace, base)
    }
    return { sha, applied, rejectedAsInvalid, intents, warnings, ...(baseCheck ? { baseCheck } : {}) }
  }

  undo(sha: string): Promise<string> {
    return serializeWorkspace(this.workspace, async () => {
      const previousBase = await readBaseSelection(this.workspace)
      const all = [...this.current(await this.history()).values()]
      const originalSha = all.find((record) => record.commitSha?.startsWith(sha.toLowerCase()))?.commitSha
      const snapshots = originalSha && /^[\da-f]{40,64}$/.test(originalSha) ? await readJsonIfExists<{ path: string; text: string }[]>(
        join(this.workspace.directory, 'proposals', 'run-undo', originalSha + '.json')) : undefined
      const undoSha = await this.workspace.git.undo(sha)
      // Git removes a file when the approved change first put it under version control.
      for (const { path, text } of snapshots ?? []) {
        if (!/^runs\/[\w][\w.-]{0,179}\/(?:run|body)\.json$/.test(path)) continue
        const file = join(this.workspace.directory, path)
        if (!await readOptional(file)) await writeAtomic(file, text)
      }
      const updatedAt = new Date().toISOString()
      const undone = all.filter(({ status, commitSha }) =>
        (status === 'approved' || status === 'edited_and_approved') && commitSha?.startsWith(sha.toLowerCase()))
      await this.append(undone.map((record) => ({ ...record, status: 'undone', updatedAt, undoSha })))
      await syncBaseMetadata(this.workspace, previousBase)
      return undoSha
    })
  }

  manualEdit(target: string, after: string | null, options: ManualOptions = {}): Promise<ApprovalResult> {
    return serializeWorkspace(this.workspace, async () => {
      const record = await this.manualProposal(target, after, options)
      await this.append([record])
      return this.approve([record.id], {})
    })
  }

  private async manualProposal(target: string, after: string | null, options: ManualOptions): Promise<ProposalRecord> {
    let { before, action, fact } = options
    if (!action) {
      if (target.startsWith('identity.')) action = 'update_identity'
      else if (target.startsWith('fact:')) action = target === 'fact:new' ? 'add_fact' : after === null ? 'archive_fact' : 'update_fact'
      else if (target === 'rules.md' || target === 'my_rules.md' || target.startsWith('rules.')) action = 'update_rule'
      else if (target === 'ats_rules' || target === 'ats_rules.md') action = 'update_ats_rules'
      else if (target === 'style_rules' || target === 'style_rules.md') action = 'update_style_rule'
      else if (target.startsWith('checks.')) action = 'update_check_weight'
      else if (target.startsWith('settings.')) action = 'update_setting'
      else if (target.startsWith('knob:') || /^run\..+\.knob:/.test(target)) action = 'update_template_knob'
      else if (target.startsWith('resume:')) action = 'set_base_resume'
      else if (target.startsWith('skill:')) action = 'move_skill'
      else if (target.startsWith('skills.')) action = after === null ? 'remove_skill' : 'add_skill'
      else if (target.startsWith('run.')) action = 'edit_run_bullet'
      else throw new Error('Select a valid manual action for this target.')
    }
    const id = randomUUID()
    if (action === 'add_fact' && options.newFact) {
      const { section, text, quote = text } = options.newFact
      fact = { id_suggestion: 'F', section, text, numbers: extractNumbers(text),
        source: { type: 'manual', ref: id, quote } }
      after = text
    }
    if (action === 'move_skill' && before === undefined) {
      before = currentSkillList(await this.workspace.read('profile/skills.json'), target.slice('skill:'.length))
      if (before === null) throw new Error('This skill is no longer in the inventory.')
    }
    if (action === 'update_identity' && before === undefined) {
      const identity = await this.workspace.read('profile/identity.json')
      before = currentIdentityValue(identity, target)
    }
    if (action === 'archive_fact' || action === 'update_fact') {
      const { facts } = await this.workspace.read('profile/profile.json')
      const current = facts.find((entry) => 'fact:' + entry.id === target && entry.status === 'active')
      if (before === undefined) before = current?.text
      if (!fact && action === 'update_fact' && current && after !== null) {
        fact = { id_suggestion: current.id, section: current.section, text: after, numbers: extractNumbers(after),
          source: { type: 'manual', ref: id, quote: after } }
      }
    }
    if (before === undefined && action === 'set_base_resume') before = (await readBaseSelection(this.workspace))?.id
    if (before === undefined && action === 'edit_run_bullet') {
      before = await currentRunBulletValue(target, after, new Changes(this.workspace))
    }
    if (before === undefined && action === 'update_check_weight') {
      const parts = /^checks\.([\w-]+)\.(weight|threshold|visible)$/.exec(target)
      const { checks } = await this.workspace.read('rules/ats_checks.json')
      const check = checks.find(({ id }) => id === parts?.[1])
      const value = check && parts ? check[parts[2]] : undefined
      before = value === undefined ? null : JSON.stringify(value)
    }
    if (before === undefined && action === 'update_setting') {
      const settings: Settings = await this.workspace.read('settings.json')
      const value = target.slice('settings.'.length).split('.').reduce<unknown>((node, key) =>
        node && typeof node === 'object' && Object.hasOwn(node, key) ? (node as Record<string, unknown>)[key] : undefined, settings)
      before = value === undefined ? null : JSON.stringify(value)
    }
    if (before === undefined && action === 'update_template_knob' && target.startsWith('knob:')) {
      const { layout_knobs: limits } = await this.workspace.read('settings.json')
      const key = target.slice('knob:'.length)
      const margin = /^margins_in\.(left|right|top|bottom)$/.exec(key)
      if (margin) before = JSON.stringify(limits.margins_in[margin[1] as 'left' | 'right' | 'top' | 'bottom'])
      else if (key === 'line_spacing' || key === 'bullet_gap_pt' || key === 'entry_gap_pt' || key === 'section_spacing_pt') {
        before = JSON.stringify(limits[key].default)
      }
    }
    if (before === undefined && action === 'update_rule' && target.startsWith('rules.') && target !== 'rules.md') {
      const rules: MyRules = await this.workspace.read('rules/my_rules.json')
      const key = target.slice('rules.'.length)
      before = Object.hasOwn(rules, key) ? JSON.stringify(rules[key as keyof MyRules]) : null
    }
    const markdownPath = ({
      update_ats_rules: 'rules/ats_rules.md', update_style_rule: 'rules/style_rules.md'
    } as const)[action as 'update_ats_rules' | 'update_style_rule'] ??
      (action === 'update_rule' && ['rules.md', 'my_rules.md'].includes(target) ? 'rules/my_rules.md' : undefined)
    if (before === undefined && markdownPath) before = await this.workspace.readText(markdownPath)
    const now = new Date().toISOString()
    return { id, target, action, before: before ?? null, after, fact: fact ?? null,
      summary: options.summary ?? 'Edit ' + target, reason: 'Direct edit.', confidence: 'high', questions: [],
      origin: { type: 'manual', ref: id }, status: 'pending', createdAt: now, updatedAt: now }
  }
}

export { ProposalStore as ProposalEngine }
