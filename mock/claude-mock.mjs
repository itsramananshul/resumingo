#!/usr/bin/env node
// mock/claude-mock.mjs - fake `claude -p` CLI. Reads a prompt on stdin and
// prints one JSON object shaped like the real Claude Code structured output.
// Accepts and ignores all other flags. Supports --version and --help.

import {
  readStdin,
  sleep,
  detectPromptType,
  detectRound,
  selectFixture,
  responseFixture,
  scenarioFromEnv,
  shouldFail,
  mockSessionId,
} from "./lib.mjs";

const HELP = `Usage: claude [options] [prompt]

Mock of Claude Code CLI for Resumingo. Reads the prompt on stdin and prints
one JSON result object. All flags are accepted and ignored except --version and
--help.

Options:
  -p, --print                    Print the response (mock: always prints).
      --output-format <format>   Output format (mock: always json).
      --json-schema <schema>     Schema to validate against (mock: ignored).
      --model <model>            Model to use (mock: ignored).
      --tools <list>             Tools to enable (mock: ignored).
      --strict-mcp-config        Strict MCP config (mock: ignored).
      --disable-slash-commands   Disable slash commands (mock: ignored).
      --setting-sources <src>    Setting sources (mock: ignored).
      --system-prompt <text>     System prompt (mock: ignored).
      --no-session-persistence   No session persistence (mock: ignored).
      --version                  Print version and exit.
      --help                     Show this help and exit.
`;

const args = process.argv.slice(2);
const env = process.env;

if (args.includes("--version")) {
  console.log("2.1.322 (Claude Code) mock");
  process.exit(0);
}

if (args.includes("--help") || args.includes("-h")) {
  console.log(HELP);
  process.exit(0);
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
    "mock/claude-mock.mjs: could not route prompt to a fixture (unknown prompt template).\n",
  );
  process.exit(1);
}

const delay = Number(env.RT_MOCK_DELAY_MS ?? 300);
if (delay > 0) await sleep(delay);

const fixture = responseFixture(fixtureName, promptType, round, scenario, promptText);
const resultStr = JSON.stringify(fixture);
const response = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: resultStr,
  structured_output: fixture,
  session_id: mockSessionId(),
  duration_ms: delay,
  total_cost_usd: 0,
};

process.stdout.write(JSON.stringify(response) + "\n");
