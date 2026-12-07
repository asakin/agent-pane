# Using Agent Pane

A **pane tab** is a terminal tab in Agent Pane's side panel. A **Chrome tab** is a browser tab with a web page in it.

## Pane tabs

The side panel opens with a shell. **+** starts the agent you used last; its searchable menu lists the enabled agents found on your `PATH`, then **Terminal** for a plain shell. Each pane tab is a separate terminal, and a Chrome window can have several.

- **Reorder** a pane tab by dragging it along the tab strip, or focus it and press Ctrl+Shift+Left or Ctrl+Shift+Right.
- **Rename** a pane tab by double-clicking it or pressing F2 on it. Enter saves and Escape cancels. A renamed pane tab keeps its name while its program changes the terminal title; an empty name brings the title back.
- **Close** a pane tab with its close button. That ends the program in it.
- Hiding the side panel keeps pane tabs running.

When the pane tabs do not fit, they narrow, then the strip scrolls sideways, and the ⌄ button after the strip lists every pane tab.

### Split view

The **Split horizontally** button shows two pane tabs at once, one above the other, each with its own tab bar. Choose a tab above either terminal to show it there; choosing the tab already visible in the other view swaps the two. Click into a view to focus it. Typing, paste, **Send tab**, **Teach agent** and the Chrome tab lock act on the focused view, which is marked at its left edge. The split and the divider position come back with the pane tabs after Chrome restarts, unless either pane tab ends with Chrome. Drag the line between the views, or focus it and press Up, Down, Page Up, Page Down, Home or End, to share the height. The same button returns to a single view, and the other pane tab keeps running.

### When Chrome closes

Pane tabs keep running when their Chrome window closes, Chrome quits or crashes, the extension reloads or Agent Pane updates. Opening the side panel again in the same window shows them again. The strip's **N running** button lists pane tabs whose window is no longer open, grouped by the window they shared, to open in this window or end. **Open all** opens a group in its order, with the same pane tab active.

After a reboot, a pane tab comes back as a shell in its folder.

To have pane tabs end with Chrome instead, set **When Chrome quits** in Options to **End pane tabs**. The footer of such a pane tab reads **Ends when Chrome quits**. A pane tab that cannot be kept running still opens, ends with Chrome, and says why in its terminal.

## The page beside the agent

An agent can read the Chrome tab next to it by running `agent-pane page` with `info`, `selection`, `markdown`, `text` or `dom`. The skill (below) teaches agents to do this when you ask about "this page".

The first time a pane tab reads a page, the side panel asks you: **Allow this Chrome tab**, **Allow all Chrome tabs for this pane tab**, or **Deny**. An Allow lasts until you close the pane tab, or until its Chrome window closes; Deny refuses that one read. A read that needs your answer is denied unless a side panel showing that pane tab is open to ask.

By default a pane tab reads whichever Chrome tab is active in its window. The lock in the status bar pins it to one Chrome tab.

These commands only read. Chrome's own pages, the Chrome Web Store and the PDF viewer are off limits.

**Send tab** pastes the current page into the selected pane tab as Markdown, or another format from its menu, so you can edit it before pressing Enter.

**Blocked domains** in Options lists domains Agent Pane never reads, subdomains included. A block beats any approval, and it applies to Send tab too.

On Windows, agents cannot read the page; Send tab works. See [Install on Windows](windows.md).

## Agent skill

The installer installs a skill that tells coding agents they are in Agent Pane and how to read the page. Copies go into `~/.claude/skills/agent-pane/` (Claude Code) and `~/.agents/skills/agent-pane/` (Codex, Pi, OpenCode, Goose, Cursor). Running the installer again refreshes them; a folder you created there yourself is left alone. To remove the skill, delete those folders.

An agent started in a pane tab, from the launcher or typed in the pane tab's shell, is told that it runs in Agent Pane and to load the skill. Agents started in other terminals are not affected, and Agent Pane does not write into your `AGENTS.md` or `CLAUDE.md` files or into any agent's configuration.

`agent-pane --skill` prints the skill. For an agent that did not load it, the **Teach agent** button beside Send tab asks the agent in the selected pane tab to run that command and follow what it prints.

Every terminal Agent Pane starts has `AGENT_PANE=1` set, so scripts and agents can tell where they are.

## Agent status

The tab strip marks what a pane tab's program reports it is doing: working, waiting for you, done, error or idle. A pane tab out of sight that is waiting for you is also underlined. Agents that report on their own show up without setup. Any program can report with:

```sh
agent-pane status <working|blocked|done|error|idle|clear> [message]
```

`blocked` shows as waiting for you.

## Helpers

A program in a pane tab can start helpers, other agents or commands that run as part of that pane tab:

| Command | Does |
| --- | --- |
| `agent-pane run [--name <name>] <agent or command> [args...]` | Starts a helper |
| `agent-pane send <helper> <message...>` | Gives it work |
| `agent-pane wait <helper>` | Waits until it stops working |
| `agent-pane read <helper>` | Prints its screen |
| `agent-pane ls` | Lists the pane tab's helpers |

Helpers end when the pane tab's program ends. Only that pane tab can address them, and they cannot read the page.

## Browser control

Agent Pane only reads pages. For an agent to click, type and navigate in your browser, it needs a separate browser-control tool. The Agent Pane skill has agents use the one you already have: the one your instructions name, or one the agent offers itself, such as Claude in Chrome in Claude Code. When a tool is installed but not working, the agent helps you fix it. When there is none, the agent recommends [Playwriter](https://github.com/remorses/playwriter) (its `playwriter` CLI and Chrome extension) and offers to help you set it up. [Playwright MCP](https://github.com/microsoft/playwright-mcp) in its `--extension` mode with the Playwright Extension also works, for agents that support MCP.

`agent-pane setup browser`, and the **Browser control** section in Options, report what is installed and the next steps, with buttons that open each extension's Chrome Web Store page. Agent Pane installs none of them. These tools act on any tab you connect to them, outside Agent Pane's approvals and blocked domains.

## Settings

The **Settings** button (⚙) at the right of the tab strip holds the everyday settings, saved as soon as they change: interface size, terminal theme, and whether the agent menu stays alphabetical. **All settings…** opens Options, which also sets:

- the shell and its arguments, and extra environment variables
- the terminal theme, a different theme for dark mode, and the font size, with a preview
- which agents appear in the menu, and the folder they start in
- blocked domains
- whether pane tabs keep running when Chrome quits

Settings are kept in `~/.config/agent-pane/config.json`.

### Your own agents

Each launcher entry is a small folder with a command, its arguments and an icon. To add one, or replace a shipped one, put a folder in `~/.config/agent-pane/agents/`. See [agents/README.md](../agents/README.md) for the format.

## Keyboard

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

Copy, paste and interrupt follow the platform's terminals:

| Platform | Copy | Paste | Interrupt |
| --- | --- | --- | --- |
| macOS | Cmd+C | Cmd+V | Ctrl+C |
| Windows | Ctrl+C with text selected, Ctrl+Shift+C | Ctrl+V, Ctrl+Shift+V | Ctrl+C with nothing selected |
| Linux | Ctrl+Shift+C | Ctrl+Shift+V | Ctrl+C |

On macOS, Cmd+V also attaches a clipboard image in Codex and Claude Code, including when started from a shell pane.

On Windows, copying with Ctrl+C clears the selection, so pressing it again interrupts. When a program such as an agent's full-screen view takes the mouse, hold Option (macOS) or Shift while dragging to select text.

## Checking an install

`agent-pane doctor` checks the installed files and reports each one; `agent-pane doctor --fix` puts the installed release back in place. See [Install and update](install.md).
