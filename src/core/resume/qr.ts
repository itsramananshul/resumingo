// QR Code Model 2, byte mode, low error correction and mask 0.
const correctionBytes = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28,
  28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
const blockCounts = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8,
  8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25]

function symbolCapacity(version: number) {
  const alignments = Math.floor(version / 7) + 2
  const alignmentModules = version === 1 ? 0 : (25 * alignments - 10) * alignments - 55
  const total = Math.floor(((16 * version + 128) * version + 64 - alignmentModules - (version >= 7 ? 36 : 0)) / 8)
  const blocks = blockCounts[version - 1]
  const correction = correctionBytes[version - 1]
  return { total, blocks, correction, data: total - blocks * correction, countBits: version < 10 ? 8 : 16 }
}

function multiply(a: number, b: number): number {
  let product = 0
  for (let i = 0; i < 8; i++) {
    if (b & 1) product ^= a
    a = (a << 1) ^ (a & 128 ? 0x11d : 0)
    b >>>= 1
  }
  return product
}

function interleavedBytes(data: number[], total: number, blocks: number, degree: number): number[] {
  let generator = [1]
  for (let root = 1, i = 0; i < degree; i++, root = multiply(root, 2)) {
    const previous = generator
    generator = [...previous, 0]
    for (let j = 0; j < previous.length; j++) generator[j + 1] ^= multiply(previous[j], root)
  }
  const shortBlockLength = Math.floor(data.length / blocks)
  const shortBlocks = blocks - (total % blocks)
  const chunks: number[][] = []
  const ecc: number[][] = []
  let offset = 0
  for (let index = 0; index < blocks; index++) {
    const length = shortBlockLength + (index < shortBlocks ? 0 : 1)
    const chunk = data.slice(offset, offset + length)
    offset += length
    chunks.push(chunk)
    const remainder = [...chunk, ...Array<number>(degree).fill(0)]
    for (let i = 0; i < chunk.length; i++) {
      const factor = remainder[i]
      if (!factor) continue
      for (let j = 0; j < generator.length; j++) remainder[i + j] ^= multiply(generator[j], factor)
    }
    ecc.push(remainder.slice(chunk.length))
  }
  const result: number[] = []
  for (const group of [chunks, ecc]) {
    for (let column = 0; column < group.at(-1)!.length; column++) {
      for (const block of group) if (column < block.length) result.push(block[column])
    }
  }
  return result
}

function alignmentCenters(version: number, size: number): number[] {
  if (version === 1) return []
  const count = Math.floor(version / 7) + 2
  const step = version === 32 ? 26 : 2 * Math.floor((version * 4 + count * 2 + 1) / (count * 2 - 2))
  return [6, ...Array.from({ length: count - 1 }, (_, i) => size - 7 - (count - i - 2) * step)]
}

export function encodeQr(text: string): boolean[][] {
  const payload = new TextEncoder().encode(text)
  let version = 1
  let capacity = symbolCapacity(version)
  while (4 + capacity.countBits + payload.length * 8 > capacity.data * 8) {
    if (++version > 40) throw new Error('The link is too long for a QR code.')
    capacity = symbolCapacity(version)
  }
  const bits: number[] = []
  const append = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1)
  }
  append(4, 4)
  append(payload.length, capacity.countBits)
  for (const byte of payload) append(byte, 8)
  append(0, Math.min(4, capacity.data * 8 - bits.length))
  while (bits.length % 8) bits.push(0)
  const codewords: number[] = []
  for (let i = 0; i < bits.length; i += 8) {
    codewords.push(bits.slice(i, i + 8).reduce((value, bit) => (value << 1) | bit, 0))
  }
  for (let pad = 0; codewords.length < capacity.data; pad++) codewords.push(pad % 2 ? 0x11 : 0xec)
  const encoded = interleavedBytes(codewords, capacity.total, capacity.blocks, capacity.correction)

  const size = version * 4 + 17
  const matrix = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null))
  const set = (x: number, y: number, value: boolean) => {
    if (x >= 0 && x < size && y >= 0 && y < size) matrix[y][x] = value
  }
  const bit = (value: number, index: number) => Boolean((value >>> index) & 1)
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const ring = Math.max(Math.abs(dx), Math.abs(dy))
      set(cx + dx, cy + dy, ring !== 2 && ring !== 4)
    }
  }
  const centers = alignmentCenters(version, size)
  for (const cx of centers) for (const cy of centers) {
    if ((cx === 6 && (cy === 6 || cy === size - 7)) || (cx === size - 7 && cy === 6)) continue
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    }
  }
  const format = 0x77c4 // Low error correction, mask 0, BCH encoded and masked.
  for (let i = 0; i < 6; i++) set(8, i, bit(format, i))
  set(8, 7, bit(format, 6))
  set(8, 8, bit(format, 7))
  set(7, 8, bit(format, 8))
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(format, i))
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(format, i))
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(format, i))
  set(8, size - 8, true)
  if (version >= 7) {
    let remainder = version
    for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25)
    const versionBits = (version << 12) | remainder
    for (let i = 0; i < 18; i++) {
      const x = size - 11 + i % 3
      const y = Math.floor(i / 3)
      set(x, y, bit(versionBits, i))
      set(y, x, bit(versionBits, i))
    }
  }

  let index = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const upward = ((right + 1) & 2) === 0
    for (let row = 0; row < size; row++) {
      const y = upward ? size - 1 - row : row
      for (let x = right; x >= right - 1; x--) {
        if (matrix[y][x] !== null) continue
        const value = bit(encoded[index >>> 3] ?? 0, 7 - (index & 7))
        set(x, y, value !== ((x + y) % 2 === 0))
        index++
      }
    }
  }
  return matrix.map((row) => row.map(Boolean))
}

