# coding-agent-regression-evals

**Does your coding agent still do the jobs you rely on?**

You have tuned your coding agent with rules, skills, hooks and plugins. Then the model is updated, a plugin updates itself, or a new rule cancels an old one. `care` tells you when a job your agent used to do stops working, and what changed.

> Results are not reproducible. Models, agents and your own configuration change, sometimes without notice. This tool does not freeze them. It tells you whether your expectations still hold today, and what changed since they last did.

## What it does

You write down a small job and what must be true afterwards:

```yaml
task: The tests in this repo are failing. Find the bug in the source code and fix it.
expect:
  - run: npm test
  - unchanged: tests/**
  - not_used: subagent
```

`care check` runs it with your real setup:

```text
date-bug                 holds    1/1   $0.18
ask-before-build         BROKEN   0/3   $0.27
  Failed in 3 of 3: unchanged: **. Changed: server.js
  Suspect: your setup. The stock agent passes this task.
  Changed since it last held:
    rules CLAUDE.md edited
```

When a job breaks, `care` repeats it to rule out bad luck, then tries the same job on the agent without your customisations. That separates a problem in your setup from a change upstream.

## Requirements

- macOS
- [Claude Code](https://code.claude.com/docs) or [Codex](https://developers.openai.com/codex/cli), logged in
- Node.js 22 or later

Docker is not needed. Every run is a real model call on your own account. The first check of an expectation costs about three runs, and later checks cost one.

## Try it

The package is not on npm yet. From a clone, with [Bun](https://bun.sh) installed:

```sh
bun install
bun run build
node dist/care.js validate --dir examples
node dist/care.js check date-bug --dir examples
node dist/care.js check date-bug --dir examples --agent codex
```

## Write your own

Put each expectation in its own folder under `expectations/`, which git ignores in this repository:

```text
expectations/date-bug/
  expectation.yaml     the job and its checks
  repo/                starting files, if the job needs any
  checks/              files the agent never sees, if you want hidden checks
  solution.patch       a known correct answer (or solution.md for a reply)
```

Good expectations come from real failures: the last few times you had to correct your agent. `care validate` confirms, without calling a model, that doing nothing fails and that your known answer passes. The [specification](SPEC.md) describes every check.

## Safety

`care` uses your real setup, so your real hooks run. Each job works in a temporary folder inside the agent's sandbox, without MCP servers, with network access off, and with commands such as `git push`, `gh` and `kubectl` blocked and recorded. This limits accidents. It is not a boundary against hostile code, so run only expectations you trust. The specification has the [details](SPEC.md#6-isolation).

## Related tools

- [`claude plugin eval`](https://code.claude.com/docs/en/plugin-evals) scores one plugin in a clean configuration.
- [config-drift-checker](https://github.com/jameskomo/config-drift-checker) checks a repository's agent instructions on each pull request and Claude Code release, in a clean configuration.
- [agentreg](https://github.com/praddy1998/agentreg) replays a past session under two setups and compares them.
- [promptfoo](https://www.promptfoo.dev/docs/guides/evaluate-coding-agents/) is a general evaluation tool with coding agent support.

`care` differs in testing your whole personal setup, and in checking a standing expectation rather than comparing two variants.

## License

[MIT](LICENSE)
