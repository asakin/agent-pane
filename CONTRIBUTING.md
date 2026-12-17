# Contributing to Agent Pane

Bug reports, documentation improvements, and focused pull requests are welcome. For larger changes, open an issue first so we can agree on the intended behavior and scope.

Substantial product or architecture proposals may also start as an RFC following [`docs/rfcs/`](docs/rfcs/README.md). RFCs are useful for changes to core architecture, protocols, trust boundaries, installer/distribution behavior, or product concepts that other work will build on. They are not required for ordinary issues or pull requests.

Use [GitHub Issues](https://github.com/asakin/agent-pane/issues) for bugs and feature proposals. Include your OS, Chrome version, Agent Pane version or commit, steps to reproduce, and what you expected. Remove credentials, private page content, and terminal secrets from logs. Report security problems privately as described in [SECURITY.md](SECURITY.md).

To develop locally, follow [Build from source](README.md#build-from-source). The required Go version is in `go.mod`. Run the [checks](#checks) before submitting a pull request.

`scripts/dev-install.sh` builds the program and the extension, lays them out like a release archive, and installs them with the same `scripts/place.sh` a release uses. npm fetches the extension's dependencies, and the pinned herdr-core build from `scripts/herdr-core.lock` is downloaded once into `bin/herdr-core/`. The program reports version `dev`, which passes the side panel's version check, and `agent-pane doctor --fix` repairs from this build. Running the release installer goes back to a release.

Load the extension from `extension/dist/chrome-mv3` rather than the installed copy, so a rebuild needs no install: after a change, run `npm --prefix extension run build`, click the reload button on the Agent Pane card in `chrome://extensions`, and close and reopen the side panel. Changes to the Go program, `agents/` or `skills/` need `scripts/dev-install.sh` again. On macOS that restarts the LaunchAgent, which ends the shells open in pane tabs.


Keep each pull request focused, explain the behavior it changes, and describe what you tested. Add regression coverage for behavioral changes. You can also carry it through its [Tessl review](#tessl-review).

Use the [shared terminology](#terminology) in issues, pull requests, and documentation: distinguish pane tabs, Chrome tabs, coding agents, and PTY sessions.

Contributions are provided under the repository's [MIT License](LICENSE). Preserve existing copyright notices and attribution. Everyone participating is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Checks

Run these from the repository root before you push. They match what CI runs.

### Go program

```sh
gofmt -l .
go vet ./...
go test -race ./...
go build ./...
```

When changing `install.sh`, `install.ps1`, `scripts/place.sh`, `scripts/integrations/`, `scripts/shell/`, `scripts/fetch-herdr-core.sh`, `scripts/herdr-core.lock` or `agent-pane doctor`, also run (it downloads the pinned herdr-core once):

```sh
sh scripts/install_test.sh
```

### Extension

```sh
npm --prefix extension ci
npm --prefix extension run compile
npm --prefix extension test
npm --prefix extension run build
```

Every pull request and every push to `main` runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml): extension and Go checks on Ubuntu, Go vet and race tests on macOS and Windows, the installer tests on Ubuntu and macOS, the `install.ps1` tests on Windows, and `goreleaser check` with a snapshot build. To run it manually, open **Actions** → **ci** → **Run workflow**.

## Tessl review

Tessl Reviewer reviews a pull request when it opens and again after each push. Following that review through on your own pull request is optional, and works by hand or with any coding agent.

- **See the findings:** the **Tessl Reviewer** review in the pull request conversation has the summary, including findings that have no line of their own. Each other finding is a thread on the changed line. The **Tessl Reviewer** check shows the result for a commit.
- **Answer each finding:** check it against the code first, because the findings are AI-generated and can be wrong. Then fix it, or reply on its thread to say why it is wrong or why you are leaving it. Resolve a thread once it is settled.
- **Verify the latest commit:** a review covers the commit it names. After a push, wait for the review of the newest commit and rerun the [checks](#checks) before calling the pull request ready.
- **Merging:** a maintainer decides whether to merge or close the pull request.

## Terminology

| Term | Meaning |
| --- | --- |
| **Pane tab** | A terminal tab inside Agent Pane. |
| **Chrome tab** | A browser tab with a web page in it. |
| **Coding agent** | A program such as Claude Code, Codex or Pi running in a pane tab. |
| **Agent definition** | A launcher entry in `agents/<id>/`: a command, its arguments and an icon. |
| **PTY session** | One pseudo-terminal and the process running in it. A pane tab gets a new one when its program ends and the terminal is restarted. |
| **Durable backend**, **Built-in backend** | Names in the code and the RFCs for where a pane tab's terminal runs. Durable is the bundled herdr-core, where the pane tab keeps running when Chrome quits. Built-in is the native host, where it ends with Chrome. Text a user reads says what happens to the pane tab, not the backend's name. |
