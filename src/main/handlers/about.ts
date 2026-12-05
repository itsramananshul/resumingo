import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IpcResponse } from '../../shared/ipc'

export async function readAbout(appRoot: string, licenseRoot: string): Promise<IpcResponse<'app:about'>> {
  const [manifest, licenseText, commercialMarkdown, notices] = await Promise.all([
    readFile(join(appRoot, 'package.json'), 'utf8'),
    readFile(join(licenseRoot, 'LICENSE'), 'utf8'),
    readFile(join(licenseRoot, 'COMMERCIAL.md'), 'utf8'),
    readFile(join(appRoot, 'out', 'third-party-notices.json'), 'utf8')
  ])
  return {
    name: 'Resumingo', version: JSON.parse(manifest).version,
    licenseText, commercialMarkdown, thirdParty: JSON.parse(notices)
  }
}
