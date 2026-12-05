# Build "Resumingo": a local desktop app that keeps my career facts up to date and tailors my LaTeX resume to any job, using Claude Code and Codex together

You are building a desktop application for job seekers. Read this whole prompt and every file in this folder before writing any code. The files are the specification and seed data.

## 0. What the app does

I write my own resumes. When I apply to jobs I want tailored versions made fast, and I want them built only from what is actually true about me.

1. **My resumes are the source of truth.** I upload the resumes I write (LaTeX, PDF or DOCX). The app reads them and keeps a living profile of facts about me. When I upload a newer resume with a new job, a new project, a new GPA or new numbers, the app proposes the profile updates and I approve them. Nothing about me is hardcoded in the app.
2. **I can brain dump.** A notes area where I can write as much as I want, messy and rambling, about things I did or want on my resume. The app turns it into clean, reviewable fact proposals and asks me about anything vague.
3. **I can talk to the app.** A chat panel where I type or speak (mic button, transcribed locally on my laptop) to an assistant that knows my profile, rules, ATS settings and current run. It can explain things and propose changes anywhere in the app (profile, skills, my rules, ATS rules, settings, the current resume). Every change appears as a proposal card with an exact before and after. **Nothing changes until I approve it.** Every approved change is versioned and can be undone.
4. **Tailoring.** I paste a job description. The app scores my base resume like an ATS and a recruiter would, then **Claude Code CLI** drafts a tailored body, **Codex CLI** reviews it, Claude revises, and they go back and forth until both approve or I step in. The app renders the result into my exact LaTeX template (header and availability line locked), compiles it locally with pdfLaTeX, checks one page and ATS parsing, fixes layout with a small second debate if needed, re-scores, and shows me the LaTeX, a crisp PDF, a bullet level diff and a Big Interview style ATS report.

Everything runs on my Windows laptop. Models are reached only through the two CLIs already installed and logged in on my machine.

This must feel like a real, polished product, not a gimmick: fast, clear, every action reviewable, nothing magic happening behind my back.

## 1. Non negotiable rules

1. **Truthfulness.** Resume text may only come from approved facts in the live profile and skills in the live inventory (verified or comfortable). Every bullet carries the fact IDs it is based on. The linter (`reference/lint.mjs`) blocks any number not present in an approved fact, any "Never claim" skill, any title, date, GPA or graduation date that differs from the identity facts, and anything banned in My Rules. Missing skills go to "Skills to learn". No hidden text, no keyword stuffing.
2. **Nothing personal is hardcoded.** GPA, graduation date, titles, dates and personal rules are data in the workspace, derived from my resumes and my approved changes. Code reads them at run time. If my GPA or dates change on a new resume, everything follows after I approve the import.
3. **Approval gate.** The assistant, the brain dump extractor and the resume importer only produce proposals. Only my approval applies a change. The one exception is a direct manual edit I make myself in an editor, which is applied immediately and still recorded in history.
4. **Locked template.** The header (name, contact line, icons, QR code) and footer (availability line) of the base template never change during tailoring. Only the region between the body markers is generated, plus the six lines tagged `% @knob:<name>` within the limits in settings.
5. **Agents never write LaTeX.** They output JSON (`schemas/resume_body.schema.json`). The app renders LaTeX with the reference renderer (`reference/renderBody.mjs`). Golden test: rendering `templates/body_baseline.json` reproduces `templates/body_baseline.tex` byte for byte.
6. **One page, readable.** Exactly one page. Never reduce the font size.
7. **No em dashes or en dashes** in resume text, and please none in the app's own UI copy.
8. **Local and private.** The app itself makes no network calls. Only the two CLIs talk to their providers. Voice is transcribed on my laptop; audio never leaves the machine and is never saved unless I turn that on. The one allowed download is the speech model, fetched once from the Doctor screen when I click to install it.

## 2. Files in this folder

