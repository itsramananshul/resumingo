# Run Resumingo in your browser

The local web version is the recommended way to run Resumingo on macOS and Linux. Keep the terminal running while you use the app. Press Ctrl+C to stop it.

## 1. Install the tools

### macOS

Install Git, Node.js 22.12 or newer, and MacTeX. With Homebrew, run the following commands. The MacTeX installation is large. [MacTeX Homebrew cask](https://formulae.brew.sh/cask/mactex-no-gui)

```sh
brew install git node
brew install --cask mactex-no-gui
```

Open a new terminal after installing MacTeX. If `latexmk` is still missing, add `/Library/TeX/texbin` to PATH in your shell profile.

For optional voice input, install Whisper. The formula was formerly named `whisper-cpp`. [Homebrew Whisper formula](https://formulae.brew.sh/formula/whisper.cpp)

```sh
brew install whisper.cpp
```

### Linux

Install Node.js 22.12 or newer using the instructions for your distribution. Install Git, TeX Live with `latexmk`, and `bsdtar` for workspace ZIP import and export. On Debian or Ubuntu, run the following commands. On other distributions, install the equivalent packages. [Node.js downloads](https://nodejs.org/en/download) · [Debian TeX Live packages](https://packages.debian.org/stable/texlive-full)

```sh
sudo apt update
sudo apt install git texlive-full latexmk libarchive-tools xdg-utils
```

For optional voice input, install `whisper-cli` from your package manager or build it from source. With Git, CMake and a C++ toolchain installed, run these commands in a separate directory. Then add the absolute path to `whisper.cpp/build/bin` to PATH. [Whisper source and build instructions](https://github.com/ggml-org/whisper.cpp)

```sh
git clone https://github.com/ggml-org/whisper.cpp.git
cmake -S whisper.cpp -B whisper.cpp/build -DCMAKE_BUILD_TYPE=Release
cmake --build whisper.cpp/build --config Release
export PATH="$PWD/whisper.cpp/build/bin:$PATH"
```

### Both platforms

Install Claude Code and the Codex CLI, then run `claude` and `codex` in your terminal and follow their sign-in prompts. Mock mode uses local fixtures in place of both CLIs. [Claude Code setup](https://code.claude.com/docs/en/setup) · [Codex CLI installation](https://github.com/openai/codex)

Confirm the tools are on PATH.

```sh
node --version
git --version
latexmk -v
pdflatex --version
claude --version
codex --version
```

If Git has no author identity, set your own name and email before starting so the workspace can record approvals.

```sh
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```

## 2. Clone and launch

Copy the Resumingo repository's clone URL and substitute it for `REPOSITORY_URL` below.

```sh
git clone REPOSITORY_URL resumingo
cd resumingo
npm install
npm run web
```

After installing from the checkout, you can also run `npx resumingo` there. The launcher builds the app on the first run if the build is missing. Run `npm run build` after changing source files.

The launcher opens your browser. For a mock session in a separate workspace, run the following command.

```sh
npm run web -- --mock --no-open --port 0 --workspace "$HOME/ResumingoDemo"
```

Open the full URL printed in the terminal when using `--no-open`. Port `0` picks a free port and is the default. Use `--port 4100` to request a specific port. The default workspace is `~/ResumeTailor` on macOS and Linux and `%USERPROFILE%\ResumeTailor` on Windows. The selected folder can also be set with `RESUME_TAILOR_WORKSPACE`.

## 3. Check your setup

Open **Doctor** in Resumingo. Check Git, both model CLIs, and the baseline compilation. If you installed Whisper, choose **Install speech model** in Doctor and allow microphone access when your browser prompts. The model stays in `~/.resumingo/models` for future sessions.

Pick or drop a resume to import it. For workspace ZIP exports and run exports, enter an absolute path on your computer or accept the suggested path. ZIP exports default to the workspace's parent directory. Run exports default to the workspace's `exports` folder. **Open folder** uses Finder or your Linux file manager.

## How it works

A Node.js process listens on `127.0.0.1` and serves the same React app as the Electron build. The launch URL carries a fresh session token. The browser stores it in session storage and removes it from the address bar. The server checks the token before accepting API calls and the WebSocket, and rejects requests from other browser origins. Keep the launch URL private.

Uploads, PDF previews, progress events and microphone audio travel between your browser and the local process. Workspaces, approvals, PDFs and transcription files stay on your machine. Claude Code and Codex send model prompts to their respective providers during real model calls. The server's direct outbound request is the speech model download you start in Doctor or from the microphone setup.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The page cannot connect | Keep the terminal running and reopen the full URL from the latest launch. A restart creates a new token. |
| Port already in use | Omit `--port` to let the launcher select a free port. |
| Claude or Codex fails in Doctor | Run the CLI from the terminal that launches Resumingo. Finish sign-in and check its PATH or the executable setting. |
| `latexmk` or `pdflatex` is missing | Reopen your terminal after installing MacTeX or TeX Live and verify both commands there. |
| Baseline compilation fails | Check the compile details in Doctor and install the missing TeX packages. |
| Workspace ZIP fails on Linux | Install `bsdtar` via `libarchive-tools` or your distribution's equivalent. |
| Whisper or microphone is unavailable | Confirm `whisper-cli` is on PATH or set its executable path in Settings. Install a model in Doctor and check the browser's microphone permission. |
| No browser opens on Linux | Use `--no-open` and paste the printed URL into a browser on the same machine. |

## Optional desktop builds

The Windows build remains available via `npm run dist`. For a DMG on macOS, run `npm run build` then `npx electron-builder --mac dmg`. For an AppImage on Linux, run `npm run build` then `npx electron-builder --linux AppImage`.
