# 2. Protection outside the agent's own hooks

Accepted, 22 December 2026.

## Context

These results were observed by hand with Claude Code 2.1.354 on macOS 27.2.1, once each:

- `--safe-mode`, used for stock runs, switched off a hook written to block `git push`, and the agent attempted the push. The test repository had no remote.
- A `git` wrapper placed first on `PATH` blocked the push in both real and stock runs.
- The agent's sandbox blocked a web request and a write to the home folder in both modes.
- In the accept-edits permission mode, a plugin could not read its own rules file until read access was granted.

## Decision

`care` relies on `PATH` wrappers and the agent's sandbox, and grants read access to the setup's own files. Commands in `run` checks have a sandbox of their own, because they can execute code written by the agent: `sandbox-exec` on macOS and `bubblewrap` on Linux, which Claude Code and Codex also use there.

## Consequences

A command called by its full path avoids the wrappers, which leaves the sandbox as the remaining layer. Apple marks `sandbox-exec` as deprecated, so it may need a replacement. On Linux, `bubblewrap` has to be installed, and some Ubuntu versions do not let it start by default.
