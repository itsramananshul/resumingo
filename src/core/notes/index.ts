import { randomUUID } from 'node:crypto'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Proposal, ProposalRecord } from '../../shared/types'
import { extractNumbers } from '../import/seed'
import type { ModelRunOptions, ModelService } from '../models/types'
import { buildPromptContext } from '../prompts'
import { ProposalStore, proposalSchemaErrors, TARGET_FORMATS_APPENDIX, type ProposalInput } from '../proposals'
import { containsQuote } from '../proposals/evidence'
import { readOptional, safeId, serializeWorkspace } from '../proposals/storage'
import type { Workspace } from '../workspace'
import { writeAtomic, writeJsonAtomic } from '../workspace/storage'

export interface NoteEntry {
  id: string
  title: string
  date: string
  text: string
}

interface ModelExtraction {
  summary: string
  proposals: Proposal[]
  questions: string[]
}

export interface NoteExtraction {
  entryId: string
  extractedAt: string
  summary: string
  proposals: ProposalRecord[]
  questions: string[]
  dropped: { proposal: Proposal; reason: string }[]
}

type ExtractOptions = Pick<ModelRunOptions, 'signal' | 'onLog' | 'timeoutMs'>

function encode(note: NoteEntry): string {
  return '---\ntitle: ' + JSON.stringify(note.title) + '\ndate: ' + note.date + '\n---\n' + note.text
}

function decode(id: string, source: string): NoteEntry {
  const match = /^---\r?\ntitle:[ \t]*(.*?)\r?\ndate:[ \t]*(.*?)\r?\n---\r?\n/.exec(source)
  if (!match) throw new Error('The note front matter must contain a title and date.')
  let title = match[1]
  if (title.startsWith('"') && title.endsWith('"')) title = JSON.parse(title) as string
  return { id, title, date: match[2], text: source.slice(match[0].length) }
}

export function chunkNote(text: string, maxLength = 12_000): string[] {
  if (!Number.isSafeInteger(maxLength) || maxLength < 2) throw new Error('Invalid note chunk size.')
  const chunks: string[] = []
  for (let cursor = 0; cursor < text.length;) {
    let end = Math.min(text.length, cursor + maxLength)
    if (end < text.length) {
      const window = text.slice(cursor, end)
      const paragraphs = [...window.matchAll(/\r?\n[ \t]*\r?\n/g)]
      const last = paragraphs.at(-1)
      if (last) end = cursor + last.index + last[0].length
      else {
        const space = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\n'))
        if (space > maxLength / 2) end = cursor + space + 1
        else if (/^[\uDC00-\uDFFF]$/.test(text[end])) end -= 1
      }
    }
    chunks.push(text.slice(cursor, end))
    cursor = end
  }
  return chunks
}

function key(proposal: ProposalInput): string {
  const target = proposal.action === 'add_fact' ? proposal.fact?.section : proposal.target
  return JSON.stringify([proposal.action, target, proposal.before, proposal.after])
}

function sourced(input: Proposal, text: string, id: string): ProposalInput | string {
  if (!['add_fact', 'update_fact', 'add_skill', 'move_skill', 'update_rule'].includes(input.action)) {
    return 'This action is unavailable for note proposals.'
  }
  const fact = input.fact
  if (!fact) return ['add_fact', 'update_fact'].includes(input.action) ? 'A fact and source quote are required.' : input
  if (fact.source.type !== 'brain_dump') return 'Source must be this note entry.'
  if (!containsQuote(text, fact.source.quote)) return 'Quote not found in this note.'
  const evidence = new Set(extractNumbers(fact.source.quote))
  const used = [...new Set(extractNumbers(fact.text))]
  if (used.some((number) => !evidence.has(number))) return 'A number in the fact is missing from the source quote.'
  return { ...input, fact: { ...fact, numbers: used, source: { type: 'brain_dump', ref: id, quote: fact.source.quote } } }
}

export class NotesStore {
  private readonly extractionQueue = new Map<string, Promise<NoteExtraction>>()

  constructor(readonly workspace: Workspace, readonly models: ModelService,
    readonly proposals = new ProposalStore(workspace)) {}

  private path(id: string, suffix = '.md'): string {
    return join(this.workspace.directory, 'notes', safeId(id) + suffix)
  }

  async get(id: string): Promise<NoteEntry | undefined> {
    const contents = await readOptional(this.path(id))
    return contents && decode(id, contents.toString('utf8'))
  }

  async list(): Promise<NoteEntry[]> {
    const files = await readdir(join(this.workspace.directory, 'notes'), { withFileTypes: true })
    const entries = await Promise.all(files.filter((file) => file.isFile() && file.name.endsWith('.md'))
      .map(({ name }) => this.get(name.slice(0, -3))))
    return entries.filter((entry): entry is NoteEntry => entry !== undefined)
      .sort((left, right) => right.date.localeCompare(left.date))
  }

  create(title: string, text = ''): Promise<NoteEntry> {
    return serializeWorkspace(this.workspace, async () => {
      const result = { id: randomUUID(), title: title.trim() || 'Untitled', date: new Date().toISOString(), text }
      await writeAtomic(this.path(result.id), encode(result))
      return result
    })
  }

