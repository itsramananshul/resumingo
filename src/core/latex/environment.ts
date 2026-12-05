import { dirname, join, resolve } from 'node:path'
import { findExecutable } from '../doctor/executable'
import { runCommand } from '../process'

export const latexInstallHint = process.platform === 'darwin'
  ? 'Install MacTeX with brew install --cask mactex-no-gui, or install BasicTeX with brew install --cask basictex and add latexmk with sudo /Library/TeX/texbin/tlmgr install latexmk. Open a new terminal or add /Library/TeX/texbin to PATH, then restart Resumingo.'
  : process.platform === 'linux'
    ? 'Install TeX Live and latexmk with your distribution package manager and check PATH.'
    : 'Install MiKTeX or TeX Live and make latexmk and Perl available on PATH.'

/** MiKTeX needs Perl for latexmk. On Windows Git for Windows may already provide it. */
export async function latexEnvironment(env = process.env): Promise<NodeJS.ProcessEnv> {
  if (process.platform !== 'win32' || await findExecutable('perl', { env })) return env
  try {
    const git = await runCommand('git', ['--exec-path'], { env, timeoutMs: 5_000 })
    if (git.code !== 0) return env
    const perlDir = resolve(dirname(git.stdout.trim()), '..', '..', 'usr', 'bin')
    const perl = await findExecutable(join(perlDir, 'perl.exe'), { env })
    if (!perl) return env
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH'
    return { ...env, [pathKey]: [env[pathKey], perlDir].filter(Boolean).join(';') }
  } catch {
    return env
  }
}
