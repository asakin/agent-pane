# Agent definitions

Each agent definition is a folder. The folder name is the definition's id. See [Terminology](../CONTRIBUTING.md#terminology).

```
agents/<id>/
  agent.json
  icon.svg    # or icon.png if there is no svg
```

`agent.json` is the definition: `name`, `command`, and optional `args` and `pane`. `command` is a name on `PATH`, an absolute path, or a path relative to the folder. A broken or missing `agent.json` is skipped.

`pane` is the agent's pane-tab adapter ([RFC 0005](../docs/rfcs/0005-skill-delivery-in-pane-tabs.md)): how the agent is told, when it starts in a pane tab, that it runs in Agent Pane and should load the skill with `agent-pane --skill`.

| Field | Meaning |
| --- | --- |
| `args` | Arguments added before the definition's `args` and the person's own, in a pane tab only |
| `env` | Variables added in a pane tab only |
| `yield` | Conditions under which the adapter is skipped: `{"env": "<name>"}` holds when that variable is set, `{"toml": "<file>", "key": "<key>"}` when that TOML file sets that key at its top level. `<file>` may use `$NAME`, `${NAME:-default}` and a leading `~/` |

Values may use these placeholders: `{context}`, the path of `~/.local/share/agent-pane/integrations/context.md`; `{contextText}`, its text; `{contextTOML}`, its text as a TOML string; `{contextJSON}`, its path as a JSON string; and `{data}`, Agent Pane's data folder (`~/.local/share/agent-pane`, `%LOCALAPPDATA%\agent-pane` on Windows). The adapter is skipped when the context is not installed.

`agent-pane exec-agent <id> [args...]` runs a definition's command with its adapter. The launcher starts agents with it, and the installer puts a link to `agent-pane` named after the `command` of each enabled definition with a `pane` (and a bare command name) in `~/.local/share/agent-pane/shims/`, which is first on `PATH` in pane tabs only, so a typed command gets the adapter too. On Windows the link is the command without a `.exe`, `.com`, `.bat` or `.cmd` extension, plus `.exe`. `exec-agent` looks a bare command up on `PATH` without the shims folder and without relative entries such as `.`, so a repository's own file never runs in the agent's place. A definition without `pane` runs as it always has.

`enabled.json` is the shipped on/off list. It is not part of an agent folder. An id that is not listed is off. A pull request that only adds a folder stays off until that id is added here. An id in this file with no folder, or a broken `agent.json`, is ignored.

Every release archive carries this tree, and the installer (`scripts/place.sh`) copies it to `~/.local/share/agent-pane/agents/`, replacing that copy when it differs. It does not write `~/.config/agent-pane/agents/`.

A folder in `~/.config/agent-pane/agents/<id>/` replaces the shipped definition for that id. An `enabled.json` in the user directory is ignored. On and off for a person is `~/.config/agent-pane/config.json`:

```json
{
  "agents": {
    "goose": { "enabled": false },
    "cursor-agent": { "enabled": true }
  }
}
```

If `config.json` has `agents.<id>.enabled`, that wins. Otherwise the shipped `enabled.json` value is used. If neither mentions the id, it is off.
