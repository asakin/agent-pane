# Install

Agent Pane is two parts: the Chrome extension and the `agent-pane` program it talks to on your computer. One command installs both from the latest [release](https://github.com/asakin/agent-pane/releases):

```sh
curl -fsSL https://github.com/asakin/agent-pane/releases/latest/download/install.sh | sh
```

Then add [Agent Pane from the Chrome Web Store](https://chromewebstore.google.com/detail/agent-pane/blchfmdecjffchmnnenmmdnefkplkmom) and open the side panel from its icon in the toolbar.

The installer is published with each release and installs that release only: it downloads the release's archive for this machine, checks it against the release's `checksums.txt`, and runs the archive's `place.sh`. That script puts the program in `~/.local/bin`, adds `~/.local/bin` to `PATH`, writes the native-messaging manifest for each Chromium browser it finds, installs the [agent skill](usage.md#agent-skill), and on macOS starts the LaunchAgent that launches shells independently of Chrome. It also places a bundled, pinned copy of [herdr-core](https://github.com/herdrdev/herdr-core) at `~/.local/share/agent-pane/libexec/hc`, with its license and notices in `~/.local/share/agent-pane/licenses/herdr-core/`. It is never put on `PATH` or at `~/.local/bin/hc`, so a Herdr install of your own is not touched. Pane tabs run in it so that they keep running when Chrome quits; pane tabs set to end with Chrome, under **When Chrome quits** in Options, do not use it. It keeps a copy of the release in `~/.local/share/agent-pane/release` and ends by running `agent-pane doctor`. Nothing comes from the repository's `main` branch.

For Windows, see [Install on Windows](windows.md).

## Updating

Chrome updates the extension from the Chrome Web Store. To update the program, run the install command again. A run with nothing to change changes nothing. On macOS the LaunchAgent restarts, ending the shells open in pane tabs, when the program or its LaunchAgent plist changed, or when it is not running.

When the extension and the program are out of step, the side panel shows an update screen with the install command instead of opening a terminal. Run it, then click **Retry**.

## Loading the extension from the installed copy

The installer also writes the extension to `~/.local/share/agent-pane/extensions/chrome` (`%LOCALAPPDATA%\agent-pane\extensions\chrome` on Windows), for a browser that does not install from the Chrome Web Store. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose that folder (in the file dialog, **Cmd+Shift+.** on macOS shows hidden folders). A copy loaded this way does not update itself: after running the installer, click the reload button on the Agent Pane card.

## Checking and repairing an install

`agent-pane doctor` checks the files the installer owns against the installed release and reports each one, including that the bundled herdr-core has the pinned version and checksum and is not reachable as `hc` on `PATH`, and that the shims folder holds one link to the installed binary for each enabled agent with a pane-tab adapter. `agent-pane doctor --fix` puts the installed release back in place when a check fails. It uses only the copy in `~/.local/share/agent-pane/release`, downloads nothing, and does not change the version.

