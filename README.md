<p align="center">
  <img src="docs/branding/round4/logos/png/01-resumingo-courier.png" width="160" height="160" alt="Resumingo courier flamingo">
</p>

<h1 align="center">Resumingo</h1>

<p align="center">Tailor your resume to any job using only what is true.</p>

[![Business Source License 1.1](https://img.shields.io/badge/license-BUSL--1.1-blue)](LICENSE)

Resumingo is a local Windows desktop app that tailors a one page LaTeX resume to any job posting. It keeps a living profile of approved career facts, skills, identity and rules, and treats uploaded resumes and brain dump notes as the only source of truth. Tailoring runs a Claude Code and a Codex CLI against each other until both approve, then renders the result into the locked LaTeX template, compiles it locally to one page, and scores it like an ATS and a recruiter would. Nothing changes until it is approved, every approval is versioned with git, and the app itself makes no network calls.

## Setup on a fresh Windows 11 machine

1. **Node.js 22.12 or newer** (the `engines` field pins `>=22.12.0`; 22 LTS works). Electron 42 is pinned in devDependencies and installed by the `postinstall` step, so no separate Electron install is needed.
2. **Git for Windows.** The app versions the workspace with system git, so it must be on PATH. Set your normal `user.name` and `user.email` if they are missing.
3. **A TeX distribution.** The spec recommends TeX Live with the full scheme via `install-tl-windows.exe`, which includes Perl for `latexmk`. MiKTeX also works. Enable "install missing packages on the fly" in MiKTeX Console so `pdflatex` can pull packages the template needs. With MiKTeX, `latexmk` needs Perl (the app can fall back to the Perl that ships with Git for Windows).
4. **Claude Code and Codex CLIs.** Install both, then in a new terminal run `claude --version` and `codex --version` and confirm both are logged in. The app talks to the models only through these two CLIs.
5. **Install dependencies.**
   ```powershell
   npm install
   ```
   (or `npm ci` for a clean install). The `postinstall` script installs Electron.
6. **Run in development.**
   ```powershell
   npm run dev
   ```
7. **Build the installer.** Fetch the Whisper binaries first so the Windows installer can bundle the CPU build.
   ```powershell
   node scripts/fetch-whisper.mjs
   npm run dist
   ```
   This runs `electron-vite build` then `electron-builder --win nsis`. The installer lands in `dist/` (for example `dist/Resumingo Setup 0.1.0.exe`).
8. **Open Doctor.** The first window shows the Doctor screen. Confirm every check is green: git, `claude --version`, `codex --version`, detected CLI flags, `latexmk`, `pdflatex`, the baseline compiling to one page with extracted text matching the bundled sample PDF, and the optional speech checks.

## Voice

Speech to text uses a bundled `whisper.cpp` CPU build (`whisper-cli.exe` and its DLLs). The speech model is the one thing the app downloads at runtime: it is fetched once from the Doctor screen or from the mic button, and that is the only network call the app ever makes. The default model is `small.en`; `base.en` is the fast option. Audio is transcribed on the laptop, is never sent anywhere, and is deleted after transcription unless the keep-audio setting is on.

The GPU (CUDA 12.4) build was tested and does not accelerate the RTX 5070. Its kernels cover compute capabilities 5.0 through 9.0, and the RTX 5070 is Blackwell (`sm_120`), so no native kernel matches and whisper falls back to a path that is about 55 times slower than CPU. The CPU build is therefore the default and the only one bundled. For development, fetch the binaries and a test model with:

```powershell
node scripts/fetch-whisper.mjs            # CPU and GPU builds into resources/whisper/
node scripts/fetch-dev-model.mjs base.en  # test model into resources/whisper/dev-models/
```

`fetch-dev-model.mjs` also accepts `small.en`.

## How the app calls the CLIs

Both CLIs run from the main process, read only, with the prompt on stdin and a timeout (default 6 minutes, 3 for the assistant), cancellable by killing the process tree.

Claude:

```
claude -p --output-format json --json-schema <schema> --tools "" --strict-mcp-config --disable-slash-commands --setting-sources project --system-prompt "..." --no-session-persistence [--model <m>]
```

Codex:

```
codex exec -s read-only --skip-git-repo-check --ephemeral --ignore-user-config --color never --output-schema <schema file> -o <tmp file> -c model_reasoning_effort=<medium> [-m <model>] -
```

Why the flags look this way:

- The lean flags limit which MCP servers, plugins, and skills the CLI loads.
- `--bare` is not used because it disables OAuth login.
- `claude.cmd` is resolved to the real `claude.exe` and spawned directly, so prompts do not pass through `cmd.exe` and its 8191 character limit. Schemas are minified (descriptions dropped when needed) to fit the argument budget.
- Codex `--ignore-user-config` resets reasoning effort to none, so the app passes `-c model_reasoning_effort=<value>` from settings (default `medium`).

At startup the app runs `claude --help` and `codex exec --help`, detects which flags exist, and only passes flags the installed version supports. If structured output is unavailable, the app asks for one fenced JSON block, validates with Ajv, and retries once with the validation errors appended. `--model` / `-m` are passed only when a model is set in settings.

### CLI flag deviations from the spec

PROMPT.md section 8 describes the intended flags. The app adds these:

- Claude: the lean restriction set `--strict-mcp-config --disable-slash-commands --setting-sources project --system-prompt <short> --no-session-persistence` plus `--tools ""`, none of which section 8 named. Section 8 said "restrict tools" generally; the app does it with these flags.
- Codex: `--ephemeral`, `--ignore-user-config`, `-c model_reasoning_effort=<value>` and `--color never` are added beyond section 8, which only listed a read only sandbox, `--skip-git-repo-check`, `-o <file>` and stderr streaming.
- Both CLIs resolve their `.cmd` shim to the native `.exe` (a Windows specific addition not in section 8).

## Mock mode

Mock mode swaps the real `claude` and `codex` for dependency free Node scripts in `mock/` that read a prompt on stdin and print a valid fixture, so the whole app runs end to end without spending tokens. Turn it on from Settings (the Mock mode switch writes `settings.mock_mode`) or with the `RESUME_TAILOR_MOCK=1` environment variable. Pick a scenario with `RT_MOCK_SCENARIO`: `normal` (default, the debate converges), `deadlock` (reviews never approve and the deadlock UI takes over), or `pagefit` (the draft starts at two pages and is trimmed). `RT_MOCK_DELAY_MS` fakes work time and `RT_MOCK_FAIL` makes a named prompt fail for error path tests. See `mock/README.md` for the routing table and scenarios.

## Workspace layout and data

The workspace defaults to `%USERPROFILE%\ResumeTailor`. Override it with `RESUME_TAILOR_WORKSPACE`, or with a `workspacePath` in `app-config.json` inside the Electron user data directory (`%APPDATA%\Resume Tailor`). The workspace holds `profile/`, `rules/`, `template/`, `resumes/`, `notes/`, `chat/`, `proposals/`, `runs/` and `settings.json`, plus a `.git` directory.

Every approved change set is one git commit. Commits add only the files the approval touched, so autosaved notes and run files never get swept into an approval commit. Undo writes back the parent version of each touched file and commits "Undo: ...". Undo is refused with a clear message if a later commit changed the same file, or if the file has local uncommitted edits, so it never silently loses newer work.

The repository ships a fictional sample for Jordan Lee. To import personal data on desktop, choose **Import seed from a folder…** on the welcome screen or under **Settings → Template and workspace → Seed profile**. Select a folder containing `seed_profile.md`, `skills_inventory.md`, and `identity.json`. Review the proposed changes in **Pending changes**. The **Import seed profile** button uses the bundled sample.

Keep your personal seed folder and workspace outside the source checkout. Personal facts and resumes are stored in your workspace and its local approval history. Keep both the personal seed folder and workspace out of source repository commits. For a personal resume layout and header, upload your own LaTeX resume and set it as **Base**.

## Acceptance tests

Run them all with `npm test` (`vitest run`). Compile tests skip with a message when `latexmk` is missing.

| # | Acceptance test | Covered by |
|---|---|---|
| 1 | Golden render matches the baseline byte for byte | `tests/resume.test.ts`: "reproduces the LF golden body byte for byte" |
| 2 | Baseline compiles to one page and matches the bundled reference text | `tests/pdf.test.ts`: "compiles one page with the same whitespace-normalized text as the bundled reference" (skips without latexmk) |
| 3 | Linter blocks bad titles, GPA, banned titles, em dashes, never claim skills, unknown numbers | `tests/lint.test.ts`: "accepts the baseline..." plus the `blocks %s` cases (title_mismatch, gpa_mismatch, banned_title, no_dashes, never_claim_skill, unknown_number) |
| 4 | Nothing hardcoded, new GPA flows through with no code change | `tests/proposals.test.ts`: "updates identity fields and roles and feeds the new GPA to lint" |
| 5 | Import proposes exactly GPA, date and bullet changes, never archives on absence | `tests/import.test.ts`: "imports just the GPA, role dates and corrected fact, then drops unchanged quotes on re-upload" |
| 6 | Brain dump never invents a number | `tests/notes.test.ts`: "extracts a fact without a made-up metric..." and "filters claims whose source quote does not contain the proposed number" |
| 7 | Assistant proposals are inert until approved; stale proposals are blocked | `tests/chat.test.ts`: "proposes an ATS change, commits on approval and undoes it byte for byte" and "includes rejection reasons in the next turn and blocks stale approvals" |
| 8 | Header icon junk is a warning and the ATS safe export removes it | `tests/pdf.test.ts`: "finds real FontAwesome header junk..." and "exports an ATS safe PDF without the header warning"; also `tests/ats.test.ts` asserts parse_integrity stays good with an ATS safe fix |
| 9 | Mock mode runs a full run including deadlock and a two page page fit | `tests/pipeline.test.ts`: the export test, "records a deadlock and completes after a version is selected", and "fits an initial two page build and records the page fit changes" |
| 10 | TQL posting flags the graduation window, gaps C#/.NET/Angular, surfaces real facts | `tests/ats.test.ts`: "acceptance 10: deterministic core on the TQL posting"; `tests/pipeline.test.ts` end to end export test also asserts gaps stay off the resume |
| 11 | Cancel during a model call kills the process tree within 2 seconds | `tests/pipeline.test.ts`: "cancels a model call within two seconds"; `tests/models.test.ts`: "cancels the entire %s process tree within two seconds" |
| 12 | Voice transcribes correctly with no network and discards on cancel | `tests/speech.test.ts`: "transcribes update_gpa.wav with base.en and makes no network call" and "cancel deletes temp files and nothing is saved". Manual: the transcript landing in the input box, sending only on Enter with auto send off, and Esc discarding the recording are renderer behaviors not automated. |

## Troubleshooting

- **Doctor red: latexmk not found.** Install Perl (TeX Live full includes it; with MiKTeX either install Perl or point the app at the Perl that ships with Git for Windows) and make sure `latexmk` is on PATH.
- **MiKTeX update nags.** Run MiKTeX Console and let the on-the-fly package installation settle, or run a manual package update, then re-run Doctor so `pdflatex` has what the template needs.
- **CLI not logged in.** Run `claude` and `codex` once in a terminal and finish login. The app resolves the shim to the real `.exe`, so both must be on PATH (or set the paths in Settings).
- **Speech model missing.** The mic button opens a one click setup; choose a model and it downloads once. For development, run `node scripts/fetch-dev-model.mjs base.en`.
- **Doctor red items.** Each red item shows a fix hint. Fix the item, then re-run Doctor; the baseline compile and reference PDF comparison also re-run there.

## Project structure

```
package/       read only copy of the spec (templates, seed, prompts, schemas, config)
scripts/       fetch-whisper.mjs, fetch-dev-model.mjs, make-test-audio.ps1
mock/          fake claude and codex executables plus fixtures for mock mode
resources/     whisper.cpp binaries (cpu/, gpu/), test WAVs
src/core/      pure Node + TypeScript logic, unit tested (workspace, resume, lint, latex, pdf, ats, models, proposals, import, notes, chat, pipeline, speech, doctor)
src/main/      Electron main process and IPC handlers
src/preload/   contextBridge exposing the typed window.api
src/shared/    shared types and the IPC contract
src/renderer/  React UI (Tailwind, Radix, Monaco, pdf.js)
tests/         Vitest acceptance and unit tests
```

Run `npm run typecheck`, `npm test`, and `npm run build` to verify before shipping.

## License

Copyright © 2026 Anshul Raman.

Resumingo 0.1.0 is available under the [Business Source License 1.1](LICENSE). On December 4, 2030, it changes to Apache License, Version 2.0, under the terms in LICENSE. For commercial licensing, see [COMMERCIAL.md](COMMERCIAL.md) or contact [@itsramananshul on GitHub](https://github.com/itsramananshul).
