# Install on macOS

Run Resumingo in a local browser tab. Keep the Terminal window open while you use it.

| Requirement | What to install |
| --- | --- |
| Node.js and Git | Node.js 22.12 or newer, plus system Git |
| TeX | MacTeX, or BasicTeX with the packages below |
| Models | Claude Code and Codex CLI accounts for live runs |
| Voice | Optional `whisper-cli` and a microphone |

## Install the tools

With [Homebrew](https://brew.sh/) set up, run the following in Terminal.

```sh
brew install node git
brew install --cask claude-code
npm install -g @openai/codex
claude auth login
codex login
claude --version
codex --version
```

If Git has no author configured, run `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"` with your own details. [Claude Code setup](https://code.claude.com/docs/en/setup) · [Codex CLI](https://github.com/openai/codex)

## Install LaTeX

Install full MacTeX without its GUI apps.

```sh
brew install --cask mactex-no-gui
```

Or install [BasicTeX](https://www.tug.org/mactex/morepackages.html) and add the template dependencies.

```sh
brew install --cask basictex
sudo /Library/TeX/texbin/tlmgr install latexmk fontawesome5 titlesec enumitem fancyhdr preprint qrcode pgf psnfss marvosym babel-english geometry hyperref tools graphics cm-super
```

BasicTeX supplies the core LaTeX and pdfTeX files, including `fontenc`, `latexsym`, and `glyphtounicode.tex`. In the extra package list, `preprint` supplies `fullpage`, `pgf` supplies TikZ, `psnfss` supplies `mathptmx`, `tools` supplies `tabularx`, `multicol`, and `verbatim`, and `graphics` supplies `color` and `graphicx`. See the [template](../../package/templates/resume_template.tex) for the imports. The BasicTeX install needs a hands-on check.

Open a new Terminal window after installing either distribution. If the commands are still missing, add `export PATH="/Library/TeX/texbin:$PATH"` to your shell profile and reopen Terminal.

```sh
node --version
git --version
latexmk -v
pdflatex --version
```

For optional voice input, install the Homebrew formula now named `whisper.cpp` (formerly `whisper-cpp`). [Homebrew Whisper formula](https://formulae.brew.sh/formula/whisper.cpp)

```sh
brew install whisper.cpp
command -v whisper-cli
```

## Start Resumingo

Copy the HTTPS URL from **Code > HTTPS** on the GitHub repository page.

```sh
printf 'Paste the repository HTTPS clone URL, then press Enter: '
IFS= read -r repo_url
git clone "$repo_url" resumingo
cd resumingo
npm install
npm run web
```

You can also run `npx resumingo` inside the installed checkout. The launcher builds the app when the build is missing and opens your browser. Press Ctrl+C in Terminal to stop it. Use `npm run web -- --no-open` to open the printed URL yourself.

Open **Doctor** and run the checks. Confirm Git, both CLIs, and the one-page baseline compile and text comparison pass. If you installed Whisper, choose **Install speech model**, download `small.en` or `base.en`, and use **Test speech**. Allow microphone access for the local site when prompted. The web app stores its models under `~/.resumingo/models`. See [usage](../usage.md) to import your resume.

## Build a desktop app

From the checkout on macOS, build a local DMG.

```sh
npm run build
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dmg
```

Open the DMG in `dist/` and copy the app to Applications. The local build has no Developer ID signature or notarization. If Gatekeeper blocks it, open it once, then use **System Settings > Privacy & Security > Open Anyway** for the build you trust. The DMG build and Gatekeeper flow still need hands-on verification. [Apple Gatekeeper instructions](https://support.apple.com/en-us/102445)

## Update or uninstall

Stop the app, run `git pull --ff-only`, `npm install`, and `npm run build`, then start it again. Rebuild the DMG if you use the desktop app.

To uninstall, remove the source checkout and any desktop app you installed. The workspace defaults to `~/ResumeTailor`. Copy it somewhere safe before removing it if you need its files or history. Browser-mode app data lives in `~/.resumingo`. Desktop app data lives in `~/Library/Application Support/Resume Tailor`.
