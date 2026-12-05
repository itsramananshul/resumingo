// mock/lib.mjs - shared logic for the fake claude and codex CLIs.
//
// Mock mode lets the whole app run end to end without spending tokens. The app
// points its ModelAdapter at these scripts instead of the real CLIs, and each
// invocation reads a prompt on stdin and prints one fixture JSON object to
// stdout (claude also wraps it; codex writes the raw JSON plus stderr progress).
//
// Routing is deterministic and stateless:
//   - detect the prompt template by its distinctive first sentence,
//   - for the debate (review / revise) also read the "Round: N" line,
//   - read RT_MOCK_SCENARIO (normal | deadlock | pagefit),
//   - for the ATS evaluator, read the scoring stage added by the pipeline.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES_DIR = path.join(__dirname, "fixtures");

// Read the whole prompt from stdin.
export function readStdin() {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// The prompt type, keyed by the distinctive first sentence of each
// package/prompts/0N_*.md template.
export function detectPromptType(text) {
  if (text.includes("You are a recruiting analyst")) return "extract_job";
  if (text.includes("You are the ATS evaluator")) return "ats_evaluate";
  if (text.includes("You are tailoring the candidate's one page resume")) return "draft";
  if (text.includes("You are the second reviewer")) return "review";
  if (text.includes("You wrote the draft below")) return "revise";
  if (text.includes("The agreed resume body compiled")) return "page_fit";
  if (text.includes("You are importing a resume")) return "import";
  if (text.includes("The candidate wrote (or pasted) a long")) return "brain_dump";
  if (text.includes("You are the assistant inside")) return "assistant";
  return "unknown";
}

// The "Round: N" line present in the review and revise prompts.
export function detectRound(text) {
  const m = text.match(/Round:\s*(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

// Pull the text between the <<<MSG ... MSG>>> markers (the assistant user message).
export function userMessageSection(text) {
  const m = text.match(/<<<MSG\s*\n([\s\S]*?)\nMSG>>>/);
  return m ? m[1] : text;
}

export function loadFixture(name) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8"));
}

const PROMPT_IDS = {
  extract_job: "01",
  ats_evaluate: "02",
  draft: "03",
  review: "04",
  revise: "05",
  page_fit: "06",
  import: "07",
  brain_dump: "08",
  assistant: "09",
};

export function scenarioFromEnv(env) {
  return env.RT_MOCK_SCENARIO || "normal";
}

// RT_MOCK_FAIL=<prompt id> makes that call exit 1 (error path tests). Accepts
// both the two digit number ("03") and the type name ("draft").
export function shouldFail(promptType, env) {
  const fail = env.RT_MOCK_FAIL;
  if (!fail) return false;
  if (PROMPT_IDS[promptType] === fail) return true;
  if (promptType === fail) return true;
  return false;
}

// Pick the fixture file name for a given prompt.
export function selectFixture(promptType, round, scenario, promptText) {
  switch (promptType) {
    case "extract_job":
      return "job_tql.json";
    case "ats_evaluate":
      return [...promptText.matchAll(/^Resume scoring stage: (baseline_ats|final_ats)\r?$/gm)].at(-1)?.[1] === "final_ats"
        ? "ats_report_final.json"
        : "ats_report_baseline.json";
    case "draft":
      return scenario === "pagefit" ? "draft_pagefit_long.json" : "draft_round1.json";
    case "review": {
      if (scenario === "deadlock") return "review_round_deadlock.json";
      if (scenario === "pagefit") return "review_pagefit_approve.json";
      return round >= 2 ? "review_round2_approve.json" : "review_round1.json";
    }
    case "revise":
      return scenario === "deadlock" ? "revision_deadlock.json" : "revision_round1.json";
    case "page_fit":
      return "page_fit_round1.json";
    case "import":
      return "import_resume.json";
    case "brain_dump":
      return "brain_dump.json";
    case "assistant": {
      const msg = userMessageSection(promptText);
      if (/\bGPA\b/i.test(msg)) return "assistant_gpa.json";
      if (/testing jobs/i.test(msg)) return "assistant_ats_rule.json";
      return "assistant_generic.json";
    }
    default:
      return null;
  }
}

export function mockSessionId() {
  return "mock-" + crypto.randomUUID();
}
