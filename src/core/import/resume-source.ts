import type { Identity, ResumeBody, ResumeBullet } from '../../shared/types'
import { bodyBullets } from '../resume/body-paths'

function searchable(source: string, latex: boolean): { text: string; starts: number[]; ends: number[] } {
  let text = ''
  const starts: number[] = []
  const ends: number[] = []
  const tokens = latex
    ? /\\textbar\{\}|\\(?:textbf|textit|emph)\{|\\[&%$#_{}]|[{}]|\s+|[^]/g
    : /\*\*|\s+|[^]/g
  for (const token of source.matchAll(tokens)) {
    const raw = token[0]
    let value = raw
    if (latex) {
      if (raw === '\\textbar{}') value = '|'
      else if (raw.startsWith('\\') && raw.length === 2) value = raw[1]
      else if (raw.endsWith('{') || raw === '}') continue
    } else if (raw === '**') continue
    if (/^\s+$/.test(raw)) {
      if (!text || text.endsWith(' ')) continue
      value = ' '
    }
    text += value
    for (let index = 0; index < value.length; index += 1) {
      starts.push(token.index)
      ends.push(token.index + raw.length)
    }
  }
  return { text: text.trimEnd(), starts, ends }
}

export function cleanText(source: string): string {
  return searchable(source, false).text
}

export function sourceFinder(source: string, latex: boolean): (quote: string) => string | undefined {
  const searchableSource = searchable(source, latex)
  return (quote) => {
    if (!quote.trim()) return undefined
    if (source.includes(quote)) return quote
    const candidate = searchable(quote, latex && /\\[A-Za-z]/.test(quote)).text.replace(/\*\*/g, '')
    if (!candidate) return undefined
    const index = searchableSource.text.indexOf(candidate)
    return index < 0 ? undefined : source.slice(searchableSource.starts[index], searchableSource.ends[index + candidate.length - 1])
  }
}

export function deriveIdentity(body: ResumeBody, header: string, fallbackName: string): Identity {
  const name = /\{\\(?:huge|Huge|LARGE)\s+\\(?:scshape|bfseries)\s+([^{}\\]+)\}/.exec(header)?.[1]?.trim()
  const { school, degree_line, date } = body.education
  const gpa = /\bGPA:?\s*(\d+(?:\.\d+)?)/i.exec(degree_line)?.[1] ?? ''
  const degree = degree_line.replace(/\s*\|?\s*\bGPA:?.*$/i, '').trim()
  return { name: name ?? fallbackName, education: { school, degree, gpa, graduation: date },
    roles: body.experience.map(({ org, title, dates }) => ({ org, title, dates })) }
}

export function withModelFactIds(body: ResumeBody, model: ResumeBody): ResumeBody {
  const modelBullets = [...(model.summary ? [model.summary] : []), ...bodyBullets(model)]
  const matching = new Map<string, ResumeBullet>()
  for (const bullet of modelBullets) matching.set(cleanText(bullet.text), bullet)
  const update = (bullet: ResumeBullet): ResumeBullet => ({
    ...bullet, facts: matching.get(cleanText(bullet.text))?.facts ?? []
  })
  const block = <T extends { bullets: ResumeBullet[] }>(value: T): T =>
    ({ ...value, bullets: value.bullets.map(update) })
  return { ...body, summary: body.summary ? update(body.summary) : null, education: block(body.education),
    experience: body.experience.map(block), projects: body.projects.map(block) }
}
