// mock/validate-fixtures.mjs - validate every mock fixture against its schema.
//
// Usage: node mock/validate-fixtures.mjs
// Exit 0 if every fixture is valid and no em/en dashes are found, 1 otherwise.
//
// Validation: try Ajv first (draft 2020-12). If Ajv is not installed, fall back
// to a small built in validator that covers exactly what these schemas use:
// type (string | object | array | integer | number | boolean | null), type
// arrays with null, properties, required, items, enum, additionalProperties.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, "fixtures");
const SCHEMAS_DIR = path.join(__dirname, "..", "package", "schemas");

// fixture file -> schema file
const SCHEMA_MAP = {
  "job_tql.json": "job_description.schema.json",
  "ats_report_baseline.json": "ats_report.schema.json",
  "ats_report_final.json": "ats_report.schema.json",
  "draft_round1.json": "resume_body.schema.json",
  "review_round1.json": "review.schema.json",
  "revision_round1.json": "revision.schema.json",
  "review_round2_approve.json": "review.schema.json",
  "review_round_deadlock.json": "review.schema.json",
  "revision_deadlock.json": "revision.schema.json",
  "draft_pagefit_long.json": "resume_body.schema.json",
  "page_fit_round1.json": "page_fit.schema.json",
  "review_pagefit_approve.json": "review.schema.json",
  "import_resume.json": "resume_import.schema.json",
  "brain_dump.json": "fact_proposals.schema.json",
  "assistant_gpa.json": "assistant_turn.schema.json",
  "assistant_ats_rule.json": "assistant_turn.schema.json",
  "assistant_generic.json": "assistant_turn.schema.json",
  "assistant_run.json": "assistant_turn.schema.json",
  "research.json": "job_research.schema.json",
  "strategy.json": "tailoring_strategy.schema.json",
  "template_from_pdf.json": "template_parameters.schema.json",
};

// ---- built in validator ------------------------------------------------------

function builtinValidate(data, schema, loc = "$") {
  const errors = [];
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const actual =
    data === null ? "null" : Array.isArray(data) ? "array" : typeof data;

  const typeOk = types.some((t) => {
    if (t === "number") return actual === "number";
    if (t === "integer") return actual === "number" && Number.isInteger(data);
    return actual === t;
  });
  if (!typeOk) {
    errors.push(
      `${loc}: expected type ${JSON.stringify(schema.type)}, got ${actual}`,
    );
    return errors;
  }
  if (data === null) return errors;

  if (actual === "object") {
    if (schema.additionalProperties === false && schema.properties) {
      for (const key of Object.keys(data)) {
        if (!(key in schema.properties)) {
          errors.push(`${loc}: additional property '${key}' is not allowed`);
        }
      }
    }
    if (schema.properties) {
      for (const [key, sub] of Object.entries(schema.properties)) {
        if (key in data) errors.push(...builtinValidate(data[key], sub, `${loc}.${key}`));
      }
    }
    if (schema.required) {
      for (const key of schema.required) {
        if (!(key in data)) errors.push(`${loc}: missing required property '${key}'`);
      }
    }
  }

  if (actual === "array" && schema.items) {
    data.forEach((item, i) => {
      errors.push(...builtinValidate(item, schema.items, `${loc}[${i}]`));
    });
  }

  if (schema.enum && !schema.enum.includes(data)) {
    errors.push(
      `${loc}: value ${JSON.stringify(data)} is not one of [${schema.enum.join(", ")}]`,
    );
  }

  return errors;
}

// ---- Ajv (optional) ----------------------------------------------------------

async function tryAjv() {
  try {
    const { default: Ajv2020 } = await import("ajv/dist/2020.js");
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    return ajv;
  } catch {
    return null;
  }
}

async function validateWithAjv(ajv, data, schema, label) {
  let validate;
  try {
    validate = ajv.compile(schema);
  } catch (e) {
    return [`${label}: schema failed to compile: ${e.message}`];
  }
  if (validate(data)) return [];
  return (validate.errors || []).map(
    (e) => `${label}${e.instancePath || ""} ${e.message}`,
  );
}

// ---- dash scan --------------------------------------------------------------

const DASH_RE = /[\u2013\u2014]/g;

function scanForDashes(file) {
  const text = fs.readFileSync(file, "utf8");
  const hits = [];
  let m;
  while ((m = DASH_RE.exec(text)) !== null) {
    const line = text.slice(0, m.index).split("\n").length;
    hits.push(`  ${path.basename(file)}:${line} contains U+${m[0].codePointAt(0).toString(16).toUpperCase()}`);
  }
  return hits;
}

// ---- main -------------------------------------------------------------------

const jsonFiles = fs
  .readdirSync(FIXTURES_DIR)
  .filter((f) => f.endsWith(".json"))
  .sort();

const forceBuiltin = process.env.RT_VALIDATE_FORCE_BUILTIN === "1";
const ajv = forceBuiltin ? null : await tryAjv();
if (!ajv) {
  console.log(
    forceBuiltin
      ? "Forcing the built in validator (RT_VALIDATE_FORCE_BUILTIN=1)."
      : "Ajv not installed; using the built in validator.",
  );
}

let failed = false;

for (const file of jsonFiles) {
  const schemaName = SCHEMA_MAP[file];
  if (!schemaName) {
    console.log(`FAIL ${file}: no schema mapped for this fixture`);
    failed = true;
    continue;
  }
  const data = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, file), "utf8"));
  const schema = JSON.parse(
    fs.readFileSync(path.join(SCHEMAS_DIR, schemaName), "utf8"),
  );

  let errors;
  if (ajv) {
    errors = await validateWithAjv(ajv, data, schema, file);
  } else {
    errors = builtinValidate(data, schema, file);
  }

  if (errors.length) {
    failed = true;
    console.log(`FAIL ${file}`);
    for (const e of errors) console.log(`  ${e}`);
  } else {
    console.log(`OK   ${file} (${schemaName})`);
  }
}

// dash scan across every fixture file (json, txt, md)
console.log("\nScanning all fixture files for em/en dashes (U+2013, U+2014)...");
const dashHits = [];
for (const f of fs.readdirSync(FIXTURES_DIR).sort()) {
  const full = path.join(FIXTURES_DIR, f);
  if (fs.statSync(full).isFile()) dashHits.push(...scanForDashes(full));
}
if (dashHits.length) {
  failed = true;
  console.log("FAIL dash scan:");
  for (const h of dashHits) console.log(h);
} else {
  console.log("OK   no em or en dashes found.");
}

if (failed) {
  console.log("\nValidation FAILED.");
  process.exit(1);
} else {
  console.log("\nValidation passed.");
}
