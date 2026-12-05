import { Fragment, type ReactNode } from 'react'

const inlinePattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|\[[^\]\n]+\]\([^\s)]+\))/g

function inline(text: string, links: boolean): ReactNode {
  return text.split(inlinePattern).map((part, index) => {
    if (index % 2 === 0) return part
    if (part.startsWith('`')) return <code key={index} className="rounded bg-subtle px-1 font-mono text-xs">{part.slice(1, -1)}</code>
    if (part.startsWith('**') || part.startsWith('__')) return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('*')) return <em key={index}>{part.slice(1, -1)}</em>
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part)
    if (link && links && link[2].startsWith('https://')) {
      return <a key={index} href={link[2]} target="_blank" rel="noopener noreferrer"
        className="text-accent underline underline-offset-2">{link[1]}</a>
    }
    return link ? <span key={index} className="text-accent">{link[1]} <span className="text-muted">({link[2]})</span></span> : part
  })
}

function MarkdownBlocks({ text, headingLevel, links }: { text: string; headingLevel: 2 | 3; links: boolean }) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3'
  const lines = text.replaceAll('\r\n', '\n').split('\n')
  const blocks: ReactNode[] = []
  const list = /^\s*(?:(\d+)[.)]|[-*+])\s+(.+)$/
  for (let i = 0; i < lines.length;) {
    const start = i
    const line = lines[i++]
    const heading = /^#{1,6}\s+(.+)$/.exec(line)
    const bullet = list.exec(line)
    if (!line.trim()) continue
    if (heading) {
      blocks.push(<Heading key={start} className="font-semibold text-foreground">{inline(heading[1], links)}</Heading>)
    } else if (bullet) {
      const ordered = !!bullet[1]
      const items = [bullet[2]]
      while (i < lines.length) {
        const next = list.exec(lines[i])
        if (!next || !!next[1] !== ordered) break
        items.push(next[2])
        i += 1
      }
      const Tag = ordered ? 'ol' : 'ul'
      blocks.push(<Tag key={start} start={ordered ? Number(bullet[1]) : undefined} className={(ordered ? 'list-decimal' : 'list-disc') + ' space-y-1 pl-5'}>
        {items.map((item, index) => <li key={index}>{inline(item, links)}</li>)}
      </Tag>)
    } else if (line.startsWith('> ')) {
      blocks.push(<blockquote key={start} className="border-l-2 border-border pl-3 text-muted">{inline(line.slice(2), links)}</blockquote>)
    } else {
      blocks.push(<p key={start} className="whitespace-pre-wrap">{inline(line, links)}</p>)
    }
  }
  return blocks
}

export function Markdown({ text, headingLevel = 3, links = false }: { text: string; headingLevel?: 2 | 3; links?: boolean }) {
  return <div className="min-w-0 space-y-2 [overflow-wrap:anywhere]">{text.split(/(```[^\n]*\n[\s\S]*?(?:\n```(?=\n|$)|$))/g).map((part, i) => {
    if (!part) return null
    if (i % 2 === 0) return <Fragment key={i}><MarkdownBlocks text={part} headingLevel={headingLevel} links={links} /></Fragment>
    const firstLine = part.indexOf('\n')
    const code = part.slice(firstLine + 1).replace(/\n```$/, '')
    return <pre key={i} tabIndex={0} className="max-w-full overflow-auto rounded-lg border border-border bg-canvas p-3 font-mono text-xs"><code>{code}</code></pre>
  })}</div>
}