| Path | What it is |
|---|---|
| `templates/resume_template.tex` | My current LaTeX template with the body placeholder and knob tags. |
| `templates/body_baseline.tex` / `.json` | My current approved one page resume body, as LaTeX and JSON. |
| `templates/resume_baseline_full.tex` | Template plus baseline body, ready to compile. |
| `templates/resume_baseline_reference.pdf` | The sample resume compiled locally for compile parity checks. The original check used an Overleaf reference. |
| `data/seed/seed_profile.md` | Seed facts with IDs and a bullet library. Imported on first launch as proposals, like any resume. Not a source of truth after that. |
| `data/seed/skills_inventory.md` | Seed skills inventory: verified, comfortable, never claim, soft skills with evidence. |
| `data/seed/identity.json` | Seed identity facts (name, school, degree, GPA, graduation, roles). Regenerated whenever a new base resume is approved. |
| `data/my_rules.md` / `my_rules.json` | My personal rules (human text for prompts, JSON for the linter). Editable through approved proposals. |
| `data/style_rules.md` | General writing and formatting rules. |
| `config/ats_fixed_checks.json` | Locked ATS checks (Big Interview style categories plus parse integrity and format). Weights editable, checks not deletable. |
| `config/ats_rules_default.md` | Default text of my editable ATS Rules prompt. |
| `config/settings.example.json` | Default settings. |
| `schemas/*.schema.json` | JSON Schemas for every model output, including `proposal`, `assistant_turn`, `fact_proposals`, `resume_import`. |
| `prompts/01..09_*.md` | Prompt templates with `{{PLACEHOLDERS}}`: job extraction, ATS evaluation, draft, review, revise, page fit, resume import, brain dump, assistant. |
| `reference/renderBody.mjs`, `reference/lint.mjs` | Working reference renderer and linter. |
| `docs/ATS_RESEARCH.md` | How real ATS systems parse and rank resumes, with sources. Read it. |
| `examples/tql_bigInterview/` | Big Interview screenshots for a real posting and the expected behavior on that job. Visual reference and acceptance test. |

## 3. Tech stack

- Electron + Vite + React + TypeScript, Windows first (Windows 11), macOS later without rewrites.
- Tailwind CSS + shadcn/ui (Radix) + lucide icons. Framer Motion only for small transitions.
- Monaco Editor for LaTeX, JSON and markdown.
- pdf.js (pdfjs-dist) for preview and text extraction. Render at `window.devicePixelRatio`; never show low resolution rasters.
- Ajv for schema validation. cross-spawn and tree-kill for the CLIs.
- mammoth (DOCX to text) for DOCX imports.
- whisper.cpp (Windows build of `whisper-cli`, with a GGML model, default `small.en`, `base.en` as the fast option) for local speech to text. Prefer GPU builds (CUDA or Vulkan) when available, CPU otherwise. Wrap it behind a `SpeechToText` interface so the engine can be swapped later.
- isomorphic-git (or the system git) to version the workspace: every approved change set is one commit with a readable message; undo reverts that commit.
- Storage: plain JSON and markdown files in a workspace folder (default `%USERPROFILE%\Resumingo` on Windows and `~/Resumingo` on macOS and Linux). No database. The old default workspace moves automatically on the first launch after an update if the new folder does not exist.
- Security: `contextIsolation: true`, no `nodeIntegration` in the renderer, all process spawning and file access in the main process behind a typed IPC API exposed via `preload`.

## 4. Workspace layout and data model

```
Resumingo/
  profile/
    profile.json        facts: [{ id, section, text, numbers[], sources[{type, ref, quote}], status: active|archived, created, updated }]
    identity.json       name, education {school, degree, gpa, graduation}, roles [{org, title, dates}]
    skills.json         verified [{skill, category, evidence[]}], comfortable [...], never_claim [...], soft [{competency, evidence[]}]
    bullet_library.json approved bullets from the base resume, each with fact IDs
  rules/
    my_rules.md, my_rules.json, style_rules.md, ats_rules.md, ats_checks.json
  template/
    resume_template.tex  (locked header and footer from the base resume)
  resumes/<id>/         original file, extracted text, import.json, meta.json {name, uploaded, is_base}
  notes/<id>.md         brain dump entries, plus <id>.extraction.json
  chat/<session>.jsonl  chat messages and assistant turns
  proposals/history.jsonl every proposal with status (pending, approved, edited_and_approved, rejected), the applied diff, origin, timestamps
  runs/<YYYY-MM-DD_HHmm>_<company>_<title>/  everything for one tailoring run
  settings.json
  .git/
```

