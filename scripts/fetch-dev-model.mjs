#!/usr/bin/env node
// fetch-dev-model.mjs
//
// Downloads the whisper.cpp speech model(s) used for local dev and CI tests
// into resources/whisper/dev-models/ (git-ignored, never bundled with the app).
//
// Usage:
//   node scripts/fetch-dev-model.mjs                # base.en (default)
//   node scripts/fetch-dev-model.mjs base.en        # same
//   node scripts/fetch-dev-model.mjs small.en       # also allowed
//
// The app's Doctor screen downloads models at runtime from the same source;
// this script is the dev/CI shortcut for the test models.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEST_DIR = path.join(__dirname, '..', 'resources', 'whisper', 'dev-models');

const BASE = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';

const MODELS = {
  'base.en': `${BASE}/ggml-base.en.bin`,
  'small.en': `${BASE}/ggml-small.en.bin`,
};

const requested = process.argv[2] || 'base.en';
const url = MODELS[requested];
if (!url) {
  process.stderr.write(`unknown model "${requested}"; choose from: ${Object.keys(MODELS).join(', ')}\n`);
  process.exit(1);
}

const dest = path.join(DEST_DIR, `ggml-${requested}.bin`);

async function main() {
  fs.mkdirSync(DEST_DIR, { recursive: true });
  if (fs.existsSync(dest)) {
    process.stdout.write(`${path.relative(process.cwd(), dest)} already present; delete it to re-download.\n`);
    return;
  }

  process.stdout.write(`downloading ${url}\n`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`download failed: ${res.status} ${res.statusText}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);

  const sha = createHash('sha256').update(buf).digest('hex');
  process.stdout.write(`wrote ${path.relative(process.cwd(), dest)} (${(buf.length / 1024 / 1024).toFixed(1)} MiB)\n`);
  process.stdout.write(`sha256 ${sha}\n`);
}

main().catch((err) => {
  process.stderr.write(`error: ${err.message}\n`);
  process.exit(1);
});
