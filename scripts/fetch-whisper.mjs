#!/usr/bin/env node
// fetch-whisper.mjs
//
// Downloads the official whisper.cpp Windows release binaries and installs the
// minimal runtime (whisper-cli.exe + the DLLs it needs) into:
//
//   resources/whisper/cpu/   the plain x64 CPU build
//   resources/whisper/gpu/   the best GPU build for Windows x64
//
// and writes resources/whisper/manifest.json.
//
// Usage:
//   node scripts/fetch-whisper.mjs          # download if not already present
//   node scripts/fetch-whisper.mjs --force  # always re-download and re-extract
//
// No dependencies. Uses the GitHub REST API, Node's built-in fetch, and the
// system tar (bsdtar, ships with Windows 10+) or PowerShell Expand-Archive to
// unzip.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WHISPER_DIR = path.join(ROOT, 'resources', 'whisper');
const CPU_DIR = path.join(WHISPER_DIR, 'cpu');
const GPU_DIR = path.join(WHISPER_DIR, 'gpu');
const MANIFEST_PATH = path.join(WHISPER_DIR, 'manifest.json');

const API = 'https://api.github.com/repos/ggml-org/whisper.cpp';
const UA = 'resume-tailor-fetch-whisper';

const force = process.argv.includes('--force');

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function log(msg) {
  process.stdout.write(`${msg}\n`);
}

function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function gh(pathname) {
  const res = await fetch(`${API}${pathname}`, {
    headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub API ${pathname} -> ${res.status} ${res.statusText}`);
  return res.json();
}

function extractZip(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  // Windows ships bsdtar which understands zip files. Fall back to PowerShell
  // Expand-Archive if tar is missing.
  const tar = spawnSync('tar', ['-xf', zipPath, '-C', destDir], { encoding: 'utf8' });
  if (tar.status === 0) return;
  log('  (tar unavailable or failed, trying PowerShell Expand-Archive)');
  const ps = spawnSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command',
      `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${destDir}' -Force`],
    { encoding: 'utf8' },
  );
  if (ps.status !== 0) {
    throw new Error(`failed to extract ${zipPath}: tar=${tar.status} ps=${ps.status}`);
  }
}

function listFilesRecursive(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(p));
    else out.push(p);
  }
  return out;
}

// Decide which files whisper-cli.exe needs. We keep the CLI plus the runtime
// DLLs it links (whisper, llama, ggml, ggml-cpu-<arch>, ggml-cuda, and the
// CUDA runtime). Everything else in the archive (other example executables,
// test programs, SDL2 for audio playback, parakeet TTS) is dropped.
function isRuntimeDll(name) {
  return /\.dll$/i.test(name);
}

const CPU_DLL_RE = /^(whisper|llama|ggml)[^.]*\.dll$/i;
// NVIDIA runtime + maths libraries shipped inside the CUDA zip (names like
// cublas64_12.dll, cublasLt64_12.dll, cudart64_12.dll, nvrtc64_120_0.dll).
const NVIDIA_DLL_RE = /^(cublas|cudart|cufft|curand|cusolver|cusparse|nvrtc|nvjpeg|cudnn|nccl|nppc|nppial|nppicc|nppidei|nppif|nppig|nppim|nppist|nppisu|nppitc|npps|nvblas|nvpl|nvcomp)/i;

function isCpuRuntime(name) {
  return CPU_DLL_RE.test(name);
}

