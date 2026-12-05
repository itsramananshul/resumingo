// Reference linter for a ResumeBody JSON. Port to TypeScript in the app.
// Nothing personal is hardcoded here: GPA, titles and dates come from identity.json (derived from the
// current base resume), and banned titles/phrases come from my_rules.json. In the app, "profileText"
// is the text of all approved facts in profile.json; here the seed profile markdown stands in for it.
//
// Usage: node reference/lint.mjs <body.json> <profile.md> <skills_inventory.md> <identity.json> <my_rules.json>
// Exit code 1 if any blocking violation is found. Prints a JSON array of violations.

import fs from "node:fs";

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function bullets(body) {
  const out = [];
  if (body.summary?.text) out.push({ where: "summary", text: body.summary.text, facts: body.summary.facts });
  body.education.bullets.forEach((b, i) => out.push({ where: `education.bullets[${i}]`, ...b }));
  body.experience.forEach((x, j) => x.bullets.forEach((b, i) => out.push({ where: `experience[${j}].bullets[${i}]`, ...b })));
  (body.projects || []).forEach((p, j) => p.bullets.forEach((b, i) => out.push({ where: `projects[${j}].bullets[${i}]`, ...b })));
  return out;
}

export function lint(body, profileText, inventoryText, identity, rules) {
  const v = [];
  const add = (severity, where, rule, detail) => v.push({ severity, where, rule, detail });
  const allText = JSON.stringify(body);

  // 1. Dashes
  if (/[–—]|--/.test(allText)) add("blocking", "body", "no_dashes", "Em dash, en dash or -- found.");

  // 2. Hyphenated compounds in prose (allow list from my_rules.json)
  const allow = new RegExp(`(${(rules.hyphen_allow || []).map(escRe).join("|") || "$^"})`, "g");
  for (const b of bullets(body)) {
    const m = b.text.replace(allow, "").match(/\b[A-Za-z]+-[A-Za-z]+\b/g);
    if (m) add("blocking", b.where, "no_hyphen_compounds", m.join(", "));
  }

  // 3. Every number must exist in an approved profile fact; every bullet cites facts
  const norm = (n) => n.replace(/[,.+]$/, "");
  const profileNums = new Set((profileText.match(/\d[\d,.]*\+?/g) || []).map(norm));
  for (const b of bullets(body)) {
    for (const n of (b.text.match(/\d[\d,.]*\+?/g) || []).map(norm)) {
      if (!profileNums.has(n)) add("blocking", b.where, "unknown_number", `Number ${n} is not in any approved profile fact`);
    }
    if (!b.facts?.length) add("blocking", b.where, "missing_fact_ids", "Bullet has no fact IDs.");
  }

  // 4. Identity facts must match the current base resume exactly
  const edu = identity.education || {};
  const gpa = body.education.degree_line.match(/GPA:?\s*([\d.]+)/i);
  if (gpa && edu.gpa && gpa[1] !== edu.gpa) add("blocking", "education", "gpa_mismatch", `GPA ${gpa[1]} does not match the profile (${edu.gpa})`);
  if (edu.graduation && body.education.date !== edu.graduation) add("blocking", "education", "graduation_mismatch", `${body.education.date} vs profile ${edu.graduation}`);
  for (const x of body.experience) {
    const role = (identity.roles || []).find((r) => r.org === x.org);
    if (role && x.title !== role.title) add("blocking", x.org, "title_mismatch", `${x.title} vs profile ${role.title}`);
    if (role && x.dates !== role.dates) add("blocking", x.org, "dates_mismatch", `${x.dates} vs profile ${role.dates}`);
  }

  // 5. Banned titles and phrases from my_rules.json
  for (const t of rules.banned_titles || []) {
    if (new RegExp(`\\b${escRe(t)}\\b`, "i").test(allText)) add("blocking", "body", "banned_title", t);
  }
  for (const b of bullets(body)) {
    for (const w of rules.banned_phrases || []) if (new RegExp(`\\b${escRe(w)}\\b`, "i").test(b.text)) add("major", b.where, "banned_phrase", w);
    if (/\b(I|my|me)\b/.test(b.text)) add("major", b.where, "first_person", b.text);
  }

  // 6. Never claim skills (skills inventory section 3)
  const never = ((inventoryText.split("## 3.")[1] || "").split("## 4.")[0]);
  const neverList = never.split(/[,\n]/).map((s) => s.replace(/\(.*?\)/g, "").trim()).filter((s) => s && !s.startsWith("These") && !s.startsWith("_") && s.length < 30);
  for (const s of neverList) {
    if (new RegExp(`(^|[^A-Za-z])${escRe(s)}([^A-Za-z]|$)`, "i").test(allText)) add("blocking", "body", "never_claim_skill", s);
  }

  // 7. Opening verb variety
  const verbs = {};
  for (const b of bullets(body)) { const w = b.text.split(/\s+/)[0]; verbs[w] = (verbs[w] || 0) + 1; }
  const maxV = rules.max_bullets_per_opening_verb ?? 2;
  for (const [w, n] of Object.entries(verbs)) if (n > maxV) add("minor", "body", "verb_repeat", `${w} starts ${n} bullets`);

  return v;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [bodyP, profileP, invP, idP, rulesP] = process.argv.slice(2);
  const res = lint(
    JSON.parse(fs.readFileSync(bodyP, "utf8")),
    fs.readFileSync(profileP, "utf8"),
    fs.readFileSync(invP, "utf8"),
    JSON.parse(fs.readFileSync(idP, "utf8")),
    JSON.parse(fs.readFileSync(rulesP, "utf8")),
  );
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.some((r) => r.severity === "blocking") ? 1 : 0);
}
