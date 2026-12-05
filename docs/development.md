# Develop Resumingo

Install the tools for [Windows](install/windows.md), [macOS](install/macos.md), or [Linux](install/linux.md). The mock adapters let you develop without model accounts. Install TeX to exercise the PDF and tailoring paths.

From the checkout, run `npm ci`. The postinstall step installs the pinned Electron. Use `npm run dev` for Electron, or launch the web app with isolated mock data.

Without a workspace override, both launchers default to `%USERPROFILE%\Resumingo` on Windows and `~/Resumingo` on macOS and Linux. On the first launch after an update, the old default workspace moves automatically if the new folder does not exist.

```sh
RESUME_TAILOR_WORKSPACE="$HOME/ResumingoDemo" npm run web -- --mock --no-open
```

In Windows PowerShell, use the following commands.

```powershell
$env:RESUME_TAILOR_WORKSPACE = Join-Path $env:USERPROFILE 'ResumingoDemo'
npm.cmd run web -- --mock --no-open
```

Open the full URL printed in the terminal. For Electron in mock mode, set `RESUME_TAILOR_MOCK=1` in your shell before running `npm run dev`. Import the fictional sample with **Import seed profile**, then use the [fixture job posting](../mock/fixtures/tql_job_description.txt) in **New Run**. Mock scenarios include `normal`, `deadlock`, and `pagefit`. [Fixture routing and fault controls](../mock/README.md)

## Commands

| Command | What it runs |
| --- | --- |
| `npm run dev` | Electron with the Vite development renderer on port 5173 |
| `npm run web` | Local Node.js server with the built React renderer |
| `npm run build` | Build Electron and the web entry point into `out/`. Rebuild after source changes before relaunching the web app. |
| `npm run dist` | Build the Windows NSIS installer in `dist/` |
| `npm run typecheck` | TypeScript checks without emitting files |
| `npm test` | Vitest suite |
| `node scripts/privacy-scan.mjs` | Scan the checkout for personal data |
| `node mock/validate-fixtures.mjs` | Validate mock fixtures against their schemas |

For Windows speech development, run `node scripts/fetch-whisper.mjs` to fetch binaries. Run `node scripts/fetch-dev-model.mjs base.en` to fetch the test model. macOS and Linux use the system Whisper from their install guides.

## Tests

Tests that need LaTeX skip when the executables are unavailable. The real speech test needs the test Whisper binary and model. Browser microphone permission and the keyboard recording flow need a manual check.

The Electron smoke script opens the first-launch gate in a disposable app data directory and accepts it through the UI. After building, run `node scripts/smoke-electron.cjs --legal` for the gate and Settings checks. Set `RT_SCREENSHOTS` to `docs/screenshots` to capture the gate at 1280 by 800.

When changing the legal documents, update the matching version lines in `PRIVACY.md` and `TERMS.md`. An installation asks for acceptance again when that shared version changes.

| Acceptance coverage | Tests |
| --- | --- |
| Golden LaTeX rendering and the bundled one-page PDF text reference | [resume](../tests/resume.test.ts), [PDF](../tests/pdf.test.ts) |
| Truth checks for titles, GPA, numbers, and excluded skills. Approved GPA flows into the next run. | [lint](../tests/lint.test.ts), [proposals](../tests/proposals.test.ts), [pipeline](../tests/pipeline.test.ts) |
| Seed, resume, and note import preserve evidence and reject unsupported proposals | [import](../tests/import.test.ts), [notes](../tests/notes.test.ts) |
| Chat waits for approval, blocks stale proposals, and supports undo | [chat](../tests/chat.test.ts) |
| ATS safe export removes header glyph noise. Job fixture checks graduation and hard-skill gaps. | [PDF](../tests/pdf.test.ts), [ATS](../tests/ats.test.ts) |
| Mock run export, deadlock resolution, page fitting, and cancellation | [pipeline](../tests/pipeline.test.ts), [models](../tests/models.test.ts) |
| Local transcription and cancellation cleanup | [speech](../tests/speech.test.ts) |
| Shared IPC handlers, browser session checks, and file transfer | [IPC](../tests/ipc.test.ts), [web server](../tests/web-server.test.ts) |

## Project layout

| Path | Responsibility |
| --- | --- |
| [src/core](../src/core) | Workspace, import, truth checks, LaTeX, ATS, model calls, pipeline, and speech |
| [src/main](../src/main) and [src/preload](../src/preload) | Electron window, shared handlers, and the typed preload bridge |
| [src/server](../src/server) | Local web launcher, session handling, and transport |
| [src/renderer](../src/renderer) | React screens shared by desktop and web |
| [package](../package) and [mock](../mock) | Bundled templates, prompts, schemas, sample data, and model fixtures |

## Add an IPC channel

Declare the request and response in [`IpcContract`](../src/shared/ipc.ts). Implement the handler in the matching module under [`src/main/handlers`](../src/main/handlers) and include it in `createHandlers`. Call it from the renderer with `useInvoke` or `useIpcQuery`. The preload and web server dispatch the shared handlers. For data that needs special transport, follow the existing browser upload and binary audio paths. Check both entry points and extend the matching handler or transport tests for new behavior.

[Original implementation plan](design/plan.md)
