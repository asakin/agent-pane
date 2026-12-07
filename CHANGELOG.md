# Changelog

Notable changes to Agent Pane, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Entries start with v0.4.0; earlier releases are on the [releases page](https://github.com/asakin/agent-pane/releases).

## [Unreleased]

### Added

- **Split horizontally**, a button in the side panel's tab strip, shows two pane tabs at once, one above the other. Both keep running and drawing; typing, paste, **Send tab**, **Teach agent** and the Chrome tab lock act on the focused one, which is marked, and an approval prompt still names the pane tab that asked. Each half has its own tab bar: splitting opens the next pane tab straight away, and picking the other half's pane tab swaps the two terminals. Drag the divider, or move it with the arrow keys, to share the height. The same button returns to a single view, leaving the other pane tab running. The split and its divider position survive closing and reopening the side panel, and come back with the pane tabs after Chrome restarts.
- Coding agents started in a pane tab, from the launcher or typed in the pane tab's shell, are told when they start that they run in Agent Pane and to load the skill with `agent-pane --skill`, so they read the page beside them without **Teach agent** ([RFC 0005](docs/rfcs/0005-skill-delivery-in-pane-tabs.md)). Each shipped agent definition has a `pane` adapter for this (Claude Code, Codex, Pi, OpenCode, Goose and Cursor), applied by `agent-pane exec-agent` and by links in `~/.local/share/agent-pane/shims`, which is first on `PATH` in pane tabs only. Agents run in other terminals are not affected. `agent-pane doctor` checks the new `integrations` and `shims`.
- A **Settings** button (⚙) at the right of the side panel's tab strip holds the everyday settings, each saved at once: a **Theme** picker of light and dark terminal themes, which recolors the pane tab straight away, the interface size, and **Keep the agent menu alphabetical**. **All settings…** opens Options, which keeps every setting. Both edit the same `config.json` values.
- Pane tabs that keep running when Chrome quits also keep their arrangement when Chrome quits, crashes or is killed: each Chrome window's pane tabs, their order, names, the active one and their locks are kept in a layout document in Agent Pane's bundled core ([RFC 0004](docs/rfcs/0004-pane-tab-layout-document.md)). After Chrome starts again, the **N running** list in every window offers each window's pane tabs as a group, and **Open all** opens them at once, in order, with the same one active. Approvals do not carry over, and a lock does only while the same Chrome run continues.
- Pane tabs can be reordered by dragging them along the side panel's tab strip, which marks where the tab will land, or with Ctrl+Shift+Left and Ctrl+Shift+Right on a focused tab. The active pane tab stays active, the order survives closing and reopening the side panel, and pane tabs that keep running when Chrome quits keep it in the layout document.
- Rename a pane tab by double-clicking it or pressing F2 on it: Enter saves, Escape cancels. The name replaces the terminal's title in the tab strip, its tooltip and the **N running** list, and an empty name brings the title back. It survives closing and reopening the side panel, and a pane tab that keeps running when Chrome quits keeps it as its name in the layout document.
- Pane tabs show their agent's icon, and Settings offers Compact and Comfortable interface sizes. Compact is the default.
- When the pane tabs do not fit, they narrow first, then the strip scrolls sideways (a mouse wheel scrolls it too) with the active pane tab kept in sight, and a ⌄ button after the strip lists every pane tab to pick from.
- On macOS, Cmd+V pastes clipboard images into Codex and Claude Code pane tabs.
- Release archives carry `licenses/go-modules.txt`, the licenses of the Go standard library and of every Go module compiled into `agent-pane`, and `THIRD_PARTY_NOTICES.md`. The extension carries Agent Pane's `LICENSE.txt`.

### Changed

- The extension has its own ID, `blchfmdecjffchmnnenmmdnefkplkmom`, and installs from the Chrome Web Store; the installers and the docs point there. The Agent Pane program accepts only this ID, so an extension loaded unpacked from an earlier release no longer connects: remove it and add Agent Pane from the Chrome Web Store.
- Pane tabs keep running when Chrome quits, the extension reloads or Agent Pane updates, by default: new pane tabs run in the bundled herdr-core, which is no longer a preview. **When Chrome quits** in Options can end them with Chrome instead, and a `config.json` that already sets `"terminalBackend": "builtin"` keeps that. Options, the side panel and the CLI's messages say which of the two happens instead of naming the Durable and Built-in terminal backends.
- The side panel has a new tab strip, a searchable agent launcher and a page-read approval card, and uses Chrome's side panel title. Its footer reads "Ends when Chrome quits" for a pane tab that ends with Chrome. Options groups settings by task and previews terminal colors and font size before saving.
- The launcher, settings and page-read prompts follow the selected terminal theme, including its dark-mode override.
- The theme catalog offers Tomorrow Night, Tomorrow, Dracula, Gruvbox Dark and Light, and all four Catppuccin flavors. A theme no longer offered falls back to Tomorrow Night, and a dark-mode override no longer offered uses the base theme. Options lists them under **Theme**, and a new **Theme in dark mode** picker sets `themeDark`, which before could only be set in `config.json`.
- The Chrome toolbar button opens the side panel directly.
- Agent Pane has a new teal icon.
- The extension's, the program's and the native host's descriptions no longer list three agents: "All your terminal coding agents, in a real terminal in Chrome's side panel."
- The Agent Pane skill has agents act in the browser with the browser-control tool the person already uses, help repair one that is not working, and recommend Playwriter when there is none.
- When one pane tab's terminal fails to attach or stops reconnecting, its view shows the error and a **Retry** instead of the whole side panel turning into the setup screen, so the tab strip and the other view of a split stay usable. The setup screen still appears when the Agent Pane program can't be reached.
- The installer no longer writes an Agent Pane block into `~/AGENTS.md` and `~/CLAUDE.md`, or `~/.config/agent-pane/AGENTS.md`. A block an earlier version wrote is left for you to remove. Pane tabs start zsh, bash and fish through a short Agent Pane startup file that runs your own startup files, then puts the shims folder first on `PATH` again.
- When the side panel can't reach the Agent Pane program, it explains that the program runs the terminals, shows the install command for this platform (`install.ps1` on Windows, `install.sh` elsewhere) with a Copy button, and links to the latest release. The update screen shows the Windows command on Windows too.

### Fixed

- A new pane tab that keeps running when Chrome quits and takes longer than five seconds to start, as the first one after a reboot can while the bundled core starts, no longer shows as failed while its program starts anyway, which a second try would run twice. With the bundled core missing, the side panel can again replace saved pane tabs instead of waiting for pane tabs that cannot be running.
- The theme picked in Options now colors pane tabs when Chrome is in dark mode; before, they always used Tomorrow Night there. Saving a theme also drops the `"themeDark": "Tomorrow Night"` that earlier versions wrote into every new `config.json`; any other `themeDark` set there still takes its place in dark mode.
- On macOS, `agent-pane page` reads from a terminal no longer end now and then as soon as they start, with "timed out waiting for Agent Pane" or "denied: nobody answered the approval prompt in the side panel" before the person could answer.
- On macOS, Cmd+C uses the terminal's native copy event, and Cmd+V forwards image pastes to programs started from a shell pane.
- On macOS, pane tabs that keep running when Chrome quits work again after WindowServer stops and ends the login session. The terminal runtime outlived that session, so its pane tabs could not use ssh, the clipboard or the keychain; Agent Pane now restarts it when Chrome reconnects.

## [0.4.2] - 2026-11-21

### Added

- Browser control setup: `agent-pane setup browser` and a **Browser control** section in Options report whether Node, npm and the Playwriter CLI are installed and show the setup steps for Playwriter and, optionally, Playwright MCP. The agent skill says when to read with `agent-pane page` and when to act with a browser-control tool. Agent Pane installs neither tool.
- `agent-pane --skill` prints the installed Agent Pane skill, and the side panel's **Teach agent** button, beside Send tab, asks the agent in the selected pane tab to run it and follow what it prints.

### Fixed

- Copy and paste in a pane tab follow the platform's terminals: Cmd+C and Cmd+V on macOS; Ctrl+C (with a selection), Ctrl+V and Ctrl+Shift+C/V on Windows; Ctrl+Shift+C/V on Linux. Ctrl+Shift+C no longer opens the browser's element inspector, and Ctrl+V pastes on Windows instead of sending ^V.

## [0.4.1] - 2026-11-20

### Fixed

- The macOS binaries are signed and notarized again. In v0.4.0 the signing step found no darwin build and skipped them.

### Added

- A privacy policy, [PRIVACY.md](PRIVACY.md).

## [0.4.0] - 2026-11-20

### Added

- Windows x86_64 support for Chrome, Edge, Chromium and Brave, installed with `install.ps1`. Page reads are not available on Windows yet; Send tab works.
- Durable (preview) terminal backend, off by default: pane tabs run in a private, bundled copy of herdr-core and keep running when Chrome quits, the extension reloads or Agent Pane updates.
- Agent status marks in the tab strip for Durable pane tabs, reported with `agent-pane status`.
- Helper agents in Durable pane tabs: `agent-pane run`, `send`, `wait`, `read` and `ls`.
- `agent-pane doctor` checks the bundled herdr-core against its pinned checksums and licenses.

### Changed

- The bundled herdr-core starts outside the browser where it can, so pane tabs do not inherit the browser's process properties, such as macOS's quarantine mark: on macOS through the LaunchAgent, and on Linux in a systemd user scope when the user's systemd is reachable. Without the LaunchAgent or a reachable systemd, it starts from the browser as before.

### Known issues

- The macOS binaries in this release are not signed or notarized.

[Unreleased]: https://github.com/asakin/agent-pane/compare/v0.4.2...HEAD
[0.4.2]: https://github.com/asakin/agent-pane/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/asakin/agent-pane/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/asakin/agent-pane/compare/v0.3.0...v0.4.0
