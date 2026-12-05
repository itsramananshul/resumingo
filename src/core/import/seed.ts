import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Fact, Identity, Skills } from '../../shared/types'
import { readJson } from '../workspace/storage'

export function extractNumbers(text: string): string[] {
  return (text.match(/\d[\d,.]*\+?/g) ?? []).map((number) => number.replace(/[,.+]$/, ''))
}

function cells(line: string): string[] {
  if (!line.trim().startsWith('|')) return []
  return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'))
}

function sectionName(raw: string): string {
  return raw.replace(/^\d+\.\s*/, '').replace(/\s+\([A-Z]+\)(?=:|$).*$/, '')
    .replace(/\s+\(as on .*\)$/, '')
}

export function parseSeedFacts(markdown: string, timestamp = '1970-01-01T00:00:00.000Z',
  ref = 'data/seed/seed_profile.md'): Fact[] {
  const facts: Fact[] = []
  let section = ''
  let subsection = ''
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^(##|###)\s+(.+)/.exec(line)
    if (heading) {
      if (heading[1] === '##') {
        section = sectionName(heading[2])
        subsection = ''
      } else {
        subsection = sectionName(heading[2])
      }
      continue
    }
    const [id, quote] = cells(line)
    if (!id || !/^[A-Z]+\d+$/.test(id) || !quote || /_\([^)]*(?:fills this in|to fill in)[^)]*\)_/i.test(quote)) continue
    const text = quote.replace(/\*\*/g, '').replace(/\x60([^\x60]+)\x60/g, '$1')
    facts.push({
      id,
      section: [section, subsection].filter(Boolean).join('/'),
      text,
      numbers: [...new Set(extractNumbers(text))],
      sources: [{ type: 'seed', ref, quote }],
      status: 'active',
      created: timestamp,
      updated: timestamp
    })
  }
  return facts
}

function evidence(text: string): string[] {
  return text.replace(/\([^)]*\)/g, '').match(/\b[A-Z]+\d+\b/g) ?? []
}

export function parseSeedSkills(markdown: string): Skills {
  const sections = new Map<number, string>()
  const headings = [...markdown.matchAll(/^##\s+(\d+)\.[^\r\n]*/gm)]
  headings.forEach((heading, index) => {
    sections.set(Number(heading[1]), markdown.slice(heading.index + heading[0].length, headings[index + 1]?.index))
  })
  const skillRows = (section: number) =>
    (sections.get(section) ?? '').split(/\r?\n/).map(cells)
      .filter(([name, value]) => name && value && !/^(Skill|Competency|-+)$/.test(name))
  const forbidden = (sections.get(3) ?? '').split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('These') && !line.startsWith('_'))
    .join(', ')
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+unless\b.*$/i, '')
    .split(',').map((name) => name.trim()).filter(Boolean)

  return {
    verified: skillRows(1).map(([skill, category, refs]) => ({ skill, category, evidence: evidence(refs ?? '') })),
    comfortable: skillRows(2).map(([skill, evidenceText]) => ({
      skill, category: '', evidence: [evidenceText]
    })),
    never_claim: [...new Set(forbidden)],
    soft: skillRows(4).map(([competency, refs]) => ({ competency, evidence: evidence(refs) }))
  }
}

export const bundledSeedRef = 'data/seed'

export function seedOriginRef(directory?: string): string {
  return directory ? 'seed-folder/' + createHash('sha256').update(directory).digest('hex') : bundledSeedRef
}

export async function loadSeed(packageDir: string, timestamp?: string, sourceDirectory?: string): Promise<{
  facts: Fact[]
  skills: Skills
  identity: Identity
  source?: { ref: string; markdown: string }
}> {
  const directory = sourceDirectory ?? join(packageDir, bundledSeedRef)
  const [profile, inventory, identity] = await Promise.all([
    readFile(join(directory, 'seed_profile.md'), 'utf8'),
    readFile(join(directory, 'skills_inventory.md'), 'utf8'),
    readJson<Identity>(join(directory, 'identity.json'))
  ])
  // These are candidates for import review. The workspace is not modified here.
  const { name, education, roles, contact } = identity
  const source = sourceDirectory ? {
    ref: 'profile/seed-sources/' + createHash('sha256').update(profile).digest('hex') + '.md',
    markdown: profile
  } : undefined
  return {
    facts: parseSeedFacts(profile, timestamp, source?.ref),
    skills: parseSeedSkills(inventory),
    identity: { name, education, roles, ...(contact ? { contact } : {}) },
    ...(source ? { source } : {})
  }
}
