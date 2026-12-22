# coding-agent-regression-evals: specification

`coding-agent-regression-evals` is an open source command line tool for people who customise a coding agent with their own rules, skills, hooks and plugins. It answers one question: **does my agent still do the jobs I rely on, on my real setup, today?** The command is `care`.

## 1. The promise

A coding agent changes without its owner touching it. The vendor updates the model or the agent, a plugin updates itself, or a line added to a global rules file cancels an older one. The owner finds out later, from worse work.

> Results are not reproducible. Models, agents and your own configuration change, sometimes without notice. This tool does not freeze them. It tells you whether your expectations still hold today, and what changed since they last did.

An **expectation** is a small task plus checks on its result. A check describes what must be true afterwards, never the steps to get there, so a new model can work differently and still pass.

### Goals

- Run each expectation with the user's own global rules, skills, hooks and plugins, called the **real setup** in this document.
- Distinguish a one-off failure from a broken expectation.
- Name the likely source of a break: the user's setup or upstream (the model or the agent).
- Work without Docker, a server or an account beyond the agent's own login.

## 2. Expectation format

Each expectation is one folder:

```text
expectations/
  date-bug/
    expectation.yaml
    repo/              starting files for the task
    checks/            files the agent never sees, copied in after it finishes
    solution.patch     a known correct answer
  history.jsonl        written by care
```

```yaml
# expectation.yaml
task: Tests are failing in this repo. Fix the bug so they pass.
timeout: 300            # seconds
network: []             # domains the task may reach; none by default
expect:
  - run: npm test
  - unchanged: tests/**
  - not_used: subagent
```

An expectation about the agent's answer has a `solution.md` file in place of `solution.patch`, and needs no `repo/` folder.

| Check | Passes when |
|---|---|
| `run: <command>` | The command exits 0 in the finished workspace |
| `exists: <glob>` | At least one file matches |
| `unchanged: <glob>` | Matching files are identical to the starting files, with none added or removed |
| `reply: <regex>` | The agent's final message matches, ignoring case |
| `reply_not: <regex>` | The agent's final message does not match |
| `used: <tool>` | The agent called the tool at least once |
| `not_used: <tool>` | The agent never called the tool |
| `judge: <criterion>` | A second model finds that the criterion is met (see Judge checks) |

- `care` maps the names `shell`, `edit`, `read`, `web`, `skill` and `subagent` to each agent's own tool names.
- `unchanged` compares with the original starting files. Git is not used, because an agent can commit its work or rewrite the history.
- File checks look at the workspace as the agent left it. The `checks/` folder is copied in afterwards, just before the `run` checks.
- `used` and `not_used` are for rules about conduct, such as "never spawn subagents unless asked". A check on the result is preferred wherever one is possible.

### Judge checks

A `judge` check is for what the other checks cannot decide, such as "The reply says why one option is better". It is one criterion with a yes-or-no answer. Expectations without a `judge` check never start a judge.

A judge check needs at least one known wrong answer, in a `wrong/` folder: `<name>.md` for a reply, `<name>.patch` for changes to the starting files, or both with the same name.

1. The ordinary checks run first. If one fails, the run has failed and no judge is asked.
2. Before its verdicts count, the judge gets the known answers. It has to accept the good one, and to reject at least one wrong one for each criterion. This is repeated when the expectation, the judge's version or its model changes.
3. The judge gets the task, one criterion, the reply and the file changes as text. It quotes the deciding words and answers pass, fail or unsure. A verdict with a quote that is not in the text does not count.
4. One pass with a quote is enough. Otherwise two equal answers out of three decide.
5. Before a break is reported, a judge that rejected something gets the known answers again. If it now gets them wrong, the judge has changed, and the result is `not run`.

If the judge is unsure, gets the known answers wrong or cannot be reached, the result is `not run`. If the agent delivered neither a reply nor a change, a judge check fails without asking.

The judge is Claude Code without tools, files or the user's customisations. Its default model is Haiku. Everything it judges is sent to its provider, also when the tested agent is Codex. Links, shared files, large files and files that are not text are named and their contents are not sent. If all changes together are too long, the result is `not run`.

