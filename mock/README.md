# Mock mode

Mock mode lets the whole Resumingo app run end to end without spending
tokens. It replaces the real `claude` and `codex` CLIs with small, dependency
free Node scripts that read a prompt on stdin and print a fixture JSON object on
stdout. Every fixture is a valid model output that passes its schema and, where
it matters, the resume linter.

## Files

| File | What it is |
|---|---|
| `lib.mjs` | Shared routing and fixture loading logic. |
| `claude-mock.mjs` | Fake `claude -p --output-format json --json-schema <s>`. |
| `codex-mock.mjs` | Fake `codex exec [flags] -`. |
| `claude.cmd` / `codex.cmd` | Windows shims for manual testing (`@node "%~dp0claude-mock.mjs" %*`). |
| `fixtures/*.json` | The canned model outputs. |
| `fixtures/tql_job_description.txt` | The TQL posting text (test fixture). |
| `fixtures/brain_dump_note.md` | Sample note text for the brain dump extractor. |
| `validate-fixtures.mjs` | Validates every fixture against its schema and scans for em/en dashes. |

## How routing works

Each invocation is a fresh process and is stateless. The prompt is routed in
three steps:

1. **Prompt type** is detected from the distinctive first sentence of each
   `package/prompts/0N_*.md` template (see `detectPromptType` in `lib.mjs`).
2. For the debate prompts (review, revise) the **round** is read from the
   `Round: N` line.
3. The **scenario** comes from `RT_MOCK_SCENARIO`.

### Routing table (normal scenario)

| Prompt | First sentence marker | Fixture |
|---|---|---|
| 01 extract job | "You are a recruiting analyst" | `job_tql.json` |
| 02 ATS evaluate | "You are the ATS evaluator" | `ats_report_baseline.json` or `ats_report_final.json` |
| 03 draft | "You are tailoring the candidate's one page resume" | `draft_round1.json` |
| 04 review round 1 | "You are the second reviewer" + `Round: 1` | `review_round1.json` |
| 04 review round 2+ | same + `Round: 2` | `review_round2_approve.json` |
| 05 revise | "You wrote the draft below" | `revision_round1.json` |
| 06 page fit | "The agreed resume body compiled" | `page_fit_round1.json` |
| 07 import resume | "You are importing a resume" | `import_resume.json` |
| 08 brain dump | "The candidate wrote (or pasted) a long" | `brain_dump.json` |
| 09 assistant | "You are the assistant inside" + keyword | see below |

### ATS baseline vs final

The ATS evaluator (prompt 02) is called twice in a run: once for the baseline
resume and once for the final tailored resume. Both use the same prompt
template, so the mock tells them apart by the resume text inside the prompt:

- If the `<<<RESUME ... RESUME>>>` section contains `REST APIs`, it returns
  `ats_report_final.json` (the tailored resume surfaces REST APIs).
- Otherwise it returns `ats_report_baseline.json` (the baseline resume never
  says REST APIs).

This is the one content based rule; everything else routes on the prompt type
and round.

### Assistant (prompt 09)

Chosen by keywords in the `<<<MSG ... MSG>>>` section of the prompt:

- `GPA` -> `assistant_gpa.json`
- `testing jobs` -> `assistant_ats_rule.json`
- anything else -> `assistant_generic.json`

## Env vars

| Var | Values | Default | Effect |
|---|---|---|---|
| `RT_MOCK_SCENARIO` | `normal`, `deadlock`, `pagefit` | `normal` | Which set of fixtures a run follows. |
| `RT_MOCK_DELAY_MS` | milliseconds | `300` | Simulated work time before stdout. Uses `setTimeout` only, so the process stays killable (no detached children). |
| `RT_MOCK_FAIL` | a prompt id, e.g. `03` or `draft` | unset | Makes that prompt exit with code 1 and an error on stderr, for error path tests. |

## Scenarios

- **normal** (default): draft -> review round 1 (changes_requested) -> revise
  (approve) -> review round 2 (approve). The full debate converges.
- **deadlock**: every review returns `review_round_deadlock.json`
  (changes_requested with one major issue that stays open) and every revise
  returns `revision_deadlock.json` (rejects it, verdict changes_requested), so
  the loop runs to `max_rounds` and the deadlock UI takes over.
