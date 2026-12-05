#!/usr/bin/env node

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

const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("opencode v2.2.7 mock");
  process.exit(0);
}
if (args.includes("--help") || args.includes("-h") || !args.length) {
  console.log(args[0] === "run" ? `Usage: opencode run [flags] [message...]
  --standalone             Run with a private server.
  --agent <name>           Agent to use.
  --format <choice>        Output format (default, json).
  --archived               Archive the new session.
  --model, -m <model>      Model in provider/model#variant format.
  --help, -h               Show help.
` : "Usage: opencode <subcommand> [flags]\n  run    Run OpenCode with a message\n  --version\n  --help");
  process.exit(0);
}

const prompt = await readStdin();
const type = detectPromptType(prompt);
const sessionID = mockSessionId();
const emit = (event) => console.log(JSON.stringify({ timestamp: Date.now(), sessionID, ...event }));
const fixtureName = selectFixture(type, detectRound(prompt), scenarioFromEnv(process.env), prompt);
if (shouldFail(type, process.env) || !fixtureName) {
  emit({ type: "error", error: { type: "unknown", message: "OpenCode mock could not complete prompt: " + type } });
  process.exit(1);
}

const delay = Number(process.env.RT_MOCK_DELAY_MS ?? 300);
if (delay > 0) await sleep(delay);
const text = "```json\n" + JSON.stringify(responseFixture(fixtureName, type, detectRound(prompt), scenarioFromEnv(process.env), prompt)) + "\n```";
emit({ type: "step_start" });
emit({ type: "text", part: { type: "text", text } });
emit({ type: "step_finish" });
