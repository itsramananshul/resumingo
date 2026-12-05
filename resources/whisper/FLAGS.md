# whisper-cli flags (whisper.cpp 1.9.6, nightly b5907)

Captured from `whisper-cli.exe --help` on the bundled Windows build. Only the
flags the app cares about are documented in detail; the full list is at the end.

## The flags the app uses

| Flag | Purpose | Notes |
|---|---|---|
| `-m FNAME` / `--model FNAME` | model path | default `models/ggml-base.en.bin`; app always passes this explicitly |
| `-f FNAME` / `--file FNAME` | input audio file | supports flac, mp3, ogg, wav |
| `-l LANG` / `--language LANG` | spoken language | default `en`; `auto` for auto-detect |
| `-nt` / `--no-timestamps` | do not print timestamps | keeps stdout to just the transcript text |
| `--prompt PROMPT` | initial prompt | max `n_text_ctx/2` tokens; feed the vocabulary list here |
| `-t N` / `--threads N` | compute threads | default 4; see timings below |
| `-otxt` / `--output-txt` | write result to a `.txt` file | pairs with `-of` |
| `-of FNAME` / `--output-file FNAME` | output file path (no extension) | |
| `-oj` / `--output-json` | write result as JSON | add `-ojf` for full JSON (tokens, probs) |
| `-np` / `--no-prints` | do not print anything other than the results | |
| `-ng` / `--no-gpu` | disable GPU | makes the CUDA build run on CPU |
| `-nth N` / `--no-speech-thold N` | no-speech threshold | default `0.60` |
| `-d N` / `--duration N` | process only first N ms | useful for capped chunks |
| `-ot N` / `--offset-t N` | time offset in ms | chunk start offset |
| `--version` | print version | used by the Doctor screen |

## stdout vs stderr

- The transcript text is printed to **stdout**.
- All diagnostics (`load_backend`, `whisper_model_load`, `system_info`,
  `whisper_print_timings`) go to **stderr**.

So the app can read the transcript straight from stdout and ignore stderr, or
capture stderr separately for logging.

## Full flag list (v1.9.6)

```
usage: whisper-cli.exe [options] file0 file1 ...
supported audio formats: flac, mp3, ogg, wav

  -h,        --help                 [default] show this help message and exit
             --version              show version information and exit
  -t N,      --threads N            [4      ] number of threads to use during computation
  -p N,      --processors N         [1      ] number of processors to use during computation
  -ot N,     --offset-t N           [0      ] time offset in milliseconds
  -on N,     --offset-n N           [0      ] segment index offset
  -d  N,     --duration N           [0      ] duration of audio to process in milliseconds
  -mc N,     --max-context N        [-1     ] maximum number of text context tokens to store
  -ml N,     --max-len N            [0      ] maximum segment length in characters
  -sow,      --split-on-word        [false  ] split on word rather than on token
  -bo N,     --best-of N            [5      ] number of best candidates to keep
  -bs N,     --beam-size N          [5      ] beam size for beam search
  -ac N,     --audio-ctx N          [0      ] audio context size (0 - all)
  -wt N,     --word-thold N         [0.01   ] word timestamp probability threshold
  -et N,     --entropy-thold N      [2.40   ] entropy threshold for decoder fail
  -lpt N,    --logprob-thold N      [-1.00  ] log probability threshold for decoder fail
  -nth N,    --no-speech-thold N    [0.60   ] no speech threshold
  -tp,       --temperature N        [0.00   ] The sampling temperature, between 0 and 1
  -tpi,      --temperature-inc N    [0.20   ] The increment of temperature, between 0 and 1
  -debug,    --debug-mode           [false  ] enable debug mode (eg. dump log_mel)
  -tr,       --translate            [false  ] translate from source language to english
  -di,       --diarize              [false  ] stereo audio diarization
  -tdrz,     --tinydiarize          [false  ] enable tinydiarize (requires a tdrz model)
  -nf,       --no-fallback          [false  ] do not use temperature fallback while decoding
  -otxt,     --output-txt           [false  ] output result in a text file
  -ovtt,     --output-vtt           [false  ] output result in a vtt file
  -osrt,     --output-srt           [false  ] output result in a srt file
  -olrc,     --output-lrc           [false  ] output result in a lrc file
  -owts,     --output-words         [false  ] output script for generating karaoke video
  -fp,       --font-path            [...]   path to a monospace font for karaoke video
  -ocsv,     --output-csv           [false  ] output result in a CSV file
  -oj,       --output-json          [false  ] output result in a JSON file
  -ojf,      --output-json-full     [false  ] include more information in the JSON file
  -of FNAME, --output-file FNAME    [       ] output file path (without file extension)
  -np,       --no-prints            [false  ] do not print anything other than the results
  -ps,       --print-special        [false  ] print special tokens
  -pc,       --print-colors         [false  ] print colors
             --print-confidence     [false  ] print confidence
  -pp,       --print-progress       [false  ] print progress
  -nt,       --no-timestamps        [false  ] do not print timestamps
  -l LANG,   --language LANG        [en     ] spoken language ('auto' for auto-detect)
  -dl,       --detect-language      [false  ] exit after automatically detecting language
             --prompt PROMPT        [       ] initial prompt (max n_text_ctx/2 tokens)
             --carry-initial-prompt [false  ] always prepend initial prompt
  -m FNAME,  --model FNAME          [models/ggml-base.en.bin] model path
  -f FNAME,  --file FNAME           [       ] input audio file path
  -oved D,   --ov-e-device DNAME    [CPU    ] the OpenVINO device used for encode inference
  -dtw MODEL --dtw MODEL            [       ] compute token-level timestamps
  -ls,       --log-score            [false  ] log best decoder scores of tokens
  -ng,       --no-gpu               [false  ] disable GPU
  -dev N,    --device N             [0      ] GPU device ID (default: 0)
  -fa,       --flash-attn           [true   ] enable flash attention
  -nfa,      --no-flash-attn        [false  ] disable flash attention
  -sns,      --suppress-nst         [false  ] suppress non-speech tokens
  --suppress-regex REGEX            [       ] regular expression matching tokens to suppress
  --grammar GRAMMAR                 [       ] GBNF grammar to guide decoding
  --grammar-rule RULE               [       ] top-level GBNF grammar rule name
  --grammar-penalty N               [100.0  ] scales down logits of nongrammar tokens

Voice Activity Detection (VAD) options:
             --vad                           [false  ] enable Voice Activity Detection (VAD)
  -vm FNAME, --vad-model FNAME               [       ] VAD model path
  -vt N,     --vad-threshold N               [0.50   ] VAD threshold for speech recognition
  -vspd N,   --vad-min-speech-duration-ms  N [250    ] VAD min speech duration (0.0-1.0)
  -vsd N,    --vad-min-silence-duration-ms N [100    ] VAD min silence duration (to split segments)
  -vmsd N,   --vad-max-speech-duration-s   N [FLT_MAX] VAD max speech duration (auto-split longer)
  -vp N,     --vad-speech-pad-ms           N [30     ] VAD speech padding (extend segments)
  -vo N,     --vad-samples-overlap         N [0.10   ] VAD samples overlap (seconds between segments)
```
