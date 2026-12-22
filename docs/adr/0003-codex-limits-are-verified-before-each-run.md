# 3. Codex limits are verified before each run

Accepted, 22 December 2026.

## Context

These results were observed with Codex CLI 0.164.0 on macOS 27.2.1. A scripted stand-in for the model made Codex run a fixed list of commands, so the results do not depend on what a model reports.

- `--ignore-user-config` still loads the global `AGENTS.md`, so it is not a stock control.
- Codex saves its login by writing to the existing file, which follows a link.
- Codex starts commands in a login shell, which rebuilds `PATH` and skipped the blocked commands. `allow_login_shell=false` prevents this.
- A permission profile with a list of allowed domains did not limit anything: a domain outside the list was reachable. With the experimental `network_proxy` feature on, only the listed domain was reachable, also when a command avoided the proxy.
- With the profile used by `care`, commands could not write to the home folder or `/tmp`, read the hidden checks or the login, or reach the network or a local service.
- MCP servers and apps run outside the sandbox. Overriding a server defined by a plugin needs a complete entry of the same kind.

## Decision

Stock runs use a temporary `CODEX_HOME` with a link to the login. Every limit is passed on the command line, where it wins over the user's configuration. Before a run, `care` asks Codex whether MCP servers are off and, when an expectation lists domains, whether `network_proxy` is on. It then tries to break out through `codex sandbox` with the same limits. If any of this fails, the result is `not run`.

The workspace stays trusted. In an untrusted workspace Codex also ignores the repository's own `AGENTS.md`, which people want to test.

## Consequences

A renamed or removed Codex option stops runs with a clear reason. Each run makes a few short extra calls to Codex, which use no tokens. A login kept in the system keychain is not visible to a stock run, so the suspect then comes from the recorded changes alone.