On first launch: create the workspace, copy `rules/` and `template/` from this package, then offer to import the bundled sample, choose a private seed folder containing all three seed files, or upload a current resume. Each import requires proposal review.

## 5. Resumes: the source of truth

**Resumes screen.** A library of my uploaded resumes (for example "Professional 1 page", "Honors 3 page", "Full master"). Upload by drag and drop or file picker: `.tex` (preferred), `.pdf`, `.docx`. One resume is marked **Base**: tailoring starts from its body and its template.

**Import flow** (prompt `07_import_resume.md`, schema `resume_import`):
1. Extract source text (LaTeX source as is; PDF text via pdf.js; DOCX via mammoth).
2. For LaTeX, also split deterministically into header, body and footer using the section markers and `\begin{document}`; for the base resume this becomes the locked template (ask me to confirm the split visually).
3. The model parses the body into ResumeBody JSON, extracts identity facts, and proposes profile changes (add_fact, update_fact, update_identity, add_skill) with exact quotes.
4. **Import review screen:** left, the resume rendered; right, proposals grouped by section, each with before and after, source quote highlighted in the resume, and Approve / Edit / Reject. "Approve all high confidence" button. Questions from the model appear inline with an answer box.
5. If the resume is set as Base: after approval, regenerate `identity.json`, `bullet_library.json` and `template/resume_template.tex` (header and footer from this resume, knob tags re added), and compile it once to confirm it matches.
6. Re-uploading a newer version of a resume shows a diff against the previous version and only proposes what changed.

Resumes are often shortened for space, so the importer never archives facts just because they are missing; it only proposes archive when the new resume contradicts a fact.

## 6. Brain dump (Notes)

**Notes screen.** A journal: a list of entries on the left, a large, distraction free editor on the right with autosave. I can write thousands of words, paste text, or drop a text file. No length limit (chunk long notes for the model if needed).

"Extract" (prompt `08_brain_dump.md`, schema `fact_proposals`) produces proposals grouped by topic with the exact quote from my note. Vague claims become questions, never invented numbers. I answer questions inline; answers are appended to the entry and re-extracted. Approved proposals become profile facts with `source.type = brain_dump`.

## 7. Assistant chat with approvals

**A chat panel** available on every screen (toggle from the top bar and with Ctrl+J), plus a full page mode. I can type or talk. Markdown rendering, long messages fine, code and file paste, a stop button, and live status while the model works.

