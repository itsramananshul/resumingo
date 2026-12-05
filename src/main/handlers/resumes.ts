import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import { versionPath } from '../../core/import/base'
import { compileLatex } from '../../core/latex'
import { safeId, serializeWorkspace } from '../../core/proposals/storage'
import { writeJsonAtomic } from '../../core/workspace/storage'
import type { Handlers } from './types'
import type { MainServices, WorkspaceServices } from '../services'

async function resume(current: WorkspaceServices, id: string, version?: string) {
  const meta = await current.importer.get(id)
  const selected = version ? meta?.versions.find(({ id }) => id === version) : meta?.versions.at(-1)
  if (!meta || !selected) throw new Error('The selected resume version does not exist.')
  const directory = join(current.workspace.directory, versionPath(id, selected.id))
  const [text, imported] = await Promise.all([
    readFile(join(directory, 'extracted.txt'), 'utf8'), current.importer.getVersion(id, selected.id)
  ])
  return { meta, import: imported, text, selected, directory }
}

export function resumeHandlers(services: MainServices): Pick<Handlers, Extract<keyof Handlers, `resumes:${string}`>> {
  return {
    'resumes:list': () => services.current.importer.list(),
    'resumes:get': async ({ id, version }) => {
      const { meta, import: imported, text } = await resume(services.current, id, version)
      return { meta, import: imported, text }
    },
    'resumes:upload': async ({ filePath, resumeId, name, isBase }) => {
      const current = services.current
      const progress = (message: string, id = resumeId) => services.emit({ type: 'import:progress', payload: { resumeId: id, message } })
      progress('Reading the resume.')
      const result = await current.importer.upload(filePath, { resumeId, name, isBase, signal: current.lifetime.signal,
        onLog: (message) => progress(message) })
      await current.approved(result.approval)
      progress('Resume imported.', result.meta.id)
      return result
    },
    'resumes:setBase': async ({ id, version }) => {
      const current = services.current
      return current.approved(await current.importer.setBase(id, version))
    },
    'resumes:dismissQuestions': ({ id, version }) => services.current.importer.dismissQuestions(id, version),
    'resumes:answer': async ({ id, version, question, answer }) => {
      const current = services.current
      const onLog = (message: string) => services.emit({ type: 'import:progress', payload: { resumeId: id, message } })
      onLog('Reviewing your answer.')
      const result = await current.importer.answer(id, version, question, answer, { signal: current.lifetime.signal, onLog })
      await current.approved(result.approval)
      onLog('Resume updated.')
      return result
    },
    'resumes:rename': ({ id, name }) => {
      const current = services.current
      return serializeWorkspace(current.workspace, async () => {
        const meta = await current.importer.get(id)
        if (!meta || !name.trim()) throw new Error('Enter a name for an existing resume.')
        const renamed = { ...meta, name: name.trim() }
        await writeJsonAtomic(join(current.workspace.directory, 'resumes', safeId(id), 'meta.json'), renamed)
        return renamed
      })
    },
    'resumes:previewPdf': async ({ id, version }) => {
      const current = services.current
      const { text, selected, directory } = await resume(current, id, version)
      if (selected.format === 'pdf') return { pdfPath: join(directory, 'original.pdf'), text }
      if (selected.format === 'docx') return { pdfPath: null, text }
      const settings = await current.workspace.read('settings.json')
      const result = await compileLatex(text, { ...settings.paths, signal: current.lifetime.signal, buildDir: join(directory, 'preview') })
      if (!result.ok) throw new Error(result.diagnostics.map(({ message }) => message).join('\n'))
      return { pdfPath: result.pdfPath, text }
    },
    'resumes:versionDiff': async ({ id, from, to }) => {
      const current = services.current
      const [left, right] = await Promise.all([resume(current, id, from), resume(current, id, to)])
      return { unified: createTwoFilesPatch(left.selected.name, right.selected.name, left.text, right.text, from, to) }
    },
    'resumes:lastBaseCheck': () => services.current.lastBaseCheck()
  }
}
