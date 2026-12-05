# Resumingo build plan

Original implementation notes for the desktop build. See the [current architecture](../how-it-works.md) for the web app and the [install guides](../../README.md#quick-start) for supported setups.

## Architecture

Electron app built with electron-vite. Three layers, one rule: all file access and process spawning happen in the main process.

```
src/
  core/        Pure Node + TypeScript. No Electron imports, so every piece is unit tested with Vitest.
    workspace/   workspace creation, settings, JSON and markdown storage, git versioning
    resume/      renderer (port of reference/renderBody.mjs), LaTeX parser, template + knobs, ATS safe variant
    lint/        linter (port of reference/lint.mjs), driven by identity.json, skills.json, my_rules.json
    latex/       latexmk compile, log parsing, error mapping to body lines
    pdf/         pdf.js text extraction (positions, font sizes, fill colors), layout check
    ats/         deterministic checks, keyword matching with aliases, score, merge with LLM report
    models/      ModelAdapter, ClaudeAdapter, CodexAdapter, flag detection, Ajv validation, mock mode
    prompts/     prompt filling from the package prompt templates
    proposals/   validation, one apply() per action type, batch apply + commit, undo, history
    import/      text extraction (tex, pdf, docx), header/body/footer split, seed import, resume import
    notes/       brain dump entries and extraction
    chat/        assistant turns
    pipeline/    tailoring run orchestrator (debate, deadlock, directives, pins, page fit, exports)
    speech/      SpeechToText interface, whisper.cpp engine, model install, vocabulary prompt
    doctor/      environment checks
  main/        Electron main: window, security, IPC handlers that call core
  preload/     contextBridge exposing one typed API (window.api)
  shared/      types and the IPC contract shared by main and renderer
  renderer/    React UI (Tailwind, Radix based shadcn style components, Monaco, pdf.js)
package/       read only copy of the spec package (templates, seed, prompts, schemas, config)
mock/          fake claude and codex executables plus fixtures for mock mode
tests/         acceptance tests (section 14)
```

## Key decisions and deviations

1. **Claude is called in lean mode.** Default startup can load user-level MCP servers, plugins and skills. The adapter always passes `--strict-mcp-config --disable-slash-commands --setting-sources project --tools "" --system-prompt <short> --no-session-persistence`. `--bare` is not used because it disables OAuth login.
2. **Windows shims.** `claude` is installed as `claude.cmd`, which goes through cmd.exe (8,191 character limit). The adapter resolves the shim to the real `claude.exe` and spawns it directly. Prompts go through stdin. Schemas are minified (descriptions kept only where small) before going on the command line.
3. **Codex** runs with `-s read-only --skip-git-repo-check --ephemeral --ignore-user-config --output-schema <file> -o <file>`. `--ignore-user-config` drops the reasoning effort to none, so the app passes `-c model_reasoning_effort=<setting>` (default medium).
4. **Git**: system git (Git for Windows), not isomorphic-git. Approvals commit only the files they touched (`git add -- paths` then `git commit -- paths`) so autosaved notes and run files never get swept into an approval commit. Undo writes back the parent version of each touched file and commits "Undo: ...". If a later commit changed the same file, undo is refused with a clear message instead of silently losing that later change.
5. **Deterministic LaTeX import.** For `.tex` resumes in this template's format, the app parses the body deterministically (inverse of the renderer) and derives identity facts in code, so GPA, date and title differences become `update_identity` proposals without depending on the model. The model adds fact level proposals. The app filters model output: no `archive_fact` for facts that are merely missing, no duplicates of deterministic identity proposals, and on re-upload no proposals whose quote is unchanged from the previous version.
6. **Seed import is deterministic.** `seed_profile.md`, `skills_inventory.md` and `identity.json` are parsed in code into proposals (source type `seed`). Desktop users can import the bundled sample or choose their own folder. No tokens needed.
7. **Prompt appendix.** Package prompts are used verbatim. The app appends a short "App notes" block where it needs to (target formats for proposals, user directives, pinned bullets). Package files are never modified.
8. **TeX distribution.** The [Windows install guide](../install/windows.md) covers MiKTeX and TeX Live. The bundled sample reference was compiled locally with pdfLaTeX.
9. **whisper.cpp binaries** are fetched at build time by `scripts/fetch-whisper.mjs` into `resources/whisper/` and bundled, so the only runtime download is the speech model.
10. **Network.** The renderer can load only `file:`/app URLs; all other requests are blocked by a session filter. The main process has exactly one network path: the speech model download, triggered by a click.

## Build order

Follows section 15 of PROMPT.md. Core first with tests, then IPC, then screens.
