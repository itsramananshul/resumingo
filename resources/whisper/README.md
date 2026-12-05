# whisper.cpp for Resumingo

Local speech-to-text. `whisper-cli.exe` is bundled with the app at build time so
the only runtime download is the speech model (see PROMPT.md section 7 and 12).

## What was fetched

Source: the official `ggml-org/whisper.cpp` GitHub releases. whisper.cpp now
publishes its Windows binaries on **nightly** releases (tag = short commit hash);
the version tags (`v1.9.6`) carry the changelog but no assets.

- **Version:** 1.9.6 (assets from nightly tag `b5907`)
- **CPU build** (`cpu/`): `whisper-bin-x64.zip`, the plain x64 build.
  `whisper-cli.exe` + `whisper.dll`, `llama.dll`, `ggml.dll`, `ggml-base.dll`,
  and the per-microarchitecture `ggml-cpu-*.dll` set. On this laptop it loads
  `ggml-cpu-alderlake.dll`.
- **GPU build** (`gpu/`): `whisper-bin-win-cuda-12.4.0-x64.zip`, the newest CUDA
  build (no Vulkan x64 build exists in this release; the only other GPU asset is
  OpenCL/Adreno for ARM64). Adds `ggml-cuda.dll` plus the CUDA runtime
  (`cublas64_12`, `cublasLt64_12`, `cudart64_12`, `nvblas64_12`, `nvrtc*`).

`scripts/fetch-whisper.mjs` downloads both, keeps only the runtime files
(exe + dlls, dropping the other example executables, tests, `SDL2.dll` and
`parakeet.dll`), and writes `manifest.json` (release tag, source assets, and the
sha256 of each `whisper-cli.exe`). Re-run with `--force` to refresh.

## GPU findings (important)

The GPU build **detects** the RTX 5070 Laptop GPU but **does not accelerate**
it. The bundled CUDA build was compiled for compute capabilities
`5.0, 6.1, 7.0, 7.5, 8.0, 8.6, 8.9, 9.0`. The RTX 5070 is Blackwell,
compute capability **12.0** (`sm_120`), which is not in that list, so no native
kernel matches and whisper falls back to an extremely slow path:

| build | update_gpa.wav (3.1 s) wall time | result |
|---|---|---|
| CPU, `-t 4` | ~1.0 s | correct |
| GPU (CUDA) | **56.3 s** | correct but ~55x slower |
| GPU with `-ng` | ~1.1 s | correct, runs on CPU |

`-ng` (`--no-gpu`) makes the CUDA build behave like the CPU build, but there is
no point bundling the ~1.3 GB of CUDA DLLs to then run on CPU.

**Recommendation:** use the **CPU build** as the default engine. Revisit the GPU
build only once whisper.cpp ships a Windows x64 Vulkan build or a CUDA build with
`sm_120` (CUDA 12.8+). The GPU build is fetched and verified but not the default.

## Model

`dev-models/` (git-ignored, never bundled) holds the test models. The app's
Doctor screen downloads the same models at runtime.

- `ggml-base.en.bin` — 141.1 MiB, sha256 `a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002`

Fetch it with `node scripts/fetch-dev-model.mjs base.en`.

## Recommended command lines

The app spawns the CPU build. The transcript text goes to **stdout**; all
diagnostics go to **stderr**.

Vocabulary initial prompt (built from the profile and skills inventory):

```
Jordan Lee, Cedar Ridge Labs, Campus Lantern, Task Harbor, Dockworks, ESP32, LaTeX, Codex, GPA
```

**(a) Short partial chunk** (rolling partial transcript):

```
resources\whisper\cpu\whisper-cli.exe -m <model.bin> -f <chunk.wav> -l en -nt -np -t 8 --prompt "Jordan Lee, Cedar Ridge Labs, Campus Lantern, Task Harbor, Dockworks, ESP32, LaTeX, Codex, GPA"
```

**(b) Final full transcription** (same flags, add a text file if wanted):

```
resources\whisper\cpu\whisper-cli.exe -m <model.bin> -f <full.wav> -l en -nt -np -t 8 -otxt -of <out> --prompt "Jordan Lee, Cedar Ridge Labs, Campus Lantern, Task Harbor, Dockworks, ESP32, LaTeX, Codex, GPA"
```

Use `-oj -of <out>` instead of `-otxt` when segment timestamps or confidence are
needed.

## Timings (CPU, `ggml-base.en.bin`)

Measured on this machine (24 logical CPUs, Alder Lake). `encode time` dominates
and is roughly fixed for any chunk under the 30 s audio context, so short
chunks cost about the same.

| threads | encode | total (whisper) | wall (spawn → exit) |
|---|---|---|---|
| 4 (default) | 574 ms | 909 ms | ~1.0 s |
| 8 | 299 ms | 564 ms | ~0.63 s |
| 12 | 209 ms | 463 ms | ~0.51 s |
| 16 | 181 ms | 427 ms | ~0.48 s |

A 4–5 second chunk takes about **1.0 s wall at `-t 4`** (~0.6 s at `-t 8`).
`-t 8` is the suggested default: a good speed/latency balance that does not peg
the CPU while the mic is live.

## Test audio

`resources/test-audio/` contains two 16 kHz / mono / 16-bit PCM WAVs, regenerated
by `scripts/make-test-audio.ps1` (Windows built-in speech synthesis, no network):

- `update_gpa.wav` — "update my GPA on the resume" (3.1 s). Transcribes as
  **"Update my GPA on the resume"** with both builds and the vocabulary prompt.
- `silence_2s.wav` — 2 seconds of silence.

## Surprises worth knowing

1. **No sm_120 in the CUDA build.** The GPU build is 55x slower than CPU here,
   not faster. See "GPU findings" above.
2. **Silence hallucinates.** Transcribing `silence_2s.wav` yields a spurious
   `"you"`. That is known whisper behavior, not a setup bug. The Doctor screen's
   3-second transcription check should use real speech (it uses
   `update_gpa.wav`), and rolling partials should gate on a no-speech threshold
   (`-nth`, default 0.60) or VAD before sending text to the model.
3. **`encode time` is a fixed cost** (~0.5 s) for any chunk under 30 s, so
   rolling partial chunk size barely changes latency; thread count does.
4. **`--prompt` ceiling.** The initial prompt is capped at `n_text_ctx/2` tokens
   (224 for base.en). Keep the vocabulary list short.
