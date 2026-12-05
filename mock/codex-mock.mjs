#!/usr/bin/env node
// mock/codex-mock.mjs - fake `codex exec` CLI. Reads a prompt on stdin, writes
// a few progress lines to stderr with small delays, then writes the final JSON
// to the file given by -o/--output-last-message and to stdout. Supports
// --version and `exec --help`.

import fs from "node:fs";
import {
  readStdin,
  sleep,
  detectPromptType,
  detectRound,
  selectFixture,
  responseFixture,
  scenarioFromEnv,
  shouldFail,
} from "./lib.mjs";

const EXEC_HELP = `Usage: codex exec [options] [prompt]

Mock of the Codex CLI for Resumingo. Reads the prompt on stdin, streams
progress to stderr, and writes the final JSON to stdout and to the file given
by -o. All flags are accepted and ignored except -o/--output-last-message.

Options:
      --output-schema <file>     Schema to validate against (mock: ignored).
  -o, --output-last-message <f>  Write the final message JSON to this file.
  -s, --sandbox <mode>           Sandbox mode (mock: ignored).
      --skip-git-repo-check      Skip the git repo check (mock: ignored).
      --ephemeral                Ephemeral session (mock: ignored).
      --ignore-user-config       Ignore user config (mock: ignored).
  -m, --model <model>            Model to use (mock: ignored).
  -c, --config <json>            Config overrides (mock: ignored).
  -h, --help                     Show this help and exit.
`;

const args = process.argv.slice(2);
const env = process.env;

if (args.includes("--version")) {
  console.log("codex-cli 0.172.0 mock");
  process.exit(0);
}

// `codex --help`, bare `codex`, or any non-exec subcommand: show help.
const isExec = args[0] === "exec";
if (!isExec) {
  if (args.includes("--help") || args.includes("-h") || args.length === 0) {
    console.log(EXEC_HELP);
    process.exit(0);
  }
  console.log(EXEC_HELP);
  process.exit(0);
}

const execArgs = args.slice(1);
if (execArgs.includes("--help") || execArgs.includes("-h")) {
  console.log(EXEC_HELP);
  process.exit(0);
}

// Find -o <file> / --output-last-message <file> (and the = forms).
let outFile = null;
for (let i = 0; i < execArgs.length; i++) {
  const a = execArgs[i];
  if (a === "-o" || a === "--output-last-message") {
    outFile = execArgs[i + 1];
    i++;
  } else if (a.startsWith("--output-last-message=")) {
    outFile = a.slice("--output-last-message=".length);
  } else if (a.startsWith("-o") && a.length > 2) {
    outFile = a.slice(2);
  }
}

const promptText = await readStdin();
const promptType = detectPromptType(promptText);

if (shouldFail(promptType, env)) {
  process.stderr.write(
    `Mock failure (RT_MOCK_FAIL=${env.RT_MOCK_FAIL}) for prompt "${promptType}": simulated CLI error.\n`,
  );
  process.exit(1);
}

const round = detectRound(promptText);
const scenario = scenarioFromEnv(env);
const fixtureName = selectFixture(promptType, round, scenario, promptText);

if (!fixtureName) {
  process.stderr.write(
    "mock/codex-mock.mjs: could not route prompt to a fixture (unknown prompt template).\n",
  );
  process.exit(1);
}

const delay = Number(env.RT_MOCK_DELAY_MS ?? 300);

// A few progress lines, like a real run, split across the simulated delay.
const steps = [
  "Thinking...",
  "Reading the prompt and the approved profile.",
  "Checking honesty, identity and style rules.",
  "Done.",
];
const stepDelay = delay > 0 ? Math.max(1, Math.floor(delay / steps.length)) : 0;
for (const s of steps) {
  process.stderr.write(s + "\n");
  if (stepDelay > 0) await sleep(stepDelay);
}

const fixture = responseFixture(fixtureName, promptType, round, scenario, promptText);
const json = JSON.stringify(fixture, null, 2);

if (outFile) {
  fs.writeFileSync(outFile, json + "\n", "utf8");
}
process.stdout.write(json + "\n");
