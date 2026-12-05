# Resumingo: spec package

This folder is everything a coding agent needs to build Resumingo, a local Windows desktop app that keeps approved career facts up to date from resumes, notes and chat, and tailors a LaTeX resume to any job using Claude Code CLI and Codex CLI together. It compiles resumes locally and scores them against ATS criteria. The included seed and baseline depict fictional candidate Jordan Lee.

## How to use this package

1. Unzip it into an empty folder, for example `C:\dev\resume-tailor`.
2. Open that folder in your coding agent (Claude Code or Codex).
3. Give the agent this instruction:

   > Read PROMPT.md and every file it references in this folder, then build the app exactly as specified. Start by writing PLAN.md, then continue building without waiting for me.

4. Voice needs nothing extra up front: the app's Doctor screen downloads the local speech model (whisper.cpp) when you click install. Speech is transcribed on your laptop.
5. Before the first real run, install TeX Live for Windows (full scheme) so `latexmk` and `pdflatex` are on your PATH, and make sure `claude --version` and `codex --version` work in a new terminal.

## How your data works in the app

- Nothing about you is hardcoded. GPA, dates, titles and facts come from the resumes you upload and the changes you approve.
- On first launch, upload your current resume, import the bundled fictional seed, or choose your own seed folder from the welcome screen or Settings. Imports generate proposals for review.
- New job, new project, new GPA: upload the new resume, or write it in Notes, or tell the assistant in chat (type it or hit the mic and say it). You approve each change, and every change can be undone.

## Preparing a personal seed folder

| File | What to fill in |
|---|---|
| `data/seed/seed_profile.md` | Copy the table structure and replace sample facts with your own. |
| `data/seed/skills_inventory.md` | Use the four sections and supply evidence for verified skills and competencies. |
| `data/seed/identity.json` | Supply your name, education, roles, and optional email and phone. |

Keep the three personal files together outside the source checkout. Edit personal and ATS rules in your workspace Settings.

## Folder map

- `PROMPT.md`: the build instructions for the coding agent.
- `templates/`: the sample LaTeX template, the baseline body (LaTeX and JSON), and the locally compiled reference PDF. The original parity check used an Overleaf reference.
- `data/seed/`: seed profile, skills inventory and identity. Imported once as proposals; after that the app's workspace is the source of truth.
- `data/my_rules.*`, `data/style_rules.md`: your personal rules and general writing rules.
- `config/`: locked ATS checks, editable ATS rules prompt, default settings.
- `schemas/`: JSON Schemas for every model output, including proposals, chat turns, brain dump extraction and resume import.
- `prompts/`: prompt templates for every step (job extraction, ATS, draft, review, revise, page fit, resume import, brain dump, assistant).
- `reference/`: working reference renderer and linter (Node).
- `docs/ATS_RESEARCH.md`: research on how ATS systems parse and rank resumes, with sources.
- `examples/tql_bigInterview/`: expected ATS report behavior on the TQL fixture.

## Quick checks you can run yourself (Node 18 or newer)

```
node reference/renderBody.mjs templates/body_baseline.json > body.tex
node reference/lint.mjs templates/body_baseline.json data/seed/seed_profile.md data/seed/skills_inventory.md data/seed/identity.json data/my_rules.json
```

The first reproduces the sample body exactly. The second should report no blocking problems.
