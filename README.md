<p align="center">
  <img src="media/agent-pane-logo.png" width="160" alt="Agent Pane logo">
</p>

<h1 align="center">Agent Pane</h1>
<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://github.com/asakin/agent-pane/actions/workflows/ci.yml"><img src="https://github.com/asakin/agent-pane/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
</p>

<p align="center">
Your coding agents, in Chrome's side panel.
</p>

Agent Pane puts a real terminal in Chrome's side panel and starts the coding agents you already use in it: Claude Code, Codex, Pi, OpenCode, Goose, or anything else on your `PATH`. They run on your computer, with your tools and your files, in the same window as the page you are working on. When you ask an agent about that page, it can read it, with your permission.

> **Experimental.** Agents in Agent Pane run commands on your computer with your user account. Read [Security and privacy](#security-and-privacy) before using it.

## Features

- **Your agents, one click away.** **+** starts any coding agent found on your `PATH`, or a plain shell, in a new pane tab.
- **Agents that see the page.** Ask about the page you are on, and the agent reads it: the selection, the text, or the whole page as Markdown. You approve each pane tab before it reads anything.
- **Send tab.** Paste the current page into the prompt as Markdown, and edit it before sending.
- **Pane tabs that last.** Your agents keep running when Chrome quits or Agent Pane updates, and come back, in order, when Chrome starts again.
- **Split view.** Watch two pane tabs at once, one above the other.
- **Status at a glance.** The tab strip shows when an agent is working, done, or waiting for you.
- **Helpers.** An agent can start other agents, give them work and wait for their results.
- **Blocked domains.** Name the sites Agent Pane must never read.
- **Themes.** Light and dark terminal themes, including Catppuccin, Dracula, Gruvbox and Tomorrow.

## Requirements

- macOS, Linux, or Windows on x86_64
- Chrome, or another Chromium browser: Brave, Edge, Vivaldi, Chromium or Helium (on Windows: Chrome, Edge, Chromium or Brave)
- The coding agents you want to use, installed and on your `PATH`

On Windows, agents cannot read the page; **Send tab** works. See [Install on Windows](docs/windows.md).

## Install

On macOS and Linux:

```sh
curl -fsSL https://github.com/asakin/agent-pane/releases/latest/download/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://github.com/asakin/agent-pane/releases/latest/download/install.ps1 | iex
```

Then add the extension to your browser:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose `~/.local/share/agent-pane/extensions/chrome` (on Windows, `%LOCALAPPDATA%\agent-pane\extensions\chrome`). On macOS, **Cmd+Shift+.** shows hidden folders in the file dialog.
3. Click the Agent Pane icon in the toolbar to open the side panel.

To update, run the install command again, then click the reload button on the Agent Pane card in `chrome://extensions`. [Install and update](docs/install.md) has the details.

## Getting started

1. Open the side panel. It starts with a shell.
2. Click **+** and pick an agent.
3. Ask it about the page you are on: "summarize this page", "why does this form fail?". The first time it reads a page, the side panel asks you to **Allow this Chrome tab**, **Allow all Chrome tabs for this pane tab**, or **Deny**.
4. Or click **Send tab** to paste the page into the prompt yourself.

The [user guide](docs/usage.md) covers pane tabs, split view, helpers, settings and keyboard shortcuts.

## Security and privacy

Agent Pane is not a sandbox. Shells and agents in it run as you and can do anything you can. An agent reads a page only after you allow it, never Chrome's own pages, and never a domain you blocked.

Agent Pane has no server, account, analytics or telemetry; see the [privacy policy](PRIVACY.md). [How Agent Pane works](docs/how-it-works.md) describes its security model. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## Build from source

You need Go (the version in `go.mod`) and Node.

```sh
git clone https://github.com/asakin/agent-pane.git
cd agent-pane
scripts/dev-install.sh
```

This builds the program and the extension and installs them like a release. Load the extension from `extension/dist/chrome-mv3` with **Load unpacked**; after a change, run `npm --prefix extension run build` and reload it. [CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

## Credits and license

Agent Pane started as a fork of [Agent Terminal](https://github.com/rishiskhare/agent-terminal) by Rishi Khare, itself based on [Tweety](https://github.com/pomdtr/tweety) by Achille Lacoin. Thank you to both projects and their contributors; their history and copyright notices are kept here.

Agent Pane is released under the [MIT License](LICENSE). It bundles [herdr-core](https://github.com/herdrdev/herdr-core) (Apache License 2.0) and other components listed in the [third-party notices](THIRD_PARTY_NOTICES.md).
