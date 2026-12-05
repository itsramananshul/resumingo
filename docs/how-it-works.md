# How Resumingo works

## The source of truth

The workspace stores approved facts, identity, and skills. A fact has a stable ID and source quotes. A resume bullet carries the IDs of the facts it draws on. The linter checks evidence references and numbers against approved facts, compares GPA, titles, and dates with your profile, and enforces the skills and style rules. Resume imports, notes, and chat can propose changes. A proposal only changes the profile or rules after approval. Approval commits include just the files touched, so the workspace's Git history can show and undo the change.

## From job posting to PDF

**Analyze resume** extracts the job requirements and scores the current resume. **Tailor** starts with a Claude Code draft and a Codex review. Claude can revise the draft or explain why it rejected an issue. The loop stops when the reviewed body passes the lint gate, both models agree, and major issues are closed. At the round limit, you can choose a version or restart with a directive. Pinned bullets carry forward into later passes.

Models return a validated JSON body. The renderer fills the LaTeX template, and `latexmk` runs pdfLaTeX locally. The layout check counts pages and inspects rendered lines. Page fit asks for targeted wording changes first, then can use bounded spacing or margin changes. The font size stays fixed. Resumingo can compile a second PDF with the header icons removed. [Resume template](../package/templates/resume_template.tex)

## What the ATS report checks

Resumingo compares the posting with text extracted from the actual PDF. It checks hard-skill keywords and aliases, graduation and other eligibility requirements, text extraction, and layout. It also looks for issues such as tiny, white, or off-page text. A model adds context and suggested fixes to the fixed checks. A keyword you lack stays a gap. The before and after scores are estimates based on the configured checks. [ATS implementation](../src/core/ats/index.ts)

## Model CLI calls

The adapters send prompts on stdin and use only flags advertised by `claude --help` or `codex exec --help`. With support for all flags, the calls have this shape. The model argument is optional.

```text
claude -p --output-format json --json-schema <schema JSON> --tools "" --strict-mcp-config --disable-slash-commands --setting-sources project --system-prompt <app prompt> --no-session-persistence [--model <model>]
codex exec -s read-only --skip-git-repo-check --ephemeral --ignore-user-config --color never --output-schema <schema file> -o <temporary output file> -c model_reasoning_effort=medium [-m <model>] -
```

During development, a tiny call with plain `claude -p` loaded the user's MCP servers and plugins and used about 660,000 tokens. The lean flags limit that startup context while preserving account login. Codex gets its reasoning effort explicitly because the invocation ignores user config. On Windows the app resolves Claude's npm shim to the native executable and minimizes the schema argument to stay within the command-line budget.

If a CLI lacks structured output, the adapter asks for one fenced JSON block. Ajv validates the response, and the adapter retries once with the validation errors. Calls time out after six minutes by default, or three for the Assistant. Cancel stops the process tree. [Claude adapter](../src/core/models/claude.ts) · [Codex adapter](../src/core/models/codex.ts)

## Where data goes

Electron and the web app share the React UI and Node.js services. The Electron renderer calls the services through IPC. The web server listens on `127.0.0.1` and serves the UI with an authenticated local WebSocket and upload endpoint. Each launch makes a new session URL. Keep that URL private.

Resumes, notes, run logs, PDFs, and workspace Git history are stored locally. In live mode, the CLIs send the relevant prompt context, which can include resume, job, and profile text, to their respective providers. Mock mode substitutes local fixtures. Audio goes to the local `whisper-cli` process. The app's direct download is the speech model you select in Doctor or microphone setup.
