import { readFile } from 'node:fs/promises'
import type { TextItem } from 'pdfjs-dist/types/src/display/api'
import { paintText, type PaintedCharacter } from './paint'

export interface PdfTextItem {
  text: string
  x: number
  y: number
  width: number
  height: number
  fontSize: number
  fontName: string
  fillColor: string | null
  fillColors: string[]
  invisible: boolean
  hasEol: boolean
  typeface?: { family: string; bold: boolean; italic: boolean }
}

export interface PdfPageText {
  number: number
  width: number
  height: number
  text: string
  items: PdfTextItem[]
  offPageText: string[]
  rules?: { x: number; y: number; width: number; thickness: number }[]
}

export interface PdfText {
  pageCount: number
  pages: PdfPageText[]
  text: string
}

function matchPaint(items: TextItem[], characters: PaintedCharacter[]): PaintedCharacter[][] {
  const byFont = new Map<string, { text: string; paint: PaintedCharacter[]; cursor: number }>()
  for (const character of characters) {
    let font = byFont.get(character.font)
    if (!font) {
      font = { text: '', paint: [], cursor: 0 }
      byFont.set(character.font, font)
    }
    const char = character.char.normalize('NFKC')
    font.text += char
    for (let index = 0; index < char.length; index += 1) font.paint.push(character)
  }
  return items.map((item) => {
    const font = byFont.get(item.fontName)
    const text = item.str.replace(/\s/g, '').normalize('NFKC')
    if (!text || !font) return []
    const match = font.text.indexOf(text, font.cursor)
    if (match < 0) return []
    font.cursor = match + text.length
    return font.paint.slice(match, font.cursor)
  })
}

/** Page coordinates are points relative to the top left. y is the text baseline. */
export async function extractPdf(input: string | Uint8Array, { includeLayout = false } = {}): Promise<PdfText> {
  const { getDocument, OPS, Util } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const document = getDocument({
    data: new Uint8Array(typeof input === 'string' ? await readFile(input) : input),
    useSystemFonts: true,
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true
  })
  try {
    const pdf = await document.promise
    const pages: PdfPageText[] = []
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number)
      const viewport = page.getViewport({ scale: 1 })
      const [content, operators] = await Promise.all([
        page.getTextContent({ disableNormalization: true }),
        page.getOperatorList()
      ])
      const nativeItems = content.items.filter((item): item is TextItem => 'str' in item)
      const paint = paintText(operators, OPS, page.view)
      const matches = matchPaint(nativeItems, paint.characters)
      const items = nativeItems.map((item, index): PdfTextItem => {
        const matrix = Util.transform(viewport.transform, item.transform)
        const fillColors = [...new Set(matches[index].map(({ color }) => color))]
        const font = includeLayout && page.commonObjs.has(item.fontName) ? page.commonObjs.get(item.fontName) as
          { name?: string; bold?: boolean; black?: boolean; italic?: boolean } | undefined : undefined
        const family = font?.name ?? content.styles[item.fontName]?.fontFamily ?? item.fontName
        return {
          text: item.str, x: matrix[4], y: matrix[5],
          width: item.width * page.userUnit, height: item.height * page.userUnit,
          fontSize: Math.hypot(matrix[2], matrix[3]), fontName: item.fontName,
          fillColor: fillColors[0] ?? null, fillColors,
          invisible: matches[index].some(({ invisible }) => invisible),
          hasEol: item.hasEOL,
          ...(includeLayout ? { typeface: { family, bold: !!(font?.bold || font?.black || /bold|demi|cmt[ib]*bx|cmbx|heavy/i.test(family)),
            italic: !!(font?.italic || /italic|oblique|slanted|cmti|cmsl/i.test(family)) } } : {})
        }
      })
      const text = items.map((item) => item.text + (item.hasEol ? '\n' : '')).join('')
      const rules: NonNullable<PdfPageText['rules']> = []
      if (includeLayout) {
        let matrix = viewport.transform
        const stack: number[][] = []
        operators.fnArray.forEach((operator, index) => {
          const args = operators.argsArray[index]
          if (operator === OPS.save || operator === OPS.paintFormXObjectBegin) stack.push(matrix)
          if (operator === OPS.restore || operator === OPS.paintFormXObjectEnd) matrix = stack.pop() ?? matrix
          if (operator === OPS.transform) matrix = Util.transform(matrix, args)
          if (operator === OPS.paintFormXObjectBegin && args[0]) matrix = Util.transform(matrix, args[0])
          if (operator !== OPS.constructPath || !args[2] || (args[0] !== OPS.fill && args[0] !== OPS.stroke)) return
          const [left, bottom, right, top] = args[2] as number[]
          const [a, b, c, d, e, f] = matrix
          const [x1, y1] = [a * left + c * bottom + e, b * left + d * bottom + f]
          const [x2, y2] = [a * right + c * top + e, b * right + d * top + f]
          const thickness = Math.abs(y2 - y1)
          const width = Math.abs(x2 - x1)
          if (width >= 30 && thickness <= 3) rules.push({ x: Math.min(x1, x2), y: Math.min(y1, y2), width, thickness })
        })
      }
      pages.push({ number, width: viewport.width, height: viewport.height, text, items, offPageText: paint.offPageText,
        ...(includeLayout ? { rules } : {}) })
      page.cleanup()
    }
    return { pageCount: pages.length, pages, text: pages.map(({ text }) => text).join('\n') }
  } finally {
    await document.destroy()
  }
}

export function normalizePdfText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}
