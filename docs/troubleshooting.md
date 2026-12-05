# Troubleshoot Resumingo

Open **Doctor** and run the checks again after a change. It shows the failing tool or compile step with a fix hint.

## Workspace folder

The default is `%USERPROFILE%\Resumingo` on Windows and `~/Resumingo` on macOS and Linux. On the first launch after an update, Resumingo moves the old default workspace if the new folder does not exist. If a file is locked and the move fails, Resumingo keeps using the old folder. Close the program using the file and reopen Resumingo to retry.

## LaTeX

- **Windows, `latexmk` missing or Perl error.** Install `latexmk` from MiKTeX Console or use TeX Live's full scheme. If you use MiKTeX and already have Git for Windows, keep Git on PATH so the app can find its Perl. For a separate Perl install, reopen the app after adding it to PATH. [Windows TeX setup](install/windows.md#install-latex)
- **Windows, MiKTeX update nag.** Close Resumingo. In MiKTeX Console, choose **Updates > Check for Updates > Update now**, then reopen Resumingo and run Doctor. Use the same MiKTeX install and user mode that Resumingo runs under. [MiKTeX Console](https://miktex.org/howto/miktex-console)
- **macOS, TeX missing from PATH.** Open a new Terminal window after installation and run `command -v latexmk pdflatex`. If needed, add `/Library/TeX/texbin` to PATH or enter the full executable paths in **Settings > CLI paths**. [MacTeX and BasicTeX setup](install/macos.md#install-latex)
- **Linux, `latexmk` missing.** Install `latexmk` on Debian, Ubuntu, or Fedora, or `texlive-binextra` and `perl` on Arch. [Linux package lists](install/linux.md#install-the-tools)
- **A `.sty` file is missing.** Read the file name in the compile error. Use `kpsewhich fontawesome5.sty` to check a particular package. With MiKTeX, install missing packages in Console or compile the bundled sample directly with `--enable-installer`. The app disables that installer during builds. On macOS or Linux, install the matching TeX packages from your platform guide.

## Claude Code or Codex

**Doctor** checks the binary and its help output. If a live run fails at login, run `claude auth login` or `codex login` in your terminal. If the command is missing, reopen the terminal after installing it. Use `Get-Command claude,codex` in PowerShell or `command -v claude codex` in a Unix shell to see what starts.

For a desktop app launched from Finder or Start, set absolute paths under **Settings > CLI paths** if the terminal sees a different PATH. On Windows, if `codex --version` works through an npm `.cmd` shim but a run fails, point the Codex setting at the underlying native executable. Restart the app or reopen the workspace after updating paths.

## Voice

- **Whisper CLI missing.** Windows builds made with the fetched resources bundle the CPU executable. If you are building from source, run `node scripts/fetch-whisper.mjs` before packaging. On macOS or Linux, run `command -v whisper-cli` and launch the web app from that shell. You can also set `voice.whisper_cli` to the absolute path. [Voice settings](configuration.md#voice)
- **Speech is slow or the model is missing.** Choose **Doctor > Install speech model**, install `base.en`, then select it in **Settings > Voice**. Use **Test speech** to check transcription of the bundled sample.
- **macOS microphone denied.** In **System Settings > Privacy & Security > Microphone**, allow your browser or Resumingo. In the browser, also allow the microphone for the local Resumingo site. Relaunch and retry. [Apple microphone settings](https://support.apple.com/guide/mac-help/mchla1b1e1fe/mac)

## Web app connection

Keep the terminal running. If the page cannot connect after a restart, open the full URL printed by the latest launch. Each launch has a fresh token. If a fixed port is in use, omit `--port` so Resumingo picks an available port.

Linux needs `xdg-open` to open the browser and folders. If it cannot start a browser, run `npm run web -- --no-open` and open the URL yourself. Install `bsdtar` if workspace ZIP import or export fails. [Linux setup](install/linux.md#install-the-tools)

## Unsigned Windows installer

If SmartScreen displays **Windows protected your PC**, confirm the file came from Resumingo's Releases page or your own build. Choose **More info > Run anyway** if Windows offers the option. A managed computer may require administrator approval. [Microsoft SmartScreen documentation](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation)

## macOS Gatekeeper

For a trusted local DMG build, try opening the installed app once, then go to **System Settings > Privacy & Security > Open Anyway**. You can use the browser app if your Mac's policy blocks the override. [Apple Gatekeeper instructions](https://support.apple.com/en-us/102445)
