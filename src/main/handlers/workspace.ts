import { access, mkdtemp, readFile, readdir, realpath, rename, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { runCommand } from '../../core/process'
import { templateQrLink } from '../../core/resume/qr'
import { splitTemplate } from '../../core/resume/template'
import type { Handlers } from './types'
import type { MainServices } from '../services'
import { isInside } from './files'

async function tar(args: string[]): Promise<string> {
  let executable = process.platform === 'darwin' ? '/usr/bin/tar' : 'bsdtar'
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot || process.env.WINDIR
    if (!systemRoot || !isAbsolute(systemRoot)) throw new Error('The Windows system directory could not be located.')
    executable = join(systemRoot, 'System32', 'tar.exe')
  }
  const result = await runCommand(executable, args, { timeoutMs: 10 * 60_000 }).catch((error: NodeJS.ErrnoException) => {
    if (process.platform === 'linux' && error.code === 'ENOENT') {
      throw new Error('Install bsdtar (libarchive-tools on Debian and Ubuntu) to import or export workspace ZIPs.')
    }
    throw error
  })
  if (result.code !== 0 || result.stopped) throw new Error(result.stderr.trim() || 'The workspace archive command failed.')
  return result.stdout
}

async function exportZip(directory: string, dest: string): Promise<{ path: string }> {
  if (!isAbsolute(dest) || !/\.zip$/i.test(dest)) throw new Error('Choose an absolute path ending in .zip.')
  const root = await realpath(directory)
  const parent = await realpath(dirname(dest))
  if (isInside(root, parent)) throw new Error('Choose an export destination outside the workspace.')
  const temp = await mkdtemp(join(parent, '.resume-tailor-export-'))
  try {
    const output = join(temp, 'workspace.zip')
    await tar(['-c', '--format', 'zip', '--exclude', './uploads/.resumingo-web-*', '-f', output, '-C', root, '.'])
    await rename(output, join(parent, basename(dest)))
    return { path: resolve(dest) }
  } finally { await rm(temp, { recursive: true, force: true }) }
}

async function importZip(services: MainServices, source: string) {
  if (!isAbsolute(source) || !/\.zip$/i.test(source)) throw new Error('Choose a workspace .zip file.')
  const file = await realpath(source)
  const listing = await tar(['-t', '-f', file])
  const paths = listing.trim().split(/\r?\n/).map((value) => value.replace(/^\.\//, '').replace(/\/$/, ''))
  const verbose = await tar(['-t', '-v', '-f', file])
  if (paths.some((path) => path.startsWith('/') || /[\\:\x00-\x1f]/.test(path) || path.split('/').includes('..')) ||
    verbose.trimEnd().split(/\r?\n/).some((line) => !/^[-d]/.test(line))) {
    throw new Error('The archive contains a path or file type that cannot be imported.')
  }
  const directory = await mkdtemp(join(dirname(services.current.workspace.directory), 'Resumingo-import-'))
  try {
    await tar(['-x', '-f', file, '-C', directory])
    const entries = await readdir(directory, { withFileTypes: true })
    const root = entries.length === 1 && entries[0].isDirectory() ? join(directory, entries[0].name) : directory
    await Promise.all(['settings.json', 'profile/profile.json', 'template/resume_template.tex'].map((path) => access(join(root, path))))
    return await services.setPath(root)
  } catch (error) {
    if (!isInside(directory, services.current.workspace.directory)) await rm(directory, { recursive: true, force: true })
    throw error
  }
}

export function workspaceHandlers(services: MainServices): Pick<Handlers,
  'workspace:get' | 'workspace:setPath' | 'workspace:exportZip' | 'workspace:importZip' | 'settings:get' | 'rules:get' |
  'profile:get' | 'template:get' | 'template:list' | 'template:generate' | 'template:preview' | 'template:save'> {
  return {
    'workspace:get': () => services.current.info,
    'workspace:setPath': ({ path }) => services.setPath(path),
    'workspace:exportZip': ({ dest }) => exportZip(services.current.workspace.directory, dest),
    'workspace:importZip': ({ source }) => importZip(services, source),
    'settings:get': () => services.current.workspace.read('settings.json'),
    'rules:get': async () => {
      const { workspace } = services.current
      const [myRulesMd, myRulesJson, styleRules, atsRules, atsRulesDefault, atsChecks] = await Promise.all([
        workspace.readText('rules/my_rules.md'), readFile(join(workspace.directory, 'rules', 'my_rules.json'), 'utf8'),
        workspace.readText('rules/style_rules.md'), workspace.readText('rules/ats_rules.md'),
        readFile(join(workspace.packageDir, 'config', 'ats_rules_default.md'), 'utf8'), workspace.read('rules/ats_checks.json')
      ])
      return { myRulesMd, myRulesJson, styleRules, atsRules, atsRulesDefault, atsChecks }
    },
    'template:get': async () => {
      const tex = await services.current.workspace.readText('template/resume_template.tex')
      const { header, footer } = splitTemplate(tex)
      const total = tex.split('\n').length
      const headerEnd = header.split('\n').length - 1
      return { tex, qrCodeLink: templateQrLink(tex), lockedRanges: [
        { startLine: 1, endLine: headerEnd }, { startLine: total - footer.split('\n').length + 1, endLine: total }
      ] }
    },
    'template:list': () => services.current.templates.list(),
    'template:generate': ({ choice, target, requestId }) => {
      const current = services.current
      return current.templates.generate(choice, target, current.lifetime.signal,
        (message) => services.emit({ type: 'template:progress', payload: { requestId, message } }))
    },
    'template:preview': ({ id, options }) => {
      const current = services.current
      return current.templates.preview(id, options, current.lifetime.signal)
    },
    'template:save': async ({ id, revision }) => {
      const current = services.current
      const result = await current.templates.save(id, revision)
      if (result.approval) await current.approved(result.approval)
      else if (result.sha) await current.historyChanged(result.sha)
      return result
    },
    'profile:get': async () => {
      const { workspace } = services.current
      const [{ facts }, identity, skills, bulletLibrary] = await Promise.all([
        workspace.read('profile/profile.json'), workspace.read('profile/identity.json'),
        workspace.read('profile/skills.json'), workspace.read('profile/bullet_library.json')
      ])
      return { facts, identity, skills, bulletLibrary }
    }
  }
}
