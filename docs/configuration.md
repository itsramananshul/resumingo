# Configure Resumingo

Open **Settings** for the controls below. The app reads `settings.json` from your workspace and fills missing keys from the [default settings](../package/config/settings.example.json). The workspace defaults to `%USERPROFILE%\Resumingo` on Windows and `~/Resumingo` on macOS and Linux. To start with another folder, set `RESUME_TAILOR_WORKSPACE` to an absolute path or pass `--workspace` to the web launcher.

On the first launch after an update, Resumingo moves the old default workspace automatically if the new folder does not exist. If both folders exist, Resumingo uses your saved workspace path or the new default if you have not set one.

## Models and paths

| Setting | Key | Behavior |
| --- | --- | --- |
| Executables | `paths.claude`, `paths.codex`, `paths.opencode`, `paths.latexmk`, `paths.pdflatex` | Use a command on PATH or enter its full path in **CLI paths**. On Windows, the Codex path must resolve to the native executable. |
| Model names | `models.claude_model`, `models.codex_model`, `models.opencode_model` | Leave blank to use the CLI's default. A model name applies to every role assigned to that CLI. OpenCode uses `provider/model` with an optional `#variant`. |
| Reasoning | `models.codex_reasoning_effort` | Defaults to `medium`. Choose an effort the selected Codex model supports. |
| Model roles | `roles.drafter`, `roles.reviewer`, `roles.ats_evaluator`, `roles.job_extractor`, `roles.page_fitter`, `roles.page_fit_verifier`, `roles.importer`, `roles.note_extractor`, `roles.assistant` | Each role selects `auto`, `claude`, `codex`, or `opencode`. New workspaces default to Auto. |
| Mock mode | `mock_mode` | Use local fixtures for all three CLIs. To enable it at launch, use the web launcher's `--mock` option or set `RESUME_TAILOR_MOCK=1`. |

Choose a preset under **Model roles** to set all roles together, or change each role individually. Auto prefers Claude Code, then Codex, then OpenCode. It uses a different CLI for review and page-fit verification when one is available. If a selected CLI is missing, Resumingo uses another available CLI and reports the switch in the run log. Doctor checks which CLIs can launch and shows their versions and flags.

Online research during strategy is enabled by default in `models.research_online`. A supported CLI receives only public job context for the research call. Turn it off under **Model roles**.

## Voice

| Setting | Key | Behavior |
| --- | --- | --- |
| Enable or locate Whisper | `voice.enabled`, `voice.whisper_cli` | Voice is enabled by default. Set the executable path here if the system CLI is outside PATH. |
| Speech model | `voice.model`, `voice.fast_model` | Defaults to `small.en` for final text and `base.en` for fast transcription, with an installed model as a fallback. Download models in **Doctor**. |
| Microphone | `voice.microphone` | Defaults to the system microphone. Use **Refresh microphone list** to see available inputs. |
| Recording | `voice.max_recording_minutes`, `voice.auto_send`, `voice.keep_audio`, `voice.live_partial_transcript` | The limit defaults to 15 minutes. Live partials are enabled. Auto-send and saving audio are off by default. |
| Vocabulary | `voice.vocabulary_from_profile` | Use a short local vocabulary prompt drawn from your profile. Enabled by default. |

## Runs and layout

- **Fact checking** sets `resume.strictness`. **Your own stuff counts** (`own_facts`) is the default and uses your resumes, profile, notes, and chat. Choose `loose` to allow reasonable inferences and rounding, `none` to skip fact checks, or `strict` to require approved facts and fact IDs. My Rules still apply in every mode.
- **ATS match target** sets `resume.ats_target` and defaults to 85%. The run shows the best achievable match and asks which missing terms to include when your evidence falls short of the target.
- Debate has no round limit. **Advanced > Pause if 3 rounds in a row change almost nothing** sets `debate.pause_on_stall`, which defaults to true.
- After analysis, answer any GPA and graduation questions before tailoring. Graduation defaults to the latest month allowed by the posting. GPA requires a choice. Answers apply only to that run.
- **Layout knob limits** sets `layout_knobs.line_spacing`, `bullet_gap_pt`, `entry_gap_pt`, `section_spacing_pt`, and `margins_in`. The first four have `min`, `default`, and `max` values. Margins use inches and have per-side defaults plus `min_any` and an optional `max_any`.
- `exports.make_ats_safe_variant` defaults to `true` and controls whether a second PDF is built with the header icons removed.

## Templates

The workspace saves your choice and overrides in `settings.json` under `template`. The available keys are `choice`, `footer_enabled`, `footer_text`, `qr_enabled`, `qr_code_link`, `contact_icons`, `contact_lines`, `underline_links`, `section_order`, and `section_titles`. Use **Settings > Template and workspace > Template** to change these options and compile a preview before saving.

Choose **Keep my resume’s format**, **Classic**, **Modern**, or **Compact**. You can set the QR link from chat.

The app keeps the source in `template/source.tex` and writes the configured template to `template/resume_template.tex` when you save. History records both files and the settings in one commit. The saved options also apply when you extract your template again.

## ATS and writing rules

**ATS Rules** edits the Markdown instructions in `rules/ats_rules.md`. **Fixed ATS checks** edits weights, thresholds, and report visibility in `rules/ats_checks.json`. The bundled defaults are in [package/config](../package/config).

**My Rules Markdown**, **My Rules JSON**, and **Style rules** edit files under `rules/` (`my_rules.md`, `my_rules.json`, and `style_rules.md`). Use Markdown for drafting preferences. Use JSON for checks such as `banned_titles`, `protected_terms`, and `max_bullets_per_opening_verb`. Workspace rule files are separate from `settings.json`.