function isGpuRuntime(name) {
  if (CPU_DLL_RE.test(name)) return true; // whisper/llama/ggml*, incl. ggml-cuda.dll and ggml-cpu-*.dll fallback
  if (/^vulkan-1\.dll$/i.test(name)) return true;
  if (NVIDIA_DLL_RE.test(name)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// release discovery
// ---------------------------------------------------------------------------

// whisper.cpp publishes its Windows binaries on "nightly" releases whose tag is
// a short commit hash (e.g. b5907); the human version tags (v1.9.6) carry the
// changelog but no assets. So: pick the newest release that actually carries a
// windows x64 zip, and record the matching semantic version separately.
async function findRelease() {
  const releases = await gh('/releases?per_page=60');
  const semver = releases.find((r) => !r.prerelease && /^v\d/.test(r.tag_name));
  const withAssets = releases.find((r) =>
    (r.assets || []).some((a) => a.name === 'whisper-bin-x64.zip'),
  );
  if (!withAssets) throw new Error('no whisper.cpp release with a windows x64 zip was found');
  return { semver: semver ? semver.tag_name : null, assetRelease: withAssets };
}

function pickGpuAsset(assets) {
  // Prefer a Vulkan x64 build, otherwise the newest CUDA x64 build.
  const x64 = assets.filter((a) => !/arm64/i.test(a.name));
  const vulkan = x64.filter((a) => /vulkan.*x64/i.test(a.name));
  if (vulkan.length > 0) return { asset: vulkan[0], backend: 'vulkan' };
  const cuda = x64.filter((a) => /^whisper-bin-win-cuda-[\d.]+-x64\.zip$/i.test(a.name));
  if (cuda.length === 0) throw new Error('no windows x64 CUDA or Vulkan asset found');
  cuda.sort((a, b) => cmpVersion(cudaVersion(a.name), cudaVersion(b.name)));
  const best = cuda[cuda.length - 1];
  return { asset: best, backend: 'cuda', cuda: cudaVersion(best.name) };
}

function cudaVersion(name) {
  const m = name.match(/cuda-([\d.]+)/i);
  return m ? m[1] : '0';
}

function cmpVersion(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function findAsset(assets, name) {
  return assets.find((a) => a.name === name) || null;
}

// ---------------------------------------------------------------------------
// install one build
// ---------------------------------------------------------------------------

async function installBuild({ url, destDir, isGpu }) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper-fetch-'));
  const zipPath = path.join(tmp, 'archive.zip');
  const exDir = path.join(tmp, 'extracted');

  log(`  downloading ${url}`);
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`download ${url} -> ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(zipPath, buf);
  log(`  downloaded ${(buf.length / 1024 / 1024).toFixed(1)} MiB`);

  extractZip(zipPath, exDir);

  const files = listFilesRecursive(exDir);
  const keep = files.filter((f) => {
    const base = path.basename(f);
    if (base === 'whisper-cli.exe') return true;
    if (!isRuntimeDll(base)) return false;
    return isGpu ? isGpuRuntime(base) : isCpuRuntime(base);
  });

  const cli = keep.find((f) => path.basename(f) === 'whisper-cli.exe');
  if (!cli) throw new Error('whisper-cli.exe not found in archive');

  const installed = [];
  for (const f of keep) {
    const dest = path.join(destDir, path.basename(f));
    fs.copyFileSync(f, dest);
    installed.push(path.basename(f));
  }
  fs.rmSync(tmp, { recursive: true, force: true });

  const cliPath = path.join(destDir, 'whisper-cli.exe');
  return { sha256: sha256File(cliPath), files: installed.sort() };
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  fs.mkdirSync(WHISPER_DIR, { recursive: true });

  const cpuReady = fs.existsSync(path.join(CPU_DIR, 'whisper-cli.exe'));
  const gpuReady = fs.existsSync(path.join(GPU_DIR, 'whisper-cli.exe'));
  if (cpuReady && gpuReady && fs.existsSync(MANIFEST_PATH) && !force) {
    log('whisper binaries already present; use --force to re-download.');
    return;
  }

  log('discovering latest whisper.cpp release assets...');
  const { semver, assetRelease } = await findRelease();
  log(`  release tag: ${assetRelease.tag_name}${semver ? ` (version ${semver})` : ''}`);

  const cpuAsset = findAsset(assetRelease.assets, 'whisper-bin-x64.zip');
  if (!cpuAsset) throw new Error('whisper-bin-x64.zip not found');

  const gpu = pickGpuAsset(assetRelease.assets);
  log(`  cpu  asset: ${cpuAsset.name}`);
  log(`  gpu  asset: ${gpu.asset.name} (backend: ${gpu.backend}${gpu.cuda ? ', cuda ' + gpu.cuda : ''})`);

  log('installing cpu build...');
  const cpu = await installBuild({ url: cpuAsset.browser_download_url, destDir: CPU_DIR, isGpu: false });

  log('installing gpu build...');
  const gpuInfo = await installBuild({ url: gpu.asset.browser_download_url, destDir: GPU_DIR, isGpu: true });

  const manifest = {
    version: semver ? semver.replace(/^v/, '') : null,
    releaseTag: assetRelease.tag_name,
    fetchedAt: new Date().toISOString(),
    builds: {
      cpu: {
        sourceAsset: cpuAsset.name,
        whisperCliSha256: cpu.sha256,
        files: cpu.files,
      },
      gpu: {
        backend: gpu.backend,
        cuda: gpu.cuda || null,
        sourceAsset: gpu.asset.name,
        whisperCliSha256: gpuInfo.sha256,
        files: gpuInfo.files,
      },
    },
  };

  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  log(`wrote ${path.relative(ROOT, MANIFEST_PATH)}`);
  log('done.');
}

main().catch((err) => {
  process.stderr.write(`error: ${err.message}\n`);
  process.exit(1);
});