- Each message goes to prompt `09_assistant.md` (schema `assistant_turn`) with the context listed there: current screen, current run, profile, identity, skills, My Rules, ATS Rules, settings, recent proposal history and the conversation.
- The reply shows as a chat message. Proposals render inline as cards: summary, target, an exact before and after diff (text diff for strings, JSON diff for values), reason, confidence, and Approve / Edit / Reject. Rejecting can take a short reason that the assistant sees next turn.
- A **Pending changes** tray in the top bar shows the count of unapproved proposals from any source (chat, notes, imports) and lets me review them in one place, approve in batch, or clear them.
- Before applying, the app validates each proposal: schema valid; `before` matches the current value exactly (otherwise mark it stale and ask the assistant to refresh it); for new or updated facts, every number in the fact text must appear in the source quote; edits to a run's resume must pass the linter. Invalid proposals cannot be approved and show why.
- Applying a batch writes the files, commits to the workspace git with a message like "Approved 3 changes from chat: GPA, ATS rule, Task Harbor fact", and shows an Undo toast. A History screen lists every commit with its diff and an Undo button.
- Action types and what they touch are defined in `schemas/proposal.schema.json`. Implement an `apply(proposal)` function per action type, each with a unit test.
- **Voice input (mic button next to the send button):**
  - Two ways to use it: click to start and click to stop, or hold Ctrl+Space to talk and release to stop. Esc cancels and throws the recording away.
  - While recording: a live waveform or level meter, a timer, and a clear red recording state. A partial transcript appears in the input box as I speak (transcribe in rolling chunks of a few seconds), then the full recording is transcribed once more at the end for accuracy and replaces the partial text.
  - The final transcript lands in the input box as normal editable text. I review or fix it and press Enter to send. A setting "Send automatically after I stop talking" (off by default) skips the review.
  - Long rambles are fine: no recording limit other than a setting (default 15 minutes). Chunk long audio for the transcriber.
  - Capture with `getUserMedia` in the renderer, convert to 16 kHz mono WAV, pass the audio to the main process over IPC, and run `whisper-cli` there. Use Electron's permission handler to allow the microphone only for the app's own window. Microphone picker in Settings.
  - Feed my vocabulary to the transcriber as an initial prompt so names come out right: my name, company and project names, tech terms and skills from the profile and skills inventory (for example Cedar Ridge Labs, Campus Lantern, Task Harbor, Dockworks, ESP32, LaTeX, Codex).
  - Messages sent by voice are marked with a small mic icon, and the assistant is told the text is a voice transcript by filling `{{INPUT_MODE}}` with `voice` (see `prompts/09_assistant.md`).
  - If no speech model is installed, the mic button opens a one click setup (choose model, download, done) instead of failing.
- Examples the assistant must handle well: "I got a 3.6 this semester, update my GPA" (update_identity with before and after, no guessing about cumulative versus term: it asks which one goes on the resume); "for testing jobs always lead with my test suite numbers" (update_ats_rules or update_rule); "add that I built X with Y and it handled Z users" (add_fact, and a question if Z is vague); "make the Task Harbor bullet shorter in this run" (edit_run_bullet with the exact new text, linted).

## 8. Calling the CLIs

Run both from the main process, in the relevant workspace or run folder, read only.

- **Claude Code:** `claude -p` with `--output-format json` and `--json-schema <schema>`; prompt through **stdin** (Windows command lines are about 8,000 characters max). Restrict tools so it cannot edit files or run commands. Pass `--model` only if set.
- **Codex CLI:** `codex exec` with the prompt on stdin, `--output-schema <schema file>`, `-o <file>` for the final message, a read only sandbox, and `--skip-git-repo-check` (or a git repo in the folder). Pass `-m` only if set. Stream stderr progress into the UI log.
- At startup, read `claude --help` and `codex exec --help`, detect which flags exist, and adapt. If structured output is unavailable, ask for one fenced JSON block, extract, validate with Ajv, retry once with the errors appended.
- One interface: `ModelAdapter.run(promptText, schemaName) -> { json, raw, durationMs, sessionId? }`, with `ClaudeAdapter` and `CodexAdapter`. Roles (drafter, reviewer, ats_evaluator, job_extractor, importer, note_extractor, assistant, page_fitter, page_fit_verifier) are mapped to adapters in settings.
- Every call: timeout (default 6 minutes, assistant 3 minutes), cancellable (kill the process tree), and logged with the exact prompt, raw output and parsed JSON.
- **Mock mode:** fake `claude` and `codex` scripts returning fixtures, so the full app can be tested without tokens.

## 9. Tailoring pipeline (one run)

Run folder `runs/<YYYY-MM-DD_HHmm>_<company>_<title>/`.

1. Input: job description (required), apply URL (optional).
2. Extract job (`01_extract_job.md`, schema `job_description`) to `job.json`.
3. Baseline ATS: render the base body, compile, extract text, run deterministic checks, then the evaluator (`02_ats_evaluate.md`, schema `ats_report`). Show it immediately, including eligibility warnings.
4. Draft (`03_claude_draft.md`, schema `resume_body`), lint.
5. Review (`04_codex_review.md`, schema `review`).
6. Revise (`05_claude_revise.md`, schema `revision`), lint.
7. Repeat until both verdicts are approve and lint has no blocking or major violations, or `max_rounds` (default 4). On deadlock, show both versions side by side with open issues; I pick, edit, or type a directive that outranks both models in the next round. I can also use the chat panel at any time; its run edits are proposals like everything else.
8. Render, compile, extract text.
9. Layout check (section 11). On failure, page fit loop (`06_page_fit.md`, schema `page_fit`, then a verifier review), max 3 rounds, every change shown with before and after and every removed fact listed.
10. Final ATS, before and after per check.
11. Exports: `resume.pdf`, `resume_ats_safe.pdf` (header icon commands removed; see `docs/ATS_RESEARCH.md` section 5), `resume.tex`, `extracted_text.txt`, `transcript.md`, `diff.json`.

