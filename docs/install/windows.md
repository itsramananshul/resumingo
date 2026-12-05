# Install on Windows

| Requirement | What to install |
| --- | --- |
| Windows | Windows 11 with PowerShell and WinGet |
| Git | Git for Windows, for workspace history |
| TeX | MiKTeX with Perl, or TeX Live, with `latexmk` and `pdflatex` |
| Models | At least one of Claude Code, Codex, or OpenCode 2 for live runs |
| Node.js | 22.12 or newer to build from source |
| Voice | A microphone. The installer bundles the Windows CPU build of `whisper-cli`. |

## Install the tools

Run these in PowerShell. Skip the Node.js line if you are using the installer.

```powershell
winget install --id Git.Git --exact
winget install --id OpenJS.NodeJS.LTS --exact
git --version
```

Install at least one model CLI using its command below. OpenCode's npm installation requires Node.js.

```powershell
winget install --id Anthropic.ClaudeCode --exact
winget install --id OpenAI.Codex --exact
npm install -g @opencode/cli
```

Open a new PowerShell window, then use the sign-in and version commands for the CLI you installed.

```powershell
claude auth login
codex login
opencode auth login
claude --version
codex --version
opencode --version
```

If Git has no author configured, run `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"` with your details so Resumingo can commit approvals. [Claude Code setup](https://code.claude.com/docs/en/setup) · [Codex CLI](https://github.com/openai/codex) · [OpenCode CLI](https://opencode.ai/docs/cli/)

## Install LaTeX

Choose one distribution.

- **MiKTeX.** Run `winget install --id MiKTeX.MiKTeX --exact` or use the [MiKTeX installer](https://miktex.org/download). In MiKTeX Console, run **Updates**, then install `latexmk` in **Packages**. Resumingo disables on-demand package installation during builds. To pull in the other packages, compile the bundled sample directly from a source checkout using the MiKTeX command below. MiKTeX's `latexmk` needs Perl. Resumingo can discover the copy bundled with Git for Windows if Git is on PATH. [MiKTeX Console](https://miktex.org/howto/miktex-console)
- **TeX Live.** Run the Windows installer from TUG and choose `scheme-full`. It includes the template packages, `latexmk`, and Perl. [TeX Live installer](https://tug.org/texlive/acquire-netinstall.html)

The [template](../../package/templates/resume_template.tex) uses `fontenc`, `mathptmx`, `latexsym`, `fullpage`, `titlesec`, `marvosym`, `color`, `verbatim`, `enumitem`, `hyperref`, `fancyhdr`, `babel` with English, `tabularx`, `fontawesome5`, `multicol`, `tikz`, `graphicx`, `qrcode`, `geometry`, and `glyphtounicode.tex`. In MiKTeX Console the package names can differ from the file names. For example, `fullpage.sty` comes from `preprint`, `tikz.sty` from `pgf`, and `mathptmx.sty` from `psnfss`.

Open a new PowerShell window. Check the commands, then use the sample compilation line if you chose MiKTeX. Run that line from the source checkout described in the next section.

```powershell
latexmk -v
pdflatex --version
pdflatex --enable-installer -interaction=nonstopmode -halt-on-error "-output-directory=$env:TEMP" package/templates/resume_baseline_full.tex
```

## Get the desktop app

Build the installer from source in PowerShell. Use `npm.cmd` rather than `npm`, because the default PowerShell script policy blocks `npm.ps1`.

```powershell
git clone https://github.com/itsramananshul/resumingo.git
cd resumingo
npm.cmd install
node scripts/fetch-whisper.mjs
npm.cmd run dist
```

Run the setup file in `dist\` and launch Resumingo from Start. See [SmartScreen](../troubleshooting.md#unsigned-windows-installer) if Windows asks you to confirm the publisher.

## First launch

Review and accept the Privacy Policy and Terms. Model roles start on Auto and use an installed CLI.

Open **Doctor** and run the checks. Confirm Git, at least one model CLI, `latexmk`, `pdflatex`, and the baseline PDF checks pass. Use the sign-in commands above to verify your account setup. For voice, choose **Install speech model**, select `small.en` or `base.en`, and then use **Test speech**. The model is downloaded once and reused. See [usage](../usage.md) to import your resume.

## Update or uninstall

Run the newer setup file to update. If you built from source, run `git pull --ff-only`, `npm.cmd install`, `node scripts/fetch-whisper.mjs`, and `npm.cmd run dist`, then run the new setup file.

On the first launch after an update, Resumingo moves the old default workspace to `%USERPROFILE%\Resumingo` if that folder does not exist.

Uninstall from **Settings > Apps > Installed apps**. Your workspace defaults to `%USERPROFILE%\Resumingo`. Back it up before removing it if you want to erase your profile, notes, run files, and approval history. Desktop app data, including downloaded speech models, lives in `%APPDATA%\Resume Tailor`.
