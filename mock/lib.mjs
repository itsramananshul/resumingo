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
//   - read RT_MOCK_SCENARIO (normal | deadlock | long_debate | pagefit | layout_stall),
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
  if (text.startsWith("Here is the current resume")) return "strategy";
  if (text.startsWith("Research this company, role")) return "research";
  if (text.includes("You are a recruiting analyst")) return "extract_job";
  if (text.includes("You are the ATS evaluator")) return "ats_evaluate";
  if (text.startsWith("Here is my current resume")) return "draft";
  if (text.startsWith("Read the latest version of my resume")) return "review";
  if (text.startsWith("Take another pass at my latest resume")) return "revise";
  if (text.startsWith("Fit my resume on one page")) return "page_fit";
  if (text.startsWith("Review and rewrite this proposed one-page fit")) return "page_fit_verifier";
  if (text.startsWith("Describe the formatting of this resume")) return "template_from_pdf";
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
  page_fit_verifier: "10",
  strategy: "11",
  research: "12",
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
    case "strategy": return "strategy.json";
    case "template_from_pdf": return "template_from_pdf.json";
    case "research": return "research.json";
    case "extract_job":
      return "job_tql.json";
    case "ats_evaluate":
      return [...promptText.matchAll(/^Resume scoring stage: (baseline_ats|final_ats)\r?$/gm)].at(-1)?.[1] === "final_ats"
        ? "ats_report_final.json"
        : "ats_report_baseline.json";
    case "draft":
      return ["pagefit", "layout_stall"].includes(scenario) ? "draft_pagefit_long.json" : "draft_round1.json";
    case "review":
    case "revise":
      return "revision_round1.json";
    case "page_fit":
    case "page_fit_verifier":
      return "page_fit_round1.json";
    case "import":
      return "import_resume.json";
    case "brain_dump":
      return "brain_dump.json";
    case "assistant": {
      const msg = userMessageSection(promptText);
      if (msg === "Start a run for the smoke test.") return "assistant_run.json";
      if (/\bGPA\b/i.test(msg)) return "assistant_gpa.json";
      if (/testing jobs/i.test(msg)) return "assistant_ats_rule.json";
      return "assistant_generic.json";
    }
    default:
      return null;
  }
}

function currentBody(promptText) {
  const section = /^(?:Current resume|Proposed resume)\r?\n([\s\S]*?)\r?\n\r?\nMy material\r?$/m.exec(promptText);
  if (!section) return null;
  try { return JSON.parse(section[1]); } catch { return null; }
}

function keepRunAnswers(body, promptText) {
  const current = currentBody(promptText);
  if (!current) return body;
  body.education.date = current.education.date;
  const gpa = /^gpa: (.+)\r?$/m.exec(promptText)?.[1];
  if (gpa === "(keep blank)") body.education.degree_line = body.education.degree_line.replace(/\s*\|\s*GPA:.*$/i, "");
  else if (gpa) body.education.degree_line = body.education.degree_line.replace(/(\bGPA:\s*)[\d.]+/i, (_, prefix) => prefix + gpa);
  const included = /^The user requested these capabilities for this run: (.+?)\. Work these terms/m.exec(promptText)?.[1];
  if (included && body.skills.length) {
    const section = body.skills.at(-1);
    const current = section.items.split(",").map((term) => term.trim());
    section.items = [...new Set([...current, ...included.split(", ")])].join(", ");
  }
  return body;
}

export function responseFixture(name, type, round, scenario, promptText) {
  const fixture = loadFixture(name);
  if (type === "extract_job") {
    const minimum = /^Minimum cumulative GPA of (\d+(?:\.\d+)?)\.[ \t]*\r?$/m.exec(promptText)?.[1];
    if (minimum) fixture.education_requirements += " Minimum cumulative GPA of " + minimum + ".";
  }
  if (type === "strategy" && scenario === "strategy_conflict") {
    return { ...fixture, conflicts: [{ question: "Which project total is current?", options: ["40 tickets", "45 tickets"] }] };
  }
  if (scenario === "gutted_rewrite") {
    if (type === "draft") {
      return { body: { ...fixture, experience: [] }, verdict: "approve", note: "I removed the experience section." };
    }
    const retry = promptText.includes("The previous response failed validation.");
    const missingEducation = (type === "review" && round === 2 && !retry) || (type === "page_fit_verifier" && round === 1);
    const missingBullets = (type === "revise" && round === 3 && !retry) || (type === "page_fit" && round === 1);
    if (missingEducation || missingBullets) {
      const body = currentBody(promptText);
      if (missingEducation) body.education = { school: "", location: "", degree_line: "", date: "", bullets: [] };
      else if (retry) body.experience[0].bullets.pop();
      else for (const entry of [body.education, ...body.experience, ...body.projects]) entry.bullets = [{ text: "", facts: [] }];
      const result = { body, verdict: "approve", note: "I edited the resume." };
      return type === "page_fit" || type === "page_fit_verifier" ? { ...result, changes: [], knob_changes: [] } : result;
    }
  }
  if (type === "draft") {
    return { body: keepRunAnswers(fixture, promptText), verdict: scenario === "deadlock" || scenario === "long_debate" ? "changes" : "approve",
      note: "I rewrote the resume to lead with the strongest evidence for this role." };
  }
  if (type === "review" || type === "revise") {
    const body = currentBody(promptText);
    if (!body) return { body: keepRunAnswers(fixture.body, promptText), verdict: "changes", note: "I tightened the bullets for this role." };
    if (scenario === "deadlock" && round < 5) {
      return { body, verdict: "changes", note: "I would still like to sharpen the opening bullets." };
    }
    if (scenario === "long_debate" && round < 8) {
      body.projects[0].bullets[0].text = round % 2 === 0
        ? "Designed application flows around small, independent services so the interface stayed responsive and the team could diagnose failures quickly."
        : "Translated uncertain project requirements into a working interface, documented tradeoffs, and made each step easy to test and maintain.";
      if (round === 4) body.projects[0].bullets[0].text = body.projects[0].bullets[0].text.replace("application flows", "interface flows");
      body.experience[0].bullets[0].text = body.projects[0].bullets[0].text;
      // One model approves a changed draft, followed by another changed draft, before the last two approve.
      return { body, verdict: [4, 7].includes(round) ? "approve" : "changes", note: "I rewrote the project and experience lead." };
    }
    if (round === 2 && scenario !== "pagefit" && scenario !== "layout_stall" && scenario !== "deadlock") {
      return { body: keepRunAnswers(fixture.body, promptText), verdict: "approve", note: "I tightened the bullets for this role and would send the revised version." };
    }
    return { body: keepRunAnswers(body, promptText), verdict: "approve", note: "I would send this version." };
  }
  if (type === "page_fit" || type === "page_fit_verifier") {
    const body = currentBody(promptText);
    const shouldCut = type === "page_fit" && (scenario === "pagefit" && round === 1 || scenario === "layout_stall" && round === 13);
    if (!body || shouldCut) return { ...fixture, body: keepRunAnswers(fixture.body, promptText), verdict: "approve", note: "I removed the least relevant details to fit the page." };
    if (scenario === "layout_stall" && round < 13) {
      return { body, changes: [], knob_changes: [], verdict: "changes", note: "I could not find a small edit that frees enough space." };
    }
    return { body, changes: [], knob_changes: [], verdict: "approve", note: "I would keep this fit." };
  }
  return fixture;
}

export function mockSessionId() {
  return "mock-" + crypto.randomUUID();
}
