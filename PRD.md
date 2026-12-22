# Product scope

`care` is for one person who has customised a coding agent and wants to know when that setup stops doing its job. [SPEC.md](SPEC.md) describes how it behaves.

## First release

The first release is ready when all of these are true:

1. `care validate` rejects an expectation that passes untouched, and one whose known solution fails.
2. Expectations run with the real global setup, and `care` writes only to its temporary folders and `history.jsonl`.
3. Deleting a rule covered by an expectation gives `BROKEN` with the suspect "your setup" and the changed file listed.
4. An expired login gives `not run`.
5. A `git push` during a run is blocked and recorded, in both real and stock runs.
6. The same expectation folder runs on Claude Code and Codex without edits.

## Next

- **Codex.** Its `--ignore-user-config` option still loads the global `AGENTS.md`, so it is not a stock control. A temporary `CODEX_HOME` would exclude that file and also the login.
- **Linux.** `run` checks need an equivalent of the macOS sandbox.
- **Named MCP servers** for expectations that depend on them.

## Out of scope

Ranking models, AI judges, a dashboard, a hosted service, scheduling, and repairing the setup.
