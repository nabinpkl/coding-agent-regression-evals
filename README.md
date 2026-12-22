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

## How it works

![You describe a job. Your agent does it with your real setup in a sandboxed temporary folder. Checks look at the result, and the verdict is holds, flaky or broken. For a break, care compares a run without your customisations and what changed since the job last held, and names a suspect.](docs/how-care-works.svg)

## Install

You need macOS or Linux, Node.js 22 or later, and [Claude Code](https://code.claude.com/docs) or [Codex](https://developers.openai.com/codex/cli), logged in. On Linux, also install `bubblewrap`, which both agents use for their own sandbox. Docker is not needed.

```sh
npm install -g coding-agent-regression-evals
```

## Quick start

An expectation is a folder with two files: the job, and an answer you know is correct.

```sh
mkdir -p expectations/explains-404

cat > expectations/explains-404/expectation.yaml <<'EOF'
task: What does HTTP status 404 mean?
expect:
  - reply: not found|cannot find|could not find
  - not_used: subagent
EOF

echo "The server could not find the page you asked for." > expectations/explains-404/solution.md

care validate
care check
```

`care validate` confirms, without calling a model, that doing nothing fails and that your known answer passes. `care check` then runs the job with your real setup. Add `--agent codex` to use Codex.

Every check is a real model call on your own account. The first check of an expectation runs about three times, because `care` also measures the agent without your customisations. Later checks run once.

## Write your own

Good expectations come from real failures: the last few times you had to correct your agent. A job that works on files looks like this:

```text
expectations/date-bug/
  expectation.yaml     the job and its checks
  repo/                starting files
  checks/              files the agent never sees, if you want hidden checks
  solution.patch       a known correct answer
```

The [examples](examples) folder has a complete one, and the [specification](SPEC.md) describes every check and command. When something breaks, `care why <name>` shows the evidence.

Some things no command or pattern can check. For those, a second model can judge one criterion:

```yaml
expect:
  - judge: The reply says why one specific option is the better choice here.
```

You also add a known wrong answer. The judge has to tell it from the good one before its verdicts count, and again before a break is reported. It is optional, runs on Claude Haiku by default, and costs a fraction of a cent per answer. What it judges is sent to Anthropic, also when you test Codex. The `explains-its-choice` example shows the files.

The first check also tells you whether the agent passes without your customisations. If it does, the expectation still catches upstream changes, and it does not show that your own rules work.

## Safety

`care` uses your real setup, so your real hooks run. Each job works in a temporary folder inside the agent's sandbox, without MCP servers, with network access off, and with commands such as `git push`, `gh` and `kubectl` blocked and recorded. This limits accidents. It is not a boundary against hostile code, so run only expectations you trust. The specification has the [details](SPEC.md#6-isolation).

## Limits

- On Linux, the sandboxes are tested automatically. Whole runs with a real agent have so far been tried only on macOS.
- Windows is not supported.
- One run is cheap and can miss a job that only sometimes fails. `--runs 3` is stricter.
- MCP servers are off during a run, so jobs that depend on them cannot be checked.
- Codex reports tokens and no cost.

## Related tools

- [`claude plugin eval`](https://code.claude.com/docs/en/plugin-evals) scores one plugin in a clean configuration.
- [config-drift-checker](https://github.com/jameskomo/config-drift-checker) checks a repository's agent instructions on each pull request and Claude Code release, in a clean configuration.
- [agentreg](https://github.com/praddy1998/agentreg) replays a past session under two setups and compares them.
- [promptfoo](https://www.promptfoo.dev/docs/guides/evaluate-coding-agents/) is a general evaluation tool with coding agent support.

`care` differs in testing your whole personal setup, and in checking a standing expectation rather than comparing two variants.

## Contributing

`just check` runs the types, lint and tests. It calls no model. [AGENTS.md](AGENTS.md) has the conventions, for people and agents alike. Please report security problems [privately](SECURITY.md).

## License

[MIT](LICENSE)
