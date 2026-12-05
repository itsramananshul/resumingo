<p align="center">
  <img src="docs/branding/round4/logos/png/01-resumingo-courier.png" width="160" height="160" alt="Resumingo courier flamingo">
</p>

<h1 align="center">Resumingo</h1>

<p align="center">Tailor your resume to any job using only what is true.</p>

Resumingo tailors your resume to a job posting using facts from your own profile that you have approved. Claude Code drafts the resume and Codex reviews it against those facts. Resumingo compiles the LaTeX locally, fits it to one page, and shows an ATS report before and after tailoring. Your workspace, PDF builds, and voice transcription stay on your computer. Live model calls go through the two CLIs.

![A completed tailoring run showing an eligibility warning and the one-page PDF preview](docs/screenshots/dark-1280x800/run-pdf-normal.png)

## Quick start

Install Git and LaTeX, then sign in to Claude Code and Codex. The guides below have the commands for each OS. To build from source, copy the HTTPS URL from **Code > HTTPS** on the GitHub repository page. Open **Doctor** after you launch to check your setup.

### Windows desktop

Download `Resumingo Setup *.exe` when available under **Releases** on GitHub, or build it from the source checkout with Node.js 22.12 or newer.

```powershell
$repoUrl = Read-Host 'Paste the repository HTTPS clone URL'
git clone $repoUrl resumingo
cd resumingo
npm.cmd install
node scripts/fetch-whisper.mjs
npm.cmd run dist
```

Run the setup file in `dist\`. [Windows install guide](docs/install/windows.md)

### macOS web app

Install the prerequisites in the [macOS install guide](docs/install/macos.md), then run these commands in Terminal.

```sh
printf 'Paste the repository HTTPS clone URL, then press Enter: '
IFS= read -r repo_url
git clone "$repo_url" resumingo
cd resumingo
npm install
npm run web
```

### Linux web app

Install the prerequisites for your distribution in the [Linux install guide](docs/install/linux.md), then run these commands.

```sh
printf 'Paste the repository HTTPS clone URL, then press Enter: '
IFS= read -r repo_url
git clone "$repo_url" resumingo
cd resumingo
npm install
npm run web
```

## How it works

Import a resume, approve the facts you want to keep, and paste a job description. **Analyze resume** checks your starting resume for keyword coverage, eligibility, and text extraction. **Tailor** starts the draft and review loop. You can see which facts support each changed bullet and check the extracted PDF text before exporting. [Architecture and checks](docs/how-it-works.md)

## Privacy

Your files and approval history live in a local workspace. The web app listens on `127.0.0.1`.<br>
In live mode, Claude Code and Codex send prompts to their providers. Mock mode uses local fixtures.<br>
Voice audio is transcribed on your computer. The speech model downloads when you choose to install it.

## Docs

- [Use Resumingo](docs/usage.md)
- [Configure models, voice, and rules](docs/configuration.md)
- [Fix a setup problem](docs/troubleshooting.md)
- [Contribute](CONTRIBUTING.md) and [run the development tools](docs/development.md)

## License

Copyright © 2026 Anshul Raman.

The [Business Source License 1.1](LICENSE) allows free personal use, including tailoring your own resume for paid jobs. Commercial use by companies and offering Resumingo as a service require a [commercial license](COMMERCIAL.md). Each version moves to Apache 2.0 within four years of its first public distribution. For 0.1.0, the stated change date is December 4, 2030.
