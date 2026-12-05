import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, join } from 'node:path'
import type { AtsChecks, Identity, MyRules, Profile, ResumeBullet, Settings, Skills, WorkspaceInfo } from '../../shared/types'
import { Changes } from '../proposals/storage'
import { WorkspaceGit } from './git'
import { initializeTailoringSettings, loadSettings } from './settings'
import { readJson, writeAtomic, writeJsonAtomic } from './storage'

interface WorkspaceJson {
  'profile/profile.json': Profile
  'profile/identity.json': Identity
  'profile/skills.json': Skills
  'profile/bullet_library.json': ResumeBullet[]
  'rules/my_rules.json': MyRules
  'rules/ats_checks.json': AtsChecks
  'settings.json': Settings
}

type WorkspaceText = 'rules/my_rules.md' | 'rules/style_rules.md' | 'rules/ats_rules.md' |
  'template/resume_template.tex'

const copies = {
  'rules/my_rules.md': 'data/my_rules.md',
  'rules/my_rules.json': 'data/my_rules.json',
  'rules/style_rules.md': 'data/style_rules.md',
  'rules/ats_rules.md': 'config/ats_rules_default.md',
  'rules/ats_checks.json': 'config/ats_fixed_checks.json',
  'template/resume_template.tex': 'templates/resume_template.tex',
  'settings.json': 'config/settings.example.json'
} as const

const emptyFiles: Partial<WorkspaceJson> = {
  'profile/profile.json': { facts: [] },
  'profile/identity.json': {
    name: '',
    education: { school: '', degree: '', gpa: '', graduation: '' },
    roles: []
  },
  'profile/skills.json': { verified: [], comfortable: [], soft: [] },
  'profile/bullet_library.json': []
}

async function createIfMissing(operation: Promise<unknown>): Promise<void> {
  try {
    await operation
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

export class Workspace {
  readonly git: WorkspaceGit

  constructor(readonly directory: string, readonly packageDir: string) {
    this.git = new WorkspaceGit(directory)
  }

  read<K extends keyof WorkspaceJson>(key: K): Promise<WorkspaceJson[K]> {
    return key === 'settings.json'
      ? loadSettings(this.directory, this.packageDir) as Promise<WorkspaceJson[K]>
      : readJson<WorkspaceJson[K]>(join(this.directory, key))
  }

  write<K extends keyof WorkspaceJson>(key: K, value: WorkspaceJson[K]): Promise<void> {
    return writeJsonAtomic(join(this.directory, key), value)
  }

  readText(key: WorkspaceText): Promise<string> {
    return readFile(join(this.directory, key), 'utf8')
  }

  writeText(key: WorkspaceText, value: string): Promise<void> {
    return writeAtomic(join(this.directory, key), value)
  }

  async initialize(): Promise<WorkspaceInfo> {
    const folders = ['profile', 'rules', 'template', 'resumes', 'notes', 'chat', 'proposals', 'runs']
    await Promise.all(folders.map((folder) => mkdir(join(this.directory, folder), { recursive: true })))
    await createIfMissing(writeFile(join(this.directory, 'proposals', 'history.jsonl'), '', { flag: 'wx' }))
    if (!await this.git.hasHistory()) await Promise.all([
      ...Object.entries(copies).map(([target, source]) => createIfMissing(
        copyFile(join(this.packageDir, source), join(this.directory, target), constants.COPYFILE_EXCL)
      )),
      ...Object.entries(emptyFiles).map(([target, value]) => createIfMissing(
        writeFile(join(this.directory, target), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
      ))
    ])

    await initializeTailoringSettings(this.directory, this.packageDir)
    const info = { name: basename(this.directory), path: this.directory }
    try {
      await this.git.init()
      const skillsPath = 'profile/skills.json'
      const migration = new Changes(this)
      const skills = await migration.readOptionalJson<Skills & { never_claim?: unknown }>(skillsPath)
      if (skills && Object.hasOwn(skills, 'never_claim')) {
        const { never_claim: _legacy, ...current } = skills
        migration.setJson(skillsPath, current)
        await migration.commit('Removed the legacy skill list', await migration.contentChanges())
      }
      return { ...info, gitReady: true }
    } catch (error) {
      return { ...info, gitReady: false, gitError: error instanceof Error ? error.message : String(error) }
    }
  }
}

export async function openWorkspace(directory: string, packageDir: string): Promise<{
  workspace: Workspace
  info: WorkspaceInfo
}> {
  const workspace = new Workspace(directory, packageDir)
  return { workspace, info: await workspace.initialize() }
}
