# Resumingo Privacy Policy

Version 2026-12-04.3

Effective 2026-12-04

## What stays on your computer

Resumingo runs on your computer. It has no Resumingo account or remote server and does not collect analytics or telemetry.

Your profile, resumes, notes, chat history, runs, and approval history are stored in your local workspace. The default is `%USERPROFILE%\Resumingo` on Windows and `~/Resumingo` on macOS and Linux. Resumingo uses local Git to track workspace changes such as approved edits.

On first launch after an update, Resumingo moves the old default workspace if the new folder does not exist. The app stores your acceptance of the current Privacy Policy and Terms locally and asks you to accept again when the documents change.

## When data goes to AI providers

In live mode, when you use an AI feature, Resumingo sends prompts through the Claude Code CLI to Anthropic or through the Codex CLI to OpenAI. If Resumingo uses OpenCode, the prompt goes to the model provider configured in that CLI. You install the CLIs and set up their access yourself.

Prompts can contain approved facts from your profile, your rules, job descriptions, resume text, notes, and chat messages. The terms and privacy policy of the provider that receives the prompt apply. Mock mode sends no prompts or workspace data to AI providers.

- [Anthropic terms](https://www.anthropic.com/legal/consumer-terms) and [privacy policy](https://www.anthropic.com/legal/privacy)
- [OpenAI terms](https://openai.com/policies/terms-of-use/) and [privacy policy](https://openai.com/policies/privacy-policy/)

Online research is enabled by default for strategy. A supported CLI can send public company and job details to web search and fetch services. You can turn it off in Settings.

## Voice and downloads

Whisper.cpp transcribes your voice on your computer. Audio stays on your computer and is deleted after transcription unless you turn on **Keep audio**. If you send the resulting text to an AI feature in live mode, it can be included in the prompt.

The only download Resumingo makes itself is the speech model you choose to install, which it fetches from Hugging Face.

## Local web version

The web version runs a server on your computer. It listens only on `127.0.0.1` and uses a new session token each time you launch it.

## Delete your local data

Close Resumingo and delete the workspace folder you used, including its local Git history. Also delete the app data folder for the version you used. It contains settings for the installation, your acceptance record, and any downloaded speech models or saved audio.

- Windows desktop: `%APPDATA%\Resume Tailor`
- macOS desktop: `~/Library/Application Support/Resume Tailor`
- Linux desktop: `~/.config/Resume Tailor`, or `$XDG_CONFIG_HOME/Resume Tailor` if set
- Local web version: `~/.resumingo` on macOS and Linux, or `%USERPROFILE%\.resumingo` on Windows

Delete any exports or backups you saved elsewhere separately. For data sent to an AI provider, use that provider's privacy controls.

## Contact

For privacy questions, open an issue in the [Resumingo GitHub repository](https://github.com/itsramananshul/resumingo/issues). Issues may be public, so leave out personal resume data.
