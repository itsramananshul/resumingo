import type { ResumeBody } from '../../shared/types'
import { bodyBullets } from '../resume/body-paths'
import type { PdfPageText, PdfText, PdfTextItem } from './index'

export interface PdfLine {
  y: number
  x: number
  text: string
  items: PdfTextItem[]
}

export function groupLines(page: PdfPageText, tolerance = 1.9): PdfLine[] {
  const lines: PdfLine[] = []
  const sortedItems = page.items.filter(({ text }) => text.trim()).sort((a, b) => a.y - b.y)
  for (const item of sortedItems) {
    const last = lines.at(-1)
    if (last && Math.abs(last.y - item.y) <= tolerance) {
      last.items.push(item)
    } else {
      lines.push({ y: item.y, x: item.x, text: '', items: [item] })
    }
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x)
    line.x = line.items[0].x
    line.text = line.items.map((item, index) => {
      const prior = line.items[index - 1]
      if (!prior) return item.text
      const gap = item.x - (prior.x + prior.width)
      return (gap > Math.max(1.35, Math.min(prior.fontSize, item.fontSize) * 0.14) && !/^\s/.test(item.text) && !/\s$/.test(prior.text) ? ' ' : '') + item.text
    }).join('').trim()
  }
  return lines
}

export const standardHeading = /^(?:Education|Experience|Projects|Awards(?:\s*&\s*Honors)?|(?:Technical\s+)?Skills)$/i
const bulletStart = /^[\u2022\u25CF\u25E6\u2023](?:\s|$)/u
const words = (text: string): number => (text.match(/[\p{L}\p{N}][\p{L}\p{N}’'+.#/-]*/gu) ?? []).length

export interface LayoutCheck {
  ok: boolean
  pageCount: number
  overflowLines: number
  orphans: { path: string; page: number; line: string; words: number }[]
  freeLinesAtBottom: { page: number; lines: number }[]
}

export function checkLayout(
  pdf: PdfText, body: ResumeBody, options: { bottomMarginPt?: number } = {}
): LayoutCheck {
  const paths = bodyBullets(body)
  const orphans: LayoutCheck['orphans'] = []
  const freeLinesAtBottom: LayoutCheck['freeLinesAtBottom'] = []
  let active: { index: number; lines: PdfLine[]; page: number } | undefined
  let bulletIndex = 0
  let overflowLines = 0

  function finish(): void {
    if (!active || active.lines.length < 2) return
    const line = active.lines.at(-1)!.text
    const count = words(line)
    const path = paths[active.index]?.where
    if (path && count >= 1 && count <= 2) {
      orphans.push({ path, page: active.page, line, words: count })
    }
  }

  for (const page of pdf.pages) {
    const lines = groupLines(page)
    if (page.number > 1) overflowLines += lines.length
    for (const line of lines) {
      if (bulletStart.test(line.text)) {
        finish()
        active = { index: bulletIndex++, lines: [line], page: page.number }
      } else if (active && (standardHeading.test(line.text) || line.x <= active.lines[0].x + 1)) {
        finish()
        active = undefined
      } else if (active) {
        active.lines.push(line)
        active.page = page.number
      }
    }

    const steps = lines.slice(1).map((line, index) => line.y - lines[index].y)
      .filter((distance) => distance >= 5 && distance <= 18).sort((a, b) => a - b)
    const leading = steps[Math.floor(steps.length / 2)] ?? 11
    const free = page.height - (options.bottomMarginPt ?? 21.6) - (lines.at(-1)?.y ?? 0)
    freeLinesAtBottom.push({ page: page.number, lines: Math.max(0, Math.floor(free / leading)) })
  }
  finish()
  return { ok: pdf.pageCount === 1 && !orphans.length, pageCount: pdf.pageCount, overflowLines, orphans, freeLinesAtBottom }
}
