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

Agent Pane puts a real terminal in Chrome's side panel and starts the coding agents you already use in it: Claude Code, Codex, Pi, OpenCode, Goose, or anything else on your `PATH`. Unlike a vendor's chat app, it is your agents, your tools and your files, running on your machine, in the same window as the page you are working on. When you ask an agent about the page beside it, it can read that page, with your permission.

Runs on macOS, Linux and Windows (x86_64) with Chrome and other Chromium browsers (Brave, Edge, Vivaldi, Chromium). On Windows, Vivaldi and Helium are not registered yet, and agents cannot read the page yet; see [Windows](docs/windows.md).

> **Experimental.** Agents run shell commands on your machine with your user account. Read [Security](#security) before using it.

## Install

Build from source until the first release is published here. Once release assets are available, the installer sets up the extension and its local terminal host. See [Build from source](#build-from-source), [Install and update](docs/install.md), or [Install on Windows](docs/windows.md).

## Using it

**Pane tabs.** The side panel opens with a shell. `+` starts the agent you used last; its searchable menu lists the enabled agents found on your `PATH`, then Terminal. Each pane tab is a separate terminal, and a Chrome window can have several. Drag a pane tab along the strip to move it, or focus it and press Ctrl+Shift+Left or Ctrl+Shift+Right. Double-click a pane tab, or press F2 on it, to rename it: Enter saves and Escape cancels. A renamed pane tab keeps its name while its program changes the terminal title, and an empty name brings the title back. Hiding the side panel keeps them running. The **Split horizontally** button (between the font size buttons and Settings) opens the adjacent tab in a second view. With only one tab, choose an agent or Terminal from the launcher. Each view has its own tab bar. Choose a tab above either terminal to show it there. Choosing the tab already visible in the other view swaps the two. Both terminals keep running and drawing; the focused one is marked at its left edge, and typing, paste, **Send tab**, **Teach agent** and the Chrome tab lock act on it. Click into a view to focus it. Drag the line between the views, or focus it and press Up, Down, Page Up, Page Down, Home or End, to share the height. The same button returns to a single view of the focused pane tab, and the other keeps running. Closing a visible tab fills its place with another open tab when available. Pane tabs run on the Durable terminal backend by default: they keep running when Chrome quits, the extension reloads or Agent Pane updates, and after Chrome starts again the **N running** list offers each window's pane tabs as a group. **Terminal backend** in Options can pick Built-in instead, whose pane tabs end when Chrome quits.

**The page beside the agent.** An agent can read the Chrome tab next to it by running `agent-pane page` with `info`, `selection`, `markdown`, `text` or `dom`. The first time a pane tab does this, the side panel asks you: **Allow this Chrome tab**, **Allow all Chrome tabs for this pane tab**, or **Deny**. An Allow holds until you close the pane tab; Deny refuses that one read. By default a pane tab reads whichever Chrome tab is active in its window; the lock in the status bar pins it to one. A Durable pane tab taken back or opened again in the same Chrome run keeps its lock; after Chrome restarts, it starts unlocked and reads the active Chrome tab again. These commands only read, and Chrome keeps its own pages, the Web Store and the PDF viewer off limits.

**Send tab.** The **Send tab** button pastes the current page into the selected pane tab as Markdown, or another format from its menu, so you can edit it before pressing Enter.

**Blocked domains.** Options has a list of domains Agent Pane never reads, subdomains included. A block beats any approval, and it applies to Send tab too.

**Browser control.** Agent Pane only reads pages. For an agent to click, type and navigate in your Chrome, set up a separate browser-control tool: [Playwriter](https://github.com/remorses/playwriter) (its `playwriter` CLI and Chrome extension), and optionally [Playwright MCP](https://github.com/microsoft/playwright-mcp) in its `--extension` mode with the Playwright Extension, for agents that support MCP. `agent-pane setup browser` reports what is installed (Node and npm, the Playwriter CLI) and the next steps, and the **Browser control** section in Options shows the same report with buttons that open each extension's Chrome Web Store page. Agent Pane installs none of them. Using one is your choice and your responsibility: these tools act on any tab you connect to them, outside Agent Pane's page-read approvals and blocked domains.

**Settings.** The **Settings** button (⚙) at the right of the side panel's tab strip holds the everyday settings, saved as soon as they change: the interface size, terminal color theme, and whether the agent menu stays alphabetical. Its **All settings…** opens Options, where Appearance previews terminal colors and font size before saving. Options also sets the shell and its arguments, the terminal color theme from every bundled theme, a different theme for dark mode, font size, extra environment variables, which agents appear in the menu, and the folder agents start in. **Terminal backend** picks where new pane tabs run: Durable (the default), which runs them in the terminal runtime bundled with Agent Pane, or Built-in. Durable pane tabs keep running when their Chrome window closes, Chrome quits, the extension reloads or the host restarts: a side panel opened again in the same window shows them again, and the strip's **N running** button lists the ones whose Chrome window is no longer open, to open in this window or end. Pane tabs that shared a window are listed together, in their order, with **Open all** to open them at once with the same one active; after Chrome quits, crashes or is killed, every window offers each of them until one window opens it. A pane tab stays with its window while that window is open, even with its side panel closed. Closing a pane tab with its close button still ends it. When a window closes, its pane tabs' page-read approvals end, and a pane tab taken back after a host restart starts with none; the host keeps a private record of them in `~/.local/share/agent-pane/state/panes.json` (approvals are never written there), and their arrangement in a document named `agent-pane` in the bundled core, which any client of that core can read (it holds no secret ids). After a reboot a Durable pane tab comes back as a shell in its folder. Programs reach the page only through `AGENT_PANE_SOCKET` (no `AGENT_PANE_FD`), and only while the host and the extension are running. Reads an approval already covers keep working with every side panel closed; a read that needs a new approval is denied until a side panel showing that pane tab is open to ask. If Durable cannot start a pane tab, it runs in Built-in and the terminal says why. A Durable pane tab shows a mark in the tab strip when its program reports what it is doing: working, waiting for you (a pane tab out of sight that is waiting also gets underlined), done, error or idle. Programs report with `agent-pane status <state> [message]`, where `<state>` is `working`, `blocked` (shown as waiting for you), `done`, `error`, `idle` or `clear`; agents that report on their own show up without it. A program in a Durable pane tab can also start helpers, other agents or commands that run as part of that pane tab: `agent-pane run [--name <name>] <agent|command> [args...]` starts one, `agent-pane send`, `agent-pane wait` and `agent-pane read` give it work, wait until it stops working and print its screen, and `agent-pane ls` lists them. Helpers end when the pane tab's program ends, only that pane tab can address them, and they cannot read the page. Agent definitions are small folders described in [agents/README.md](agents/README.md); drop your own into `~/.config/agent-pane/agents/` to add or replace one.

### Agent skill

The installer also installs a skill that tells coding agents they are inside Agent Pane and what `agent-pane page` offers. It goes into `~/.local/share/agent-pane/skills/agent-pane/`, with copies in `~/.claude/skills/agent-pane/` (Claude Code) and `~/.agents/skills/agent-pane/` (Codex, Pi, OpenCode, Goose, Cursor). Running the installer again refreshes those copies; a folder you created there yourself is left alone. To remove the skill, delete the folders.

An agent started in a pane tab, from the launcher or typed in the pane tab's shell, is told when it starts that it runs in Agent Pane and should run `agent-pane --skill` before answering about the page beside it ([RFC 0005](docs/rfcs/0005-skill-delivery-in-pane-tabs.md)). Each shipped agent definition has a `pane` adapter that says how its agent is given that context (Claude Code and Pi through `--append-system-prompt`, Codex through `-c developer_instructions=`, OpenCode through `OPENCODE_CONFIG_CONTENT`, Goose through `GOOSE_MOIM_MESSAGE_FILE`, Cursor through a `--plugin-dir` rule), and `agent-pane exec-agent` applies it. The launcher starts agents through it, and in a pane tab `~/.local/share/agent-pane/shims` is first on `PATH`, so `command -v claude` names a link to `agent-pane` there that runs your own `claude`, the first one on `PATH` after the shims folder, with the adapter's arguments before yours. To keep that folder first after your shell's startup files, pane tabs start zsh, bash and fish through a short Agent Pane startup file (in `~/.local/share/agent-pane/shell/`) that runs your own files as usual. Codex's adapter steps aside when your `config.toml` sets `developer_instructions`, and OpenCode's and Goose's when you set their variable yourself. An agent run in another terminal, or by an absolute path, is not affected. Agent Pane does not write into your `AGENTS.md` or `CLAUDE.md` files or into any agent's config.

`agent-pane --skill` prints the installed skill. The side panel's **Teach agent** button, beside Send tab, types `Run agent-pane --skill and follow what it prints for the rest of this session.` into the selected pane tab and presses Enter, for an agent that did not load the skill on its own.

Every terminal Agent Pane starts has `AGENT_PANE=1` set, so scripts and agents can tell where they are. The skill lists the other variables.

### Keyboard

Editing follows VS Code's terminal. On macOS:

| Keys | Does |
| --- | --- |
| Shift+Enter, Cmd+Enter | Newline in agent prompts that support it |
| Cmd+Backspace | Delete to the start of the line |
| Cmd+Left, Cmd+Right | Start or end of the line |
| Option+Left, Option+Right | Move by word |
| Option+Backspace, Option+Delete | Delete the word before or after the cursor |
| Cmd+A, Cmd+K | Select all, clear the screen |
| Page Up/Down, Cmd+Home/End | Scroll by page, to the top or bottom |

On Linux and Windows, Ctrl+Backspace and Ctrl+Delete delete by word and Alt+Left/Right move by word.

Copy, paste and interrupt follow the platform's terminals (Terminal and iTerm2, Windows Terminal, GNOME Terminal):

| Platform | Copy | Paste | Interrupt |
| --- | --- | --- | --- |
| macOS | Cmd+C | Cmd+V | Ctrl+C |
| Windows | Ctrl+C with text selected, Ctrl+Shift+C | Ctrl+V, Ctrl+Shift+V | Ctrl+C with nothing selected |
| Linux | Ctrl+Shift+C | Ctrl+Shift+V | Ctrl+C |

On Windows, copying with Ctrl+C clears the selection, so pressing it again interrupts. VS Code's terminal differs on Linux, where Ctrl+C copies when text is selected and Ctrl+V pastes; here, as in GNOME Terminal, they reach the program. Copy works on text selected in the terminal; when a program such as an agent's full-screen view takes the mouse, hold Option (macOS) or Shift while dragging to select.

## Security

Terminals run with your user account’s permissions. See [How Agent Pane works](docs/how-it-works.md), the [security model](docs/how-it-works.md#security), and the [privacy policy](PRIVACY.md).

## Design proposals and plans

Larger changes are designed as RFCs in [docs/rfcs](docs/rfcs/), such as [RFC 0001](docs/rfcs/0001-herdr-core-backend.md), the design behind Durable pane tabs and helper agents. The work is tracked in the [issues](https://github.com/asakin/agent-pane/issues).

## Build from source

Go (version in `go.mod`) and Node are needed.

```sh
git clone https://github.com/asakin/agent-pane.git
cd agent-pane
scripts/dev-install.sh
```

`scripts/dev-install.sh` builds the program and the extension, lays them out like a release archive, and installs them with the same `place.sh` a release uses. It downloads nothing of Agent Pane; npm fetches the extension's dependencies, and the pinned herdr-core build from `scripts/herdr-core.lock` is downloaded once into `bin/herdr-core/`. The program reports version `dev`, which passes the side panel's version check, and `agent-pane doctor --fix` repairs from this build. Running the install command from [Install](#install) goes back to a release.

For the extension, load the build output instead of the installed copy, so a rebuild needs no install:

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose `extension/dist/chrome-mv3` from the checkout
2. After a change, run `npm --prefix extension run build` and click the reload button on the Agent Pane card; close and reopen the side panel

Changes to the Go program, `agents/` or `skills/` need `scripts/dev-install.sh` again. On macOS that restarts the LaunchAgent, which ends the shells open in pane tabs.

### Checks

Every pull request and every push to `main` runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml): extension and Go checks on Ubuntu, Go vet and race tests on macOS and Windows, the installer tests on Ubuntu and macOS, the `install.ps1` tests on Windows, and `goreleaser check` with a snapshot build. To run the suite manually, open **Actions** → **ci** → **Run workflow**. Local commands are in [AGENTS.md](AGENTS.md#commands).

## Contributing

Bug reports and focused pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the process and the checks to run, [AGENTS.md](AGENTS.md) for development notes, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community expectations.

## Terminology

| Term | Meaning |
| --- | --- |
| **Pane tab** | A terminal tab inside Agent Pane. |
| **Chrome tab** | A browser tab with a web page in it. |
| **Coding agent** | A program such as Claude Code, Codex or Pi running in a pane tab. |
| **Agent definition** | A launcher entry in `agents/<id>/`: a command, its arguments and an icon. |
| **PTY session** | One pseudo-terminal and the process running in it. A pane tab gets a new one when its program ends and the terminal is restarted. |

## Origins and license

Agent Pane started as a fork of [Agent Terminal](https://github.com/rishiskhare/agent-terminal) by Rishi Khare, itself based on [Tweety](https://github.com/pomdtr/tweety) by Achille Lacoin, and is now developed independently with a different focus. Thank you to both projects and their contributors. The Git history and copyright notices are preserved; earlier discussions remain in the [archived fork](https://github.com/asakin/agent-terminal).

Agent Pane uses the [MIT License](LICENSE). Bundled components have their own [third-party notices](THIRD_PARTY_NOTICES.md).

Release archives also carry a pinned build of [herdr-core](https://github.com/herdrdev/herdr-core) (`libexec/hc`), which is distributed under the Apache License 2.0. Its `LICENSE` and the third-party notices `hc --licenses` prints are in the archive's `licenses/herdr-core/` folder and are installed in `~/.local/share/agent-pane/licenses/herdr-core/`. The pinned version and its checksums are in [`scripts/herdr-core.lock`](scripts/herdr-core.lock).
