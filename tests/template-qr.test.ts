import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { encodeQr, rewriteTemplateQr, templateQrLink } from '../src/core/resume/qr'
import { templatePath } from './fixtures'

// Cross-checked with the Python qrcode encoder in byte mode, level L and mask 0.
it.each([
  ['https://e.test', 21, 'af4df7af8c4c1266602d7784ca2061dd632747f4170e6d7da42446eef3e93a25'],
  ['https://example.test/portfolio', 25, '734ca051ad3b754b7d08eb764b219fe1b08086f053cdc2a1b474eabdc2d8c691'],
  ['https://example.test/' + 'a'.repeat(200), 53, 'b2790bc03fda12b3478067f51fb066c5aca2b33c6f554bcdc6d7adac9ae8696e']
])('encodes the verified QR vector for %s', (url, size, expected) => {
  const matrix = encodeQr(url)
  expect(matrix).toHaveLength(size)
  expect(matrix.every((row) => row.length === size)).toBe(true)
  const bits = matrix.flat().map(Number).join('')
  expect(createHash('sha256').update(bits).digest('hex')).toBe(expected)
})

it('replaces the historical overlay QR matrix without changing the rest of the template', async () => {
  const source = (await readFile(templatePath('resume_template.tex'), 'utf8')).replace(/\r?\n/g, '\r\n')
  const first = rewriteTemplateQr(source, 'https://example.test/portfolio')
  const second = rewriteTemplateQr(first, 'https://e.test')
  expect(templateQrLink(second)).toBe('https://e.test')
  expect(second).toContain('\\node[anchor=north east, inner sep=0pt] at ([xshift=-0.52in, yshift=-0.20in]current page.north east)')
  const qrPicture = /\\begin\{tikzpicture\}\[x=[^\r\n]+\][\s\S]*?\\end\{tikzpicture\}/
  expect(second.replace(qrPicture, '')).toBe(first.replace(qrPicture, ''))
  expect(second.match(/rectangle \+\+\(7,7\);/g)).toHaveLength(3)
  expect(second).toContain('\\fill[rounded corners=1.6] (16,2) rectangle ++(7,7);')
  expect(rewriteTemplateQr(second, null)).toBe(source)
  expect(() => rewriteTemplateQr(source, 'file:///workspace')).toThrow('HTTP or HTTPS')
})
