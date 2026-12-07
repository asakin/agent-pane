# How Agent Pane works

```mermaid
flowchart LR
  ext["Extension<br/>(side panel)"]
  host["agent-pane host"]
  term["Terminal<br/>(shell, coding agent)"]
  page["Chrome tab"]

  ext <-- "native messaging" --> host
  ext <-- "loopback WebSocket,<br/>one-time token" --> host
  host --> term
  term -- "agent-pane page" --> host
  host -- "approval prompt, page read" --> ext
  ext --> page
```

Chrome starts the `agent-pane` program through native messaging. The program starts your shell in a pseudo-terminal and streams it to the side panel over a loopback WebSocket that only the extension can open. Pane tabs that keep running when Chrome quits, the default, run in the bundled herdr-core instead of in the program Chrome started. On macOS a small LaunchAgent starts the shells, and herdr-core, so they are not tied to Chrome's process group and do not inherit Chrome's quarantine attribute. On Linux herdr-core starts in a systemd user scope of its own (`systemd-run --user --scope`) when the user's systemd is reachable, so it is outside the browser's cgroup. A core already running keeps how it was started until it stops.

A page read goes the other way: the program in the pane tab asks the host over a connection the host gave that terminal, the host knows which pane tab is asking and has the side panel prompt you if needed, and the extension reads the page. That connection is an inherited descriptor (`AGENT_PANE_FD`) or, for commands that did not inherit it, the terminal's own socket (`AGENT_PANE_SOCKET`) in a folder only you can open, which answers only processes started in that terminal and refuses any other. Pane tabs running in herdr-core have only the socket. Approvals live in the host's memory, so restarting Chrome or the host starts every pane tab without one, and closing a Chrome window ends the approvals of the pane tabs it showed that keep running.

## Security

The extension asks for `nativeMessaging`, `scripting`, `tabs`, `sidePanel`, `storage` and access to all sites, with scripting and site access used to read an approved page. Everything on your machine runs as your user: a shell in a pane tab can do what you can do, and any other program running as you can read Chrome's profile, run `agent-pane`, or edit the installed files. Agent Pane is not a sandbox. A browser-control tool such as Playwriter is a separate program with its own Chrome extension: Agent Pane does not install it, and its page-read approvals and blocked domains do not apply to it. Page content goes only to the terminal that asked for it: over its inherited descriptor, or over its page socket, which checks that the connecting process was started in that terminal. On Windows, Send tab can send a page to a terminal. Agent-initiated reads require the page endpoint available on macOS and Linux. Report vulnerabilities privately as described in [SECURITY.md](../SECURITY.md).
