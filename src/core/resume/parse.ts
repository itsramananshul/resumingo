import type { ResumeBody, ResumeBullet } from '../../shared/types'

const escapes: Record<string, string> = {
  textbackslash: '\\',
  textasciitilde: '~',
  textasciicircum: '^',
  textbar: '|'
}

function group(source: string, offset: number): { value: string; end: number } {
  const start = offset + /^\s*/.exec(source.slice(offset))![0].length
  if (source[start] !== '{') throw new Error('Expected a braced LaTeX argument near ' + source.slice(start, start + 40))
  let depth = 1
  for (let index = start + 1; index < source.length; index += 1) {
    const char = source[index]
    if (char === '\\' && /[{}\\]/.test(source[index + 1] ?? '')) {
      index += 1
    } else if (char === '{') {
      depth += 1
    } else if (char === '}' && --depth === 0) {
      return { value: source.slice(start + 1, index), end: index + 1 }
    }
  }
  throw new Error('Unclosed LaTeX group near ' + source.slice(start, start + 40))
}

function decode(source: string, bold = false): string {
  const tokens = /\\(?:(textbackslash)(?:\{\}|\\\{\\\})|(textasciitilde|textasciicircum|textbar)\{\}|([&%$#_{}])|(textbf)\b)/g
  let text = ''
  let end = 0
  for (let match = tokens.exec(source); match; match = tokens.exec(source)) {
    text += source.slice(end, match.index)
    end = tokens.lastIndex
    if (match[4] && bold) {
      const argument = group(source, end)
      text += '**' + decode(argument.value) + '**'
      end = tokens.lastIndex = argument.end
    } else {
      const escaped = match[1] ?? match[2]
      text += escaped ? escapes[escaped] : match[3] ?? match[0]
    }
  }
  return text + source.slice(end)
}

function args(source: string, offset: number, count: number): { values: string[]; end: number } {
  const values: string[] = []
  let end = offset
  for (let index = 0; index < count; index += 1) {
    const argument = group(source, end)
    values.push(decode(argument.value))
    end = argument.end
  }
  return { values, end }
}

function bullets(source: string): ResumeBullet[] {
  return Array.from(source.matchAll(/^[ \t]*\\resumeItem\b/gm), (match) => ({
    text: decode(group(source, match.index + match[0].length).value, true),
    facts: []
  }))
}

function subheadings(section: string): { fields: string[]; bullets: ResumeBullet[] }[] {
  const entries = [...section.matchAll(/^[ \t]*\\resumeSubheading\b/gm)]
  return entries.map((entry, index) => {
    const { values, end } = args(section, entry.index + entry[0].length, 4)
    return { fields: values, bullets: bullets(section.slice(end, entries[index + 1]?.index)) }
  })
}

function projects(section: string): ResumeBody['projects'] {
  const entries = [...section.matchAll(/^[ \t]*\\item[ \t]*$/gm)]
  return entries.map((entry, index) => {
    const source = section.slice(entry.index, entries[index + 1]?.index)
    const name = /^[ \t]*\\textbf\b/m.exec(source)
    if (!name) throw new Error('Missing project name in LaTeX body.')
    const nameGroup = group(source, name.index + name[0].length)
    const date = /^\s*&\s*\\textbf\b/.exec(source.slice(nameGroup.end))
    if (!date) throw new Error('Missing project date in LaTeX body.')
    const dateGroup = group(source, nameGroup.end + date[0].length)
    const subtitle = /\\emph\b/.exec(source.slice(dateGroup.end))
    if (!subtitle) throw new Error('Missing project subtitle in LaTeX body.')
    return {
      name: decode(nameGroup.value),
      date: decode(dateGroup.value.replace(/^\\small\s*/, '')),
      subtitle: decode(group(source, dateGroup.end + subtitle.index + subtitle[0].length).value),
      bullets: bullets(source)
    }
  })
}

function rows(section: string): { label: string; value: string }[] {
  return Array.from(section.matchAll(/^[ \t]*\\textbf\b/gm), (row) => {
    const { values: [label, value] } = args(section, row.index + row[0].length, 2)
    return { label, value: value.replace(/^:\s?/, '') }
  })
}

/** Parse the same structured section and entry commands emitted by renderBody. */
export function parseBody(tex: string): ResumeBody {
  const headings = [...tex.matchAll(/^[ \t]*\\section\b/gm)]
  const sections = new Map(headings.map((heading, index) => {
    const { value, end } = group(tex, heading.index + heading[0].length)
    return [decode(value).toLowerCase(), tex.slice(end, headings[index + 1]?.index)] as const
  }))
  const education = subheadings(sections.get('education') ?? '')[0]
  const skills = sections.get('technical skills') ?? sections.get('skills')
  if (!education || !sections.has('experience') || skills === undefined) {
    throw new Error('Expected Education, Experience and Technical Skills in the LaTeX body.')
  }
  const summarySource = tex.slice(0, headings[0]?.index)
  const summary = /^[ \t]*(\{\\small\b)/m.exec(summarySource)
  const [school, location, degree_line, date] = education.fields

  return {
    summary: summary ? {
      text: decode(group(summarySource, summary.index + summary[0].indexOf('{'))
        .value.replace(/^\\small\s/, ''), true),
      facts: []
    } : null,
    education: { school, location, degree_line, date, bullets: education.bullets },
    experience: subheadings(sections.get('experience')!).map(({ fields, bullets }) => {
      const [org, location, title, dates] = fields
      return { org, location, title, dates, bullets }
    }),
    projects: projects(sections.get('projects') ?? ''),
    awards: rows(sections.get('awards & honors') ?? sections.get('awards') ?? '')
      .map(({ label, value }) => ({ label, text: value })),
    skills: rows(skills).map(({ label, value }) => ({ label, items: value })),
    notes: ''
  }
}