const tikzQr = /(\\begin\{tikzpicture\}\[([^\]\r\n]+)\]\r?\n)(?:% Resumingo QR link: [^\r\n]+\r?\n)?[ \t]*\\foreach[ \t]+\\p[ \t]+in[ \t]*\{[^{}]*\}\s*\\fill\s+\\p\s+circle\s*\(([^)]*)\);((?:[ \t\r\n]*\\fill\[[^\]\r\n]*rounded corners[^\]\r\n]*\][^\r\n]*rectangle[^\r\n]*;){9})\s*(?=\\end\{tikzpicture\})/
const qrLink = /^% Resumingo QR link: ([^\r\n]+)$/m

export function templateQrLink(template: string): string {
  try { return decodeURIComponent(qrLink.exec(template)?.[1] ?? '') }
  catch { return '' }
}

function qrData(matrix: boolean[][], url: string, radius: string, nl: string): string {
  const size = matrix.length
  const offset = 2
  const finders = [[0, 0], [size - 7, 0], [0, size - 7]]
  const lines = ['% Resumingo QR link: ' + encodeURIComponent(url)]
  const points = matrix.flatMap((row, y) => row.flatMap((dark, x) =>
    dark && !finders.some(([left, top]) => x >= left && x < left + 7 && y >= top && y < top + 7)
      ? ['(' + (x + offset + 0.5) + ',' + (y + offset + 0.5) + ')'] : []))
  const pointLines: string[] = []
  for (let i = 0; i < points.length; i += 16) pointLines.push(points.slice(i, i + 16).join(','))
  lines.push('\\foreach \\p in {' + pointLines.join(',%' + nl) + '}', '  \\fill \\p circle (' + radius + ');')
  for (const [x, y] of finders) {
    const x0 = x + offset
    const y0 = y + offset
    lines.push('\\fill[rounded corners=1.6] (' + x0 + ',' + y0 + ') rectangle ++(7,7);',
      '\\fill[white,rounded corners=1.1] (' + (x0 + 1) + ',' + (y0 + 1) + ') rectangle ++(5,5);',
      '\\fill[rounded corners=0.7] (' + (x0 + 2) + ',' + (y0 + 2) + ') rectangle ++(3,3);')
  }
  return lines.join(nl) + nl
}

/** Only rewrites the QR picture. The historical overlay fixes its page position. */
export function rewriteTemplateQr(template: string, value: string | null, insert = true): string {
  const existing = tikzQr.exec(template)
  if (!value) {
    if (!existing) return template
    const innerEnd = existing.index + existing[0].length + '\\end{tikzpicture}'.length
    const outer = /\\begin\{tikzpicture\}\[remember picture,\s*overlay\]\s*\\node[^\r\n]*(?:\r?\n)[ \t]*\{%[ \t]*\r?\n$/.exec(template.slice(0, existing.index))
    const closing = /^\};[ \t]*\r?\n[ \t]*\\end\{tikzpicture\}[ \t]*(?:\r?\n)?/.exec(template.slice(innerEnd))
    if (outer && closing) return template.slice(0, outer.index) + template.slice(innerEnd + closing[0].length)
    return template.slice(0, existing.index) + template.slice(innerEnd)
  }
  const raw = value.trim()
  if (!/^https?:\/\/\S+$/i.test(raw) || !URL.canParse(raw)) throw new Error('Enter an HTTP or HTTPS QR code link.')
  if (!existing && !insert) return template
  const url = /[^\x21-\x7e]/.test(raw) ? new URL(raw).href : raw
  const matrix = encodeQr(url)
  const nl = template.includes('\r\n') ? '\r\n' : '\n'
  if (existing) {
    const corners = [...existing[4].matchAll(/\((\d+),(\d+)\)\s*rectangle\s*\+\+\(7,7\)/g)]
    const previousSize = Number(corners[1]?.[1]) - Number(corners[0]?.[1]) + 7
    if (!Number.isFinite(previousSize)) throw new Error('The template QR code layout could not be read.')
    const scale = previousSize / matrix.length
    const begin = scale === 1 ? existing[1] : existing[1].replace(/([xy]\s*=\s*)(-?[\d.]+)([a-z]{2})/g,
      (_, key: string, amount: string, unit: string) => key + Number((Number(amount) * scale).toFixed(8)) + unit)
    return template.slice(0, existing.index) + begin + qrData(matrix, url, existing[3], nl) +
      template.slice(existing.index + existing[0].length)
  }
  const document = /^[ \t]*\\begin\{document\}[^\r\n]*(?:\r?\n|$)/m.exec(template)
  if (!document) throw new Error('The template needs a document header before a QR code can be added.')
  const start = document.index + document[0].length
  const scale = (0.02759 * 25 / matrix.length).toFixed(8)
  const overlay = [
    '\\begin{tikzpicture}[remember picture, overlay]',
    '    \\node[anchor=north east, inner sep=0pt] at ([xshift=-0.52in, yshift=-0.20in]current page.north east)',
    '        {%',
    '\\begin{tikzpicture}[x=' + scale + 'in,y=-' + scale + 'in]',
    qrData(matrix, url, '0.42', nl) + '\\end{tikzpicture}};',
    '\\end{tikzpicture}'
  ].join(nl) + nl
  const preamble = template.slice(0, document.index)
  const packageLine = /\\usepackage(?:\[[^\]]*\])?\{[^}]*\btikz\b[^}]*\}/.test(preamble) ? '' : '\\usepackage{tikz}' + nl
  return preamble + packageLine + template.slice(document.index, start) + overlay + template.slice(start)
}