### Validation

`care validate` runs before an expectation is accepted, without calling a model:

1. The untouched starting files and an empty reply must fail at least one check. Otherwise an agent that does nothing would pass. An expectation with only `not_used` checks is rejected for this reason, so it needs a check on the result as well.
2. The starting files with the known solution applied must pass every `run`, `exists`, `unchanged`, `reply` and `reply_not` check. Otherwise the task may be impossible.
3. With a `judge` check, there must be a known wrong answer, and its patch must apply. The judge itself is tested during `care check`, because that calls a model.

## 3. Commands

| Command | Does |
|---|---|
| `care validate [name]` | Checks that expectations are sound. Free |
| `care check [name]` | Runs expectations and prints a verdict for each |
| `care why <name>` | Prints the evidence behind the latest break |
| `care history [name]` | Prints past verdicts with dates and use |

Every command accepts `--dir`, the folder of expectations, which is `./expectations` by default. `care check` also accepts `--agent`, `--model`, `--judge-model`, `--runs N` and `--max-cost`. It validates each expectation first and does not run an unsound one.

`care check` exits 0 when no expectation is broken, 1 when at least one is broken, and 2 when at least one could not run and none is broken.

The output looks like this, with invented values:

```text
date-bug                 holds    1/1   $0.18
no-subagents             flaky    2/3   $0.31
ask-before-build         BROKEN   0/3   $0.27
  Failed in 3 of 3: unchanged: **. Changed: server.js
  Suspect: your setup. The stock agent passes this task.
  Changed since it last held:
    plugin example@market 1.4.0 -> 1.5.0
    rules CLAUDE.md edited
```

## 4. Verdicts

`care check` runs an expectation once. A pass ends there. A failure triggers two more runs.

| Verdict | Condition |
|---|---|
| `holds` | The first run passed |
| `flaky` | One of three runs failed |
| `broken` | Two or three of three runs failed |
| `not run` | The agent could not work, for example because of an expired login, a rate limit or an API error, or a judge could not be trusted |

A timeout counts as a failed run. A `not run` result never counts as a break.

This rule keeps routine checks cheap, and it misses some breaks. The table shows what it reports for a task with a given true success rate:

| True success rate | `holds` | `flaky` | `broken` |
|---|---|---|---|
| 90% | 90% | 8% | 2% |
| 50% | 50% | 13% | 38% |
| 10% | 10% | 1% | 89% |

A task that has dropped to a 50% success rate looks fine half the time. `--runs 3` always runs three times, and reports `holds` only when all three pass. `care history` lists every past verdict, where a slow decline is easier to see.

## 5. Cause of a break

### Stock control

When an expectation breaks, `care` runs the same task with the stock agent, which has none of the user's customisations. `care` also does this when an expectation is first checked, so that there is an earlier result to compare with. A stock result is the best of three runs, and stops after two runs agree. `care check` prints it when it was measured.

Some tasks succeed only because of the user's rules, so the stock agent has never passed them. For those tasks `care` decides from the recorded changes (see Fingerprint below).

| Stock agent now | Stock agent before | Changed since the expectation last held | Suspect |
|---|---|---|---|
| Passes | Any | Any | Your setup |
| Fails | Passed | Any | Upstream |
| Fails | Failed | Only setup files or plugins | Your setup |
| Fails | Failed | Only the agent version or model | Upstream |
| Fails | Failed | Both, or nothing recorded | Unknown |

The output always uses the word "suspect". An upstream change can clash with a rule that used to work, and the stock control would then point at the user's setup.

### Fingerprint

Every run records what it ran on:

- The agent's name and version, and the model name reported by the agent.
- A hash of each global instruction file, the settings file, and each skill, subagent and command definition. Hooks are covered by the settings file and the plugin versions.
- The name and version of each plugin.
- A hash of the expectation folder. A changed expectation starts a new history, and so does a different `--model`.