- **pagefit**: the draft returns `draft_pagefit_long.json` (a valid, lint clean
  body that is clearly longer than one page), every review returns
  `review_pagefit_approve.json` (approve), and the page fit prompt returns
  `page_fit_round1.json` (trims it back with every change listed).

## CLI surface

**claude-mock.mjs** accepts and ignores every flag, reads the whole prompt on
stdin, then prints one JSON object shaped like the real Claude Code structured
output:

```json
{
  "type": "result",
  "subtype": "success",
  "is_error": false,
  "result": "<the fixture JSON as a string>",
  "structured_output": { "...": "the fixture object" },
  "session_id": "mock-<uuid>",
  "duration_ms": 300,
  "total_cost_usd": 0
}
```

`--version` prints `2.1.322 (Claude Code) mock`; `--help` lists the flags the
real CLI uses (`--print`, `--output-format`, `--json-schema`, `--model`,
`--tools`, `--strict-mcp-config`, `--disable-slash-commands`,
`--setting-sources`, `--system-prompt`, `--no-session-persistence`).

**codex-mock.mjs** runs as `codex exec [flags] -`. It reads the prompt on stdin,
streams a few progress lines to stderr (split across the simulated delay), then
writes the final JSON both to the file given by `-o` / `--output-last-message`
and to stdout. It accepts and ignores `--output-schema`, `-s` / `--sandbox`,
`--skip-git-repo-check`, `--ephemeral`, `--ignore-user-config`, `-m` / `--model`,
`-c` / `--config`. `--version` prints `codex-cli 0.172.0 mock`; `exec --help`
lists those flags.

## Import fixture traps

`import_resume.json` imports a modified base resume whose GPA is `3.84` (not
`3.71`), whose Cedar Ridge Labs end date is `February 2026 to November 2026` (not
`October 2026`), and whose Beacon Queue bullet says `**29%**` instead of `24%`. Its
proposals contain exactly three legitimate changes:

1. `update_identity` for `identity.education.gpa` (`3.71` -> `3.84`).
2. `update_identity` for `identity.roles[0].dates` (`... October 2026` ->
   `... November 2026`).
3. `update_fact` for `fact:O12` (`24%` -> `29%`).

It also deliberately contains **two trap proposals the app's import filter must
drop** (a top level comment field would not validate against the schema, so
they are documented here instead of in the JSON):

- **`p_s5_archive`** (`action: archive_fact`, `target: fact:S5`, reason
  `"not on this resume"`): archiving a fact merely because it is missing from
  this resume. The importer must never archive on absence; it only archives on a
  contradiction. Drop it.
- **`p_gpa_dup`** (`action: update_identity`, `target: identity.education.gpa`,
  `3.71` -> `3.84`): a duplicate of the deterministic GPA proposal. The importer
  must dedupe proposals that match the deterministic identity proposals. Drop it.

`warnings` also carries the header icon glyph note, which the parse check should
surface as a warning and the ATS safe export should remove.

## Validation

Run `node mock/validate-fixtures.mjs`. It validates every `fixtures/*.json`
against its schema (Ajv when installed, otherwise a built in validator that
covers `type` / `type` arrays with null / `properties` / `required` / `items` /
`enum` / `additionalProperties: false`), and scans every fixture file for
U+2013 and U+2014. Exit code 0 means pass.

## Notes for the agent wiring the adapters

- Spawn `claude-mock.mjs` exactly like the real `claude` (prompt on stdin, the
  usual flags); parse the `structured_output` field.
- Spawn `codex-mock.mjs` as `codex exec ... -o <file> -` and read the final JSON
  from `<file>` (and stream stderr into the progress log). It also prints the
  JSON to stdout.
- Both scripts read the whole prompt from stdin before responding; do not pass
  the prompt as a command line argument.
- The mock never touches the filesystem (except the codex `-o` target) and never
  spawns children, so `tree-kill` cancellation works exactly as with the real
  CLIs.
- All resume text in the fixtures follows `style_rules.md` and `my_rules.json`:
  no em/en dashes, no hyphenated compounds except the allow list, numbers bold
  with `**double asterisks**`, no banned words, and identity values (GPA 3.71,
  graduation June 2029, titles and dates) copied exactly from the baseline.