  save(id: string, update: Partial<Pick<NoteEntry, 'title' | 'text'>>): Promise<NoteEntry> {
    return serializeWorkspace(this.workspace, async () => {
      const current = await this.requiredNote(id)
      const result = { ...current, ...update }
      await writeAtomic(this.path(id), encode(result))
      return result
    })
  }

  delete(id: string): Promise<void> {
    return serializeWorkspace(this.workspace, async () => {
      await Promise.all([
        rm(this.path(id), { force: true }), rm(this.path(id, '.extraction.json'), { force: true }),
        rm(join(this.workspace.directory, 'notes', 'logs', safeId(id)), { force: true, recursive: true })
      ])
    })
  }

  private async requiredNote(id: string): Promise<NoteEntry> {
    const current = await this.get(id)
    if (!current) throw new Error('The note does not exist.')
    return current
  }

  extract(id: string, options: ExtractOptions = {}): Promise<NoteExtraction> {
    const key = safeId(id).toLowerCase()
    const prior = this.extractionQueue.get(key)
    const result = (prior ?? Promise.resolve()).then(
      () => this.extractNote(id, options), () => this.extractNote(id, options)
    )
    this.extractionQueue.set(key, result)
    const release = (): void => {
      if (this.extractionQueue.get(key) === result) this.extractionQueue.delete(key)
    }
    void result.then(release, release)
    return result
  }

  private async extractNote(id: string, options: ExtractOptions): Promise<NoteExtraction> {
    options.signal?.throwIfAborted()
    const entry = await this.requiredNote(id)
    const requestId = randomUUID()
    const vars = await buildPromptContext(this.workspace)
    const inputs = new Map<string, ProposalInput>()
    const questions = new Set<string>()
    const summaries = new Set<string>()
    const dropped: NoteExtraction['dropped'] = []
    const chunks = chunkNote(entry.text)
    for (const [index, chunk] of chunks.entries()) {
      options.signal?.throwIfAborted()
      if (!chunk.trim()) continue
      const { json } = await this.models.runRole<ModelExtraction>('note_extractor', '08_brain_dump', {
        ...vars, ENTRY_ID: id, ENTRY_DATE: entry.date, NOTE_TEXT: chunk
      }, { ...options, cwd: this.workspace.directory,
        appendix: TARGET_FORMATS_APPENDIX + (chunks.length > 1 ?
          '\nThis is chunk ' + (index + 1) + ' of ' + chunks.length + ' of the same note.' : ''),
        logDir: join(this.workspace.directory, 'notes', 'logs', id, requestId), label: 'chunk_' + (index + 1) })
      if (json.summary.trim()) summaries.add(json.summary)
      for (const question of json.questions) questions.add(question)
      for (const proposal of json.proposals) {
        const errors = await proposalSchemaErrors(proposal, this.workspace)
        if (errors.length) {
          dropped.push({ proposal: proposal ?? {}, reason: 'Invalid proposal schema. ' + errors.join(', ') })
          continue
        }
        for (const question of proposal.questions) questions.add(question)
        const candidate = sourced(proposal, entry.text, id)
        if (typeof candidate === 'string') {
          dropped.push({ proposal, reason: candidate })
          continue
        }
        const existing = inputs.get(key(candidate))
        if (existing) existing.questions = [...new Set([...existing.questions, ...candidate.questions])]
        else inputs.set(key(candidate), candidate)
      }
    }
    options.signal?.throwIfAborted()
    if ((await this.requiredNote(id)).text !== entry.text) {
      throw new Error('The note changed during extraction. Extract again to review the latest text.')
    }
    const pending = new Map((await this.proposals.listPending())
      .filter(({ origin }) => origin.type === 'notes' && origin.ref === id)
      .map((proposal) => [key(proposal), proposal]))
    const existing: ProposalRecord[] = []
    const fresh = [...inputs].flatMap(([signature, input]) => {
      const proposal = pending.get(signature)
      if (!proposal) return [input]
      existing.push(proposal)
      return []
    })
    const records = await this.proposals.addProposals({ type: 'notes', ref: id }, fresh)
    const result = { entryId: id, extractedAt: new Date().toISOString(), summary: [...summaries].join('\n\n'),
      proposals: [...existing, ...records], questions: [...questions], dropped }
    await serializeWorkspace(this.workspace, async () => {
      await this.requiredNote(id)
      await writeJsonAtomic(this.path(id, '.extraction.json'), result)
    })
    return result
  }

  async answerQuestion(id: string, question: string, answer: string, options: ExtractOptions = {}): Promise<NoteExtraction> {
    if (!question.trim() || !answer.trim()) throw new Error('Enter both the question and the answer.')
    await serializeWorkspace(this.workspace, async () => {
      const entry = await this.requiredNote(id)
      const prefix = entry.text ? entry.text + (entry.text.endsWith('\n\n') ? '' : entry.text.endsWith('\n') ? '\n' : '\n\n') : ''
      entry.text = prefix + 'Q: ' + question + '\nA: ' + answer + '\n'
      await writeAtomic(this.path(id), encode(entry))
    })
    return this.extract(id, options)
  }
}
