# Changelog

Notable changes to Agent Pane, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.5.0] - Unreleased

### Fixed

- Restore horizontal splits and their divider positions with Durable pane tabs.
- On macOS, Cmd+C uses the terminal’s native copy event, and Cmd+V forwards image pastes to programs started from a shell pane.

### Added

- On macOS, Cmd+V pastes clipboard images into Codex and Claude Code pane tabs.
- A real terminal in Chrome's side panel that starts the coding agents on your `PATH` (Claude Code, Codex, Pi, OpenCode, Goose, or your own agent definitions) or a shell, with pane tabs for each Chrome window.
- Agents read the Chrome tab beside them with `agent-pane page`, once you allow it. **Send tab** pastes the page into the prompt as Markdown. Blocked domains are never read.
- Durable pane tabs run in the bundled herdr-core and keep running when Chrome quits or crashes, the extension reloads or Agent Pane updates. After Chrome starts again, each window's pane tabs come back as a group, in their order and with their names.
- A horizontal split view, reordering and renaming pane tabs, agent icons in the tab strip, light and dark terminal themes, and Compact and Comfortable interface sizes.
- Agent status marks in the tab strip, reported with `agent-pane status`, and helper agents started and directed with `agent-pane run`, `send`, `wait`, `read` and `ls`.
- The Agent Pane skill, offered to agents started in a pane tab, printed by `agent-pane --skill`, and taught on demand with **Teach agent**.
- `agent-pane setup browser` and the **Browser control** section in Options, which report what a browser-control tool such as Playwriter needs.
- The extension in the Chrome Web Store. Installers for the program on macOS, Linux and Windows x86_64 (Windows without page reads), signed and notarized macOS binaries, and `agent-pane doctor` to check and repair an install.

[0.5.0]: https://github.com/asakin/agent-pane/releases/tag/v0.5.0
