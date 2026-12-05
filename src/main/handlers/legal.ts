import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadAppConfig, saveAppConfig } from '../../core/paths'
import type { LegalDocuments } from '../../shared/ipc'
import type { Handlers } from './types'

export const legalAcceptanceRequired = 'Accept the Privacy Policy and Terms to use Resumingo.'

export async function loadLegal(userData: string, root: string) {
  const [config, privacyMarkdown, termsMarkdown] = await Promise.all([
    loadAppConfig(userData),
    readFile(join(root, 'PRIVACY.md'), 'utf8'),
    readFile(join(root, 'TERMS.md'), 'utf8')
  ])
  const readVersion = (text: string) => /^Version ([\w.-]+)\r?$/m.exec(text)?.[1]
  const version = readVersion(privacyMarkdown)
  if (!version || version !== readVersion(termsMarkdown)) {
    throw new Error('The Privacy Policy and Terms must have the same version.')
  }
  const documents: LegalDocuments = { version, privacyMarkdown, termsMarkdown }
  const links = new Set([...privacyMarkdown.matchAll(/\]\((https:\/\/[^\s)]+)\)/g),
    ...termsMarkdown.matchAll(/\]\((https:\/\/[^\s)]+)\)/g)].map((match) => match[1]))
  let record = config.legalAcceptance
  let saving: Promise<void> | undefined

  function isAccepted(): boolean {
    return Boolean(record && record.version === version && typeof record.acceptedAt === 'string' &&
      Number.isFinite(Date.parse(record.acceptedAt)))
  }

  const accept: Handlers['app:acceptLegal'] = async (request) => {
    if (request?.agreed !== true || request.version !== version) {
      throw new Error('Confirm that you agree to the current Privacy Policy and Terms.')
    }
    if (isAccepted()) return
    saving ??= (async () => {
      const current = await loadAppConfig(userData)
      const legalAcceptance = { version, acceptedAt: new Date().toISOString() }
      await saveAppConfig(userData, { ...current, legalAcceptance })
      record = legalAcceptance
    })().finally(() => { saving = undefined })
    await saving
  }

  return { documents, isAccepted, accept, canOpenLink: (url: string) => links.has(url) }
}

export type LegalGate = Awaited<ReturnType<typeof loadLegal>>
