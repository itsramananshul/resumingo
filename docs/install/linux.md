# Install on Linux

Run Resumingo in a local browser tab. Keep the terminal open while you use it.

| Requirement | What to install |
| --- | --- |
| Node.js | 22.12 or newer, with npm |
| Git | For workspace history |
| TeX | TeX Live, `latexmk`, and the packages below |
| Desktop tools | `xdg-open` to open the browser and folders. `bsdtar` for workspace ZIP archives. |
| Models | At least one of Claude Code, Codex, or OpenCode 2 for live runs |
| Voice | Optional `whisper-cli` and a microphone |

## Install the tools

Install Git, LaTeX, and the local desktop tools for your distribution.

**Debian or Ubuntu**

```sh
sudo apt update
sudo apt install git curl latexmk texlive-latex-extra texlive-pictures texlive-fonts-recommended texlive-fonts-extra libarchive-tools xdg-utils
```

**Fedora**

```sh
sudo dnf install git curl xdg-utils bsdtar texlive latexmk texlive-fontawesome5 texlive-titlesec texlive-enumitem texlive-fancyhdr texlive-preprint texlive-qrcode texlive-pgf texlive-psnfss texlive-marvosym texlive-babel-english texlive-geometry
```

**Arch**

```sh
sudo pacman -Syu git curl perl libarchive xdg-utils texlive-latex texlive-latexrecommended texlive-langenglish texlive-latexextra texlive-fontsrecommended texlive-fontsextra texlive-pictures texlive-binextra
```

The [template](../../package/templates/resume_template.tex) needs `fontenc`, `mathptmx`, `latexsym`, `fullpage`, `titlesec`, `marvosym`, `color`, `verbatim`, `enumitem`, `hyperref`, `fancyhdr`, `babel` with English, `tabularx`, `fontawesome5`, `multicol`, `tikz`, `graphicx`, `qrcode`, `geometry`, and `glyphtounicode.tex`. TeX Live provides `fullpage` in `preprint`, `tikz` in `pgf`, and `mathptmx` in `psnfss`. [Debian TeX Live packages](https://packages.debian.org/stable/texlive-full) · [Fedora TeX Live packages](https://packages.fedoraproject.org/pkgs/texlive/) · [Arch TeX Live packages](https://wiki.archlinux.org/title/TeX_Live)

```sh
node --version
git --version
latexmk -v
pdflatex --version
```

Install at least one model CLI using its command below. If you just installed Claude Code, reopen your terminal so it picks up the executable on PATH.

```sh
curl -fsSL https://claude.ai/install.sh | bash
npm install -g @openai/codex
npm install -g @opencode/cli
```

Use the sign-in and version commands for the CLI you installed.

```sh
claude auth login
codex login
opencode auth login
claude --version
codex --version
opencode --version
```

If Git has no author configured, run `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"` with your own details. [Claude Code setup](https://code.claude.com/docs/en/setup) · [Codex CLI](https://github.com/openai/codex) · [OpenCode CLI](https://opencode.ai/docs/cli/)

### Optional voice input

Install a C++ toolchain and CMake. On Debian or Ubuntu, use `sudo apt install cmake build-essential`. On Fedora, use `sudo dnf install cmake gcc-c++ make`. On Arch, use `sudo pacman -S cmake base-devel`.

Run these commands from a directory where you want to keep the Whisper checkout, outside the Resumingo checkout.

```sh
git clone https://github.com/ggml-org/whisper.cpp.git
cmake -S whisper.cpp -B whisper.cpp/build -DCMAKE_BUILD_TYPE=Release
cmake --build whisper.cpp/build --config Release --target whisper-cli --parallel
export PATH="$PWD/whisper.cpp/build/bin:$PATH"
command -v whisper-cli
```

Launch Resumingo from that shell. For future sessions, add the absolute `build/bin` path to your shell profile or set `voice.whisper_cli` to the full executable path in `settings.json`. Skip this section if you only want to type. [Whisper build instructions](https://github.com/ggml-org/whisper.cpp)

## Start Resumingo

```sh
git clone https://github.com/itsramananshul/resumingo.git
cd resumingo
npm install
npm run web
```

You can also run `npx resumingo` inside the installed checkout. The launcher builds the app when the build is missing and opens your browser. Press Ctrl+C in the terminal to stop it. Use `npm run web -- --no-open` to open the printed URL yourself.

Review and accept the Privacy Policy and Terms. Model roles start on Auto and use an installed CLI.

Open **Doctor** and run the checks. Confirm Git, at least one model CLI, and the one-page baseline compile and text comparison pass. For voice, choose **Install speech model**, download `small.en` or `base.en`, and use **Test speech**. Allow microphone access for the local site when prompted. The web app stores its models under `~/.resumingo/models`. See [usage](../usage.md) to import your resume.

## Build a desktop app

From the checkout on Linux, build an unsigned AppImage.

```sh
npm run build
npx electron-builder --linux AppImage
chmod +x dist/*.AppImage
```

Run the AppImage in `dist/`. If your system cannot mount it, install your distribution's FUSE 2 compatibility package or use the web app. The distro install commands, voice setup, and AppImage build have yet to be tested on Linux for this guide. [AppImage and FUSE](https://docs.appimage.org/user-guide/troubleshooting/fuse.html)

## Update or uninstall

Stop the app, then run `git pull --ff-only`, `npm install`, and `npm run build` before starting it again. Rebuild the AppImage if you use the desktop app.

On the first launch after an update, Resumingo moves the old default workspace to `~/Resumingo` if that folder does not exist.

To uninstall, remove the checkout and any AppImage you built. The workspace defaults to `~/Resumingo`. Back it up before removing it if you need its files or history. Browser-mode app data lives in `~/.resumingo`. Desktop app data lives in `${XDG_CONFIG_HOME:-$HOME/.config}/Resume Tailor`.