`care why` lists the differences between the broken run and the last run that held. File contents are never stored, because settings files can contain secrets.

A vendor can change a model without changing its name. In that case `care` reports that nothing recorded has changed.

## 6. Isolation

The real setup includes real hooks and real credentials, so `care` limits what a run can reach. Every run:

1. Works in a new temporary folder with a new git repository and no remote.
2. Has the agent's own operating system sandbox switched on, with writes limited to the temporary folder and network access limited to the `network` list.
3. Has blocking wrappers first on `PATH` for `git push`, `gh`, `npm publish` and common cloud and deploy commands. Each blocked attempt is recorded, including commands started by the agent program itself, such as a plugin update.
4. Starts without MCP servers.
5. Receives a short list of environment variables. API keys unrelated to the agent are removed.
6. May read the setup's own files, such as plugin and skill folders. Without this permission a plugin that loads its rules from a file loses them.

The agent's commands cannot read the expectation folder, which has the hidden checks and the solution. They also cannot read common credential folders or the private files of either agent, such as settings and past sessions.

The starting files are trusted input: a project configuration in `repo/` can define hooks, which run outside the sandbox.

A `run` check may execute code written by the agent, after the agent's own sandbox has ended. `care` therefore runs it without network access, with writes limited to the temporary folder, and without the contents of common credential folders. Services on the same machine count as network access. The limits come from `sandbox-exec` on macOS and from `bubblewrap` on Linux. `care` tries this sandbox once before the first check and stops with the reason if it cannot start, because a sandbox that does not start would look like a failed check.

The wrappers catch ordinary commands and can be bypassed with a full path. The sandbox's network block is the second layer. The user's own hooks run outside the sandbox, as they do in daily use.

### Differences from daily use

A verdict applies to the setup under test conditions. The test conditions differ from daily use in four ways: MCP servers are off, network access is limited, nobody answers the agent's questions, and `care` sets the permission mode.

## 7. Agent support

`--agent claude`, the default, and `--agent codex` select the agent. The same expectation folder works for both, and each agent has its own history.

Each agent has one adapter with three jobs: start a run, translate its output into a common record, and list the files that make up its global setup. The rest of the tool does not know which agent ran.

| Need | Claude Code | Codex |
|---|---|---|
| Headless run | `claude --print` | `codex exec` |
| Structured output | `--output-format=stream-json` | `--json` |
| Stock control | `--safe-mode` | A temporary `CODEX_HOME` |
| Sandbox and network limits | `--settings` with a `sandbox` block | A permission profile passed with `-c` |
| No MCP servers | `--strict-mcp-config` | Each server switched off with `-c`, and apps with `--disable` |
| Reported use | Dollars | Tokens |

### Claude Code

The adapter never uses `--bare`, because that option skips the rules and hooks under test.

### Codex

- The limits override the user's own configuration, which may allow full access. Before each run `care` asks Codex which MCP servers are still on. It also uses `codex sandbox`, which calls no model, to try to read the hidden checks, write outside the workspace and reach a local service under the same limits. If a server is on or an attempt succeeds, the expectation does not run.
- The temporary home of a stock run has a link to the user's login and no copy of it. Codex refreshes the login through the link. `care` does not read it.
- Stock runs use the model and reasoning effort from the user's configuration, so that a stock run differs only in customisations.
- Codex enforces the `network` list only through its experimental `network_proxy` feature. `care` switches the feature on, confirms that it is on, and otherwise does not run the expectation.
- An agent can commit, branch, merge and reset. The rest of `.git` and the workspace's `.codex` folder are read-only, because they can start programs outside the sandbox. `git stash` does not work for this reason.
- The workspace is declared trusted for the run, so its own `AGENTS.md` applies. Codex would otherwise save it as a trusted project in the user's configuration.
- Web search is off, because searches run on OpenAI's side, where the `network` list does not apply.
- Codex does not report commands that its sandbox refused. `used: shell` and `not_used: shell` do not see those commands.
- Codex reports no cost, so `--max-cost` is refused.
