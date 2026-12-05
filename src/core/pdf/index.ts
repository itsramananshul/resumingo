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
}

export interface PdfPageText {
  number: number
  width: number
  height: number
  text: string
  items: PdfTextItem[]
  offPageText: string[]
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
export async function extractPdf(input: string | Uint8Array): Promise<PdfText> {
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
        return {
          text: item.str, x: matrix[4], y: matrix[5],
          width: item.width * page.userUnit, height: item.height * page.userUnit,
          fontSize: Math.hypot(matrix[2], matrix[3]), fontName: item.fontName,
          fillColor: fillColors[0] ?? null, fillColors,
          invisible: matches[index].some(({ invisible }) => invisible),
          hasEol: item.hasEOL
        }
      })
      const text = items.map((item) => item.text + (item.hasEol ? '\n' : '')).join('')
      pages.push({ number, width: viewport.width, height: viewport.height, text, items, offPageText: paint.offPageText })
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
