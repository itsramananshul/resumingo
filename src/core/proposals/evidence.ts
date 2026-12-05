import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChatMessage, Proposal, ProposalOrigin } from '../../shared/types'
import type { ResumeMeta } from '../import/base'
import { parseSeedFacts } from '../import/seed'
import type { Workspace } from '../workspace'
import { readJsonIfExists } from '../workspace/storage'
import { readJsonLines, readOptional, safeId } from './storage'

export function containsQuote(text: string, quote: string): boolean {
  const normalize = (value: string) => value.trim().replace(/\s+/g, ' ')
  const needle = normalize(quote)
  return Boolean(needle && normalize(text).includes(needle))
}

async function files(directory: string) {
  return readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
}

async function resumeSources(workspace: Workspace, ref: string, origin?: ProposalOrigin): Promise<string[]> {
  const read = async (version: string) => {
    const match = /^resumes\/([^/]+)\/versions\/([^/]+)$/.exec(version)
    if (!match) return undefined
    return (await readOptional(join(workspace.directory, 'resumes', safeId(match[1]),
      'versions', safeId(match[2]), 'extracted.txt')))?.toString('utf8')
  }
  if (origin?.type === 'import') {
    const text = await read(origin.ref)
    return text === undefined ? [] : [text]
  }
  const direct = await read(ref)
  if (direct !== undefined) return [direct]
  const directory = join(workspace.directory, 'resumes')
  const sources: string[] = []
  for (const entry of await files(directory)) {
    if (!entry.isDirectory()) continue
    const meta = await readJsonIfExists<ResumeMeta>(join(directory, entry.name, 'meta.json'))
    for (const version of meta?.versions ?? []) {
      if (version.id !== ref && version.name !== ref) continue
      const text = await read('resumes/' + entry.name + '/versions/' + version.id)
      if (text !== undefined) sources.push(text)
    }
  }
  return sources
}

export async function verifyFactSource(proposal: Proposal, workspace: Workspace, origin?: ProposalOrigin): Promise<void> {
  if (!proposal.fact) return
  const { type, ref, quote } = proposal.fact.source
  if (origin?.type === 'chat' && type !== 'chat') throw new Error('Source must be your chat message.')
  if (origin?.type === 'notes' && (type !== 'brain_dump' || ref !== origin.ref)) {
    throw new Error('Source must be this note entry.')
  }
  if (type === 'manual') return
  let sources: string[] = []
  if (type === 'seed') {
    const isFolderSeed = origin?.type === 'seed' && /^seed-folder\/[a-f0-9]{64}$/.test(origin.ref)
    const seedPath = isFolderSeed && /^profile\/seed-sources\/[a-f0-9]{64}\.md$/.test(ref)
      ? join(workspace.directory, ref) : join(workspace.packageDir, 'data', 'seed', 'seed_profile.md')
    const seed = await readFile(seedPath, 'utf8')
    if (containsQuote(seed, quote) || parseSeedFacts(seed).some(({ text }) => containsQuote(text, quote))) return
    throw new Error('Source quote not found in the seed profile.')
  }
  if (type === 'resume') sources = await resumeSources(workspace, ref, origin)
  if (type === 'brain_dump') {
    const raw = (await readOptional(join(workspace.directory, 'notes', safeId(ref) + '.md')))?.toString('utf8')
    if (raw !== undefined) sources = [raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')]
  }
  if (type === 'chat') {
    const directory = join(workspace.directory, 'chat')
    for (const entry of await files(directory)) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
      const messages = await readJsonLines<ChatMessage>(join(directory, entry.name))
      if (origin?.type === 'chat' && !messages.some(({ id, role }) => id === origin.ref && role === 'user')) continue
      const message = messages.find(({ id }) => id === ref)
      if (message) sources.push(message.role === 'user' ? message.text : '')
    }
  }
  if ((sources.length || origin?.type === 'import' || origin?.type === 'chat' || origin?.type === 'notes') &&
      !sources.some((text) => containsQuote(text, quote))) {
    throw new Error('Source quote not found in the referenced ' + (type === 'brain_dump' ? 'note' : type) + '.')
  }
}
