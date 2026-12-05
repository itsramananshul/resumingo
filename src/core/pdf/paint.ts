import type { PDFOperatorList } from 'pdfjs-dist/types/src/display/api'

type Matrix = [number, number, number, number, number, number]
type Operators = typeof import('pdfjs-dist').OPS

const unit: Matrix = [1, 0, 0, 1, 0, 0]

function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]
  ]
}

const translate = (matrix: Matrix, x: number, y: number): Matrix =>
  multiply(matrix, [1, 0, 0, 1, x, y])

interface PaintState {
  ctm: Matrix
  fillColor: string
  strokeColor: string
  fillAlpha: number
  strokeAlpha: number
  font: string
  fontSize: number
  rise: number
  leading: number
  charSpacing: number
  wordSpacing: number
  scale: number
  mode: number
}

interface Glyph {
  unicode: string
  width: number
  isSpace: boolean
}

export interface PaintedCharacter {
  char: string
  font: string
  color: string
  invisible: boolean
}

export interface TextPaint {
  characters: PaintedCharacter[]
  offPageText: string[]
}

export function paintText(operators: PDFOperatorList, ops: Operators, view: number[]): TextPaint {
  const characters: PaintedCharacter[] = []
  const offPageText: string[] = []
  let state: PaintState = {
    ctm: unit, fillColor: '#000000', strokeColor: '#000000', fillAlpha: 1, strokeAlpha: 1,
    font: '', fontSize: 0, rise: 0, leading: 0, charSpacing: 0, wordSpacing: 0, scale: 1, mode: 0
  }
  let textMatrix = unit
  let lineMatrix = unit
  const stack: PaintState[] = []

  function move(x: number, y: number): void {
    textMatrix = lineMatrix = translate(lineMatrix, x, y)
  }

  function show(glyphs: (Glyph | number)[]): void {
    let outside = ''
    const matrix = translate(multiply(state.ctm, textMatrix), 0, state.rise)
    let advance = 0
    const color = (state.mode & 3) === 1 ? state.strokeColor : state.fillColor
    const invisible = (state.mode & 3) === 3 ||
      ((state.mode & 3) === 1 ? state.strokeAlpha === 0 : state.fillAlpha === 0 &&
        ((state.mode & 3) !== 2 || state.strokeAlpha === 0))

    for (const glyph of glyphs) {
      if (typeof glyph === 'number') {
        advance -= glyph * state.fontSize * state.scale / 1000
        continue
      }
      const width = glyph.width * state.fontSize * state.scale / 1000
      const originX = matrix[0] * advance + matrix[4]
      const originY = matrix[1] * advance + matrix[5]
      const endX = originX + matrix[0] * width
      const endY = originY + matrix[1] * width
      const outsideBox = Math.min(originX, endX) < view[0] - 0.5 || Math.max(originX, endX) > view[2] + 0.5 ||
        Math.min(originY, endY) < view[1] - 0.5 || Math.max(originY, endY) > view[3] + 0.5
      for (const char of glyph.unicode.replace(/\s/g, '')) {
        characters.push({ char, font: state.font, color, invisible })
        if (outsideBox) outside += char
      }
      advance += width + (state.charSpacing + (glyph.isSpace ? state.wordSpacing : 0)) * state.scale
    }
    if (outside) offPageText.push(outside)
    textMatrix = translate(textMatrix, advance, 0)
  }

  operators.fnArray.forEach((op, index) => {
    const args = operators.argsArray[index]
    switch (op) {
      case ops.save: stack.push({ ...state }); break
      case ops.restore: state = stack.pop() ?? state; break
      case ops.paintFormXObjectBegin:
        stack.push({ ...state })
        if (args[0]) state.ctm = multiply(state.ctm, args[0])
        break
      case ops.paintFormXObjectEnd: state = stack.pop() ?? state; break
      case ops.transform: state.ctm = multiply(state.ctm, args as Matrix); break
      case ops.setFillRGBColor: state.fillColor = args[0]; break
      case ops.setStrokeRGBColor: state.strokeColor = args[0]; break
      case ops.setGState:
        for (const [key, value] of args[0]) {
          if (key === 'ca') state.fillAlpha = value
          if (key === 'CA') state.strokeAlpha = value
          if (key === 'Font') [state.font, state.fontSize] = value
        }
        break
      case ops.beginText: textMatrix = lineMatrix = unit; break
      case ops.setTextMatrix: textMatrix = lineMatrix = args as Matrix; break
      case ops.setFont: [state.font, state.fontSize] = args; break
      case ops.setTextRise: state.rise = args[0]; break
      case ops.setTextRenderingMode: state.mode = args[0]; break
      case ops.setCharSpacing: state.charSpacing = args[0]; break
      case ops.setWordSpacing: state.wordSpacing = args[0]; break
      case ops.setHScale: state.scale = args[0] / 100; break
      case ops.setLeading: state.leading = -args[0]; break
      case ops.moveText: move(args[0], args[1]); break
      case ops.setLeadingMoveText: state.leading = args[1]; move(args[0], args[1]); break
      case ops.nextLine: move(0, state.leading); break
      case ops.showText: show(args[0]); break
    }
  })
  return { characters, offPageText }
}
