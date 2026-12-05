<p align="center">
  <img src="docs/branding/round4/logos/png/01-resumingo-courier.png" width="160" height="160" alt="Resumingo courier flamingo">
</p>

<h1 align="center">Resumingo</h1>

Resumingo tailors a resume to a job posting and compiles a one-page PDF from LaTeX. It uses your resumes, profile, notes, and chat by default. Model roles default to Auto and can use Claude Code, Codex, or OpenCode.

![A completed tailoring run showing an eligibility warning and the one-page PDF preview](docs/screenshots/dark-1280x800/run-pdf-normal.png)

## Quick start

Install Git and LaTeX, then sign in to at least one supported model CLI. Review and accept the Privacy Policy and Terms on first launch or when they change. Open **Doctor** to check your setup.

The workspace defaults to `%USERPROFILE%\Resumingo` on Windows and `~/Resumingo` on macOS and Linux. On the first launch after an update, Resumingo moves the old default workspace automatically if the new folder does not exist.

### Windows desktop

Build the installer from source with Node.js 22.12 or newer.

```powershell
git clone https://github.com/itsramananshul/resumingo.git
cd resumingo
npm.cmd install
node scripts/fetch-whisper.mjs
npm.cmd run dist
```

Run the setup file in `dist\`. [Windows install guide](docs/install/windows.md)

### macOS web app

Install the prerequisites in the [macOS install guide](docs/install/macos.md), then run these commands in Terminal.

```sh
git clone https://github.com/itsramananshul/resumingo.git
cd resumingo
npm install
npm run web
```

### Linux web app

Install the prerequisites for your distribution in the [Linux install guide](docs/install/linux.md), then run these commands.

```sh
git clone https://github.com/itsramananshul/resumingo.git
cd resumingo
npm install
npm run web
```

## How it works

An import updates your profile immediately. Choose the base resume and preview a template, then paste a job description. **Analyze resume** checks the base and shows any requirement questions. **Tailor** starts the rewrite loop. It shows the current ATS match, the best achievable match, and the default target of 85%. You can answer the missing skills question or set the template QR link from chat. [Usage](docs/usage.md) and [how it works](docs/how-it-works.md)

## Privacy

Your workspace, PDF builds, and voice transcription stay on your computer. In live mode, the selected CLIs send prompts to their providers. Online research is on by default and sends public company and job details during strategy. Mock mode uses local fixtures. [Privacy Policy](PRIVACY.md)

## Docs

- [Use Resumingo](docs/usage.md)
- [Configure models, voice, and rules](docs/configuration.md)
- [Fix a setup problem](docs/troubleshooting.md)
- [Contribute](CONTRIBUTING.md) and [run the development tools](docs/development.md)
- [Privacy Policy](PRIVACY.md)
- [Terms of Use](TERMS.md)

## License

Copyright © 2026 Anshul Raman.

The [Business Source License 1.1](LICENSE) allows free personal use, including tailoring your own resume for paid jobs. Commercial use by companies and offering Resumingo as a service require a [commercial license](COMMERCIAL.md). Each version moves to Apache 2.0 within four years of its first public distribution. For 0.1.0, the stated change date is December 4, 2030.
