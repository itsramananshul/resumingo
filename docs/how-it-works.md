# How Resumingo works

## The source of truth

The workspace stores your resumes, notes, chats, and profile. **Your own stuff counts** uses this material by default. Loose allows reasonable inferences and rounding. No restrictions skips fact checks. Strict requires approved facts, fact IDs, and skills from the inventory. My Rules apply in every mode. Resume and seed imports update the profile immediately. Chat and note suggestions for saved data require approval. Run controls, missing skills answers, and QR link changes apply directly from chat.

## From job posting to PDF

**Analyze resume** extracts the posting requirements and scores your base resume. If GPA or graduation does not meet the posting, the run asks which value to use. Work authorization is shown for reference. Answers apply only to that run.

**Tailor** starts with a strategy. Online research is on by default when the selected CLI supports it. Confirm any conflicting details before the rewrite. Models take turns until both approve the same version and it passes lint. Each compiled draft shows the current ATS match, possible additions, and the best achievable match. The default target is 85%. If the best match falls short, the app asks which missing skills to include for this run. There is no round limit. By default, three rounds with almost no change pause the run if the models have not reached a usable agreement.

The app validates the resume body and compiles your chosen template locally with pdfLaTeX. Both models review the layout even when it already fits. They can trim, restore evidence, or adjust spacing. On a stalled multi-page result the app tries up to three other strategies before asking for input. A one-page result proceeds with any remaining layout warnings. Resumingo can also compile a copy with header icons removed. [Resume template](../package/templates/resume_template.tex)

## What the ATS report checks

Resumingo compares the posting with text extracted from the actual PDF. It checks hard-skill keywords and aliases, graduation and other eligibility requirements, text extraction, and layout. It also looks for issues such as tiny, white, or off-page text. A model adds context and suggested fixes to the fixed checks. A missing keyword appears as a gap. Keyword repetition limits apply in Strict mode. Names, organizations, locations, schools and dates are excluded. The before and after scores are estimates based on the configured checks. [ATS implementation](../src/core/ats/index.ts)

## Model CLI calls

Auto chooses from the installed Claude Code, Codex, and OpenCode CLIs and uses a different CLI for review when available. One CLI can fill both roles. The adapters send prompts on stdin, validate the JSON response, and retry once on a validation error. OpenCode runs with an isolated configuration. The research call can use supported web tools and receives public job context only. [Model configuration](configuration.md#models-and-paths)

## Where data goes

Electron and the web app share the React UI and Node.js services. The Electron renderer calls the services through IPC. The web server listens on `127.0.0.1` and serves the UI with an authenticated local WebSocket and upload endpoint. Each launch makes a new session URL. Keep that URL private.

The workspace opens after you accept the current Privacy Policy and Terms. Its default location is `%USERPROFILE%\Resumingo` on Windows and `~/Resumingo` on macOS and Linux. On first launch after an update, the old default moves automatically if the new folder does not exist. Live AI calls send prompt context through the CLIs. Mock mode uses local fixtures, and voice uses local `whisper-cli`. [Privacy Policy](../PRIVACY.md)
