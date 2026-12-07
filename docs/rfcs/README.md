# RFCs

An RFC proposes a change that other work builds on: core architecture, protocols, trust boundaries, installer or distribution behavior, or a product concept. Other features and fixes need only an issue that says what to build. See [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Process

1. Open an issue that describes the problem and the change you want.
2. Open a pull request that adds `docs/rfcs/NNNN-short-title.md`, with the next free four-digit number and **Status:** Proposed. The pull request holds only the RFC and its diagrams.
3. Review happens on the pull request. Revise the RFC itself as points are settled, so a reader does not need the comment threads.
4. The maintainer accepts the RFC by setting **Status:** Accepted and merging it, or closes the pull request.
5. Accepted RFCs are built in separate, focused issues and pull requests. The pull request that completes the work sets **Status:** Implemented and adds an `- **Implemented in:** #<pr>` line after the status, listing every pull request that delivered part of it. Later work that builds on an implemented RFC does not change it.

Coding agents can draft an RFC with the [write-rfc skill](../../tessl-factory/skills/write-rfc/SKILL.md), which follows the same shape.

## Template

```markdown
# RFC NNNN: Title

- **Status:** Proposed
- **Issue:** #N
- **Author:** Your name (@handle)

## Summary
## Motivation
## Guide-level explanation
## Reference-level explanation
## Drawbacks
## Rationale and alternatives
## Prior art
## Unresolved questions
## Future possibilities
```

Keep a section short when it has little to say, and write "None" when it does not apply. An optional `## Rollout` can follow Future possibilities.

## Existing RFCs

| RFC | Title | Status |
| --- | --- | --- |
| [0001](0001-herdr-core-backend.md) | Herdr core as Agent Pane's terminal backend | Implemented |
| [0002](0002-windows-support.md) | Windows support | Implemented |
| [0003](0003-browser-control-setup.md) | Browser control setup | Implemented |
| [0004](0004-pane-tab-layout-document.md) | A layout document for Durable pane tabs | Implemented |
| [0005](0005-skill-delivery-in-pane-tabs.md) | Deliver the agent-pane skill to agents in pane tabs | Implemented |