At any point I can pause, edit a bullet by hand (with fact ID chips), pin a bullet, and resume.

## 10. ATS module

**Deterministic** (all checks in `config/ats_fixed_checks.json` with method deterministic or both): parse integrity from the pdf.js text layer (contact info extracted; no Private Use Area glyphs U+E000 to U+F8FF; no U+FFFD; no ligatures U+FB00 to U+FB06; standard headings; exactly 1 page; hidden text: near white fill, font size under 6pt, text off page; stray icon symbols before header contact text flagged as a warning fixed by the ATS safe export), job title match, keyword coverage with aliases, frequency and required weighting (matched, addable from my inventory, gap), location, measurable results, keyword repetition cap, format.

**LLM evaluator** (`02_ats_evaluate.md`): receives the locked checks, deterministic results as ground truth, my editable ATS Rules text, job JSON, extracted resume text, profile, identity, skills and My Rules. Returns the full report with experience level, competencies, eligibility flags, top truthful changes, skills to learn, and employer style views (Workday grade, Greenhouse tier, match rate).

**ATS settings:** large editor for my ATS Rules (Reset to default), weights and thresholds per locked check, show or hide per check. The assistant can propose edits to any of these.

## 11. Layout check

From pdf.js text items: page count must be 1; group items into lines by y; a bullet begins at a line starting with the bullet glyph and ends before the next bullet or heading; a last line with 1 or 2 words is an orphan (report the bullet's JSON path); report free lines at the bottom. Feed results into page fit and show them in the UI.

## 12. Local LaTeX and reference parity

TeX Live for Windows (install-tl-windows.exe, full scheme; includes Perl for latexmk). Compile with `latexmk -pdf -interaction=nonstopmode -halt-on-error -file-line-error`. Parse the log and map errors back to body lines.

**Doctor screen:** `claude --version`, `codex --version`, detected flags, `latexmk -v`, `pdflatex --version`, `whisper-cli` present with a model installed and a 3 second test transcription, microphone access, baseline compiles to 1 page, and its extracted text matches `resume_baseline_reference.pdf` (whitespace normalized). Green or red per item with a fix hint.

## 13. Screens and design

Calm, modern, dense but not cramped, in the spirit of Linear or Raycast. Dark by default with a light toggle. Inter (or Geist) for UI, JetBrains Mono for code. One accent color. Subtle borders, rounded cards, quick transitions. Every long operation shows live progress. Empty states that tell me what to do next. Keyboard shortcuts for the main actions.

Left sidebar navigation: **Runs, New Run, Resumes, Profile, Notes, History, Settings.** Top bar: workspace name, Pending changes tray, chat toggle, Doctor status dot.

1. **Runs:** past runs with company, title, date, score before and after, status, search.
2. **New Run:** paste job description and URL, options (job title rule, projects to show, max rounds). Analyze shows the job card and baseline ATS with eligibility banner; Tailor starts the debate.
3. **Run workspace:** left stepper (Extract, Baseline ATS, Draft, Review rounds, Agreement, Compile, Layout, Final ATS, Export) with live status; center tabs **Debate** (Claude and Codex as a chat timeline with verdicts; issues as cards with severity, location and status across rounds; directive box), **Diff** (bullet by bullet with word highlights and fact ID chips that show the fact on hover), **LaTeX** (Monaco, locked regions read only and greyed), **ATS Report** (category list with Good Work / Almost There / Needs Work as documented in `examples/tql_bigInterview/`, detail panel with reason, evidence, fixes, keywords, skills to learn, eligibility, before and after toggle); right **PDF preview** (crisp, zoom, fit width, 1 page badge, switch between Normal, ATS safe, and "What the ATS sees").
4. **Resumes:** library, upload, set Base, import review (section 5), version diff.
5. **Profile:** identity card; facts by section with search, sources (click to jump to the resume line, note or chat message), edit, archive; skills board with Verified, Comfortable, Never claim columns (drag to move); bullet library.
6. **Notes:** journal and editor, Extract, proposals and questions (section 6).
7. **History:** every approved change set with diff and Undo.
8. **Settings:** CLI paths and Doctor, models per role, voice (microphone, speech model, auto send, max recording length, keep audio on or off), debate parameters, layout knob limits, ATS Rules editor, check weights, My Rules editor, style rules editor, template viewer, export and import of the whole workspace as a zip.
9. **Chat panel** (section 7) docked on the right, resizable, available everywhere, with the mic button beside send.

## 14. Acceptance tests (write them, make them pass)

1. Golden render: `renderBody(body_baseline.json)` equals `templates/body_baseline.tex` byte for byte.
2. Baseline compile: 1 page; extracted text equals the bundled sample reference text (whitespace normalized).
3. Lint: baseline has no blocking violations. A body with a title not in identity, a GPA different from identity, a banned title from My Rules, an em dash, a never claim skill, or a number not in any approved fact fails with the right rule.
4. Nothing hardcoded: change `identity.json` GPA through an approved proposal; the next run and the linter use the new value with no code change.
5. Import: uploading a resume whose GPA, an end date and one bullet differ from the profile produces exactly an update_identity for GPA, an update_identity for the date, and an update_fact or add_fact for the bullet; a fact merely missing from the new resume is not archived.
6. Brain dump: a note saying "it got a lot of users" produces a fact without a number plus a question, never an invented number.
7. Assistant: a chat request to change the ATS rules produces a proposal; nothing on disk changes until Approve; Approve commits; Undo restores the previous file exactly. A proposal whose `before` no longer matches is marked stale and cannot be approved.
8. Parse check flags the header icon junk as a warning; the ATS safe export removes it.
9. Mock mode: a full tailoring run completes end to end, including a deadlock path and a page fit path that starts at 2 pages.
10. TQL example: with the TQL job description, the report shows the graduation window eligibility warning, marks C#, .NET and Angular as gaps, never puts them on the resume, and surfaces real testing, debugging and teamwork facts.
11. Cancel during any model call kills the process tree within 2 seconds.
12. Voice: a bundled test WAV saying "update my GPA on the resume" transcribes with the right words; the transcript lands in the input box and is not sent until I press Enter (with auto send off); the app makes no network request while recording or transcribing; Esc during recording discards it and nothing is saved.

## 15. Build order

1. Skeleton, IPC API, workspace creation and git versioning, settings, Doctor.
2. Template handling, renderer port with golden test, latexmk compile, crisp pdf.js preview.
3. Linter port (identity and rules driven), parse integrity and layout checks.
4. CLI adapters with flag detection, structured output, fallback, mock mode.
5. Proposal engine: schema, validation, per action apply functions, Pending tray, History and Undo.
6. Resumes screen and import flow; Profile screen.
7. Notes and extraction.
8. Assistant chat panel, then voice input (whisper.cpp, push to talk, live partial transcript).
9. Job extraction and ATS module with the report screen.
10. Tailoring debate, deadlock handling, directives, pinning; page fit loop.
11. Diff view, runs history, exports, ATS safe variant.
12. Visual polish on every screen, then an electron-builder Windows installer.

## 16. Working with me

- Start with a short `PLAN.md` (architecture, folder structure, any deviation from this prompt), then keep building without waiting.
- Keep the README current with setup steps for a fresh Windows machine (TeX Live, verifying both CLIs, running the app).
- If a CLI flag here does not exist in the installed version, read `--help`, adapt, and note it in the README.
- Never modify the files in this package. Copy what you need into the workspace on first launch.
