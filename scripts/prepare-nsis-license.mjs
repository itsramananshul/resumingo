import { mkdir, readFile, writeFile } from 'node:fs/promises'

const license = await readFile(new URL('../LICENSE', import.meta.url))
const out = new URL('../out/', import.meta.url)
const bom = Buffer.from([0xef, 0xbb, 0xbf])
await mkdir(out, { recursive: true })
// NSIS uses the system code page for plain text unless the file has a Unicode BOM.
await writeFile(new URL('nsis-license.txt', out), license.subarray(0, bom.length).equals(bom)
  ? license : Buffer.concat([bom, license]))
