#!/usr/bin/env node
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import type { AgentAdapter } from "@/agents/agent-adapter";
import { claudeCode } from "@/agents/claude-code";
import { codex } from "@/agents/codex";
import type { Judge } from "@/judge";
import { claudeJudge } from "@/judges/claude-judge";
import { checkExpectation } from "@/check-expectation";
import { SandboxUnavailableError } from "@/confined-command";
import { ExpectationError, loadExpectations } from "@/expectation";
import { appendHistory, readHistory } from "@/history";
import { formatDetails, formatHistoryLine, formatVerdictLine, formatWhy } from "@/report";
import { findExpectationProblems } from "@/validate-expectation";

const USAGE = `care: does your coding agent still do the jobs you rely on?

  care validate [name]   Check that expectations are sound. Calls no model.
  care check [name]      Run expectations with your real setup.
  care why <name>        Show the evidence behind the latest break.
  care history [name]    Show past verdicts.

Options
  --dir <folder>         Folder of expectations (default: ./expectations)
  --agent <agent>        claude or codex (default: claude)
  --model <model>        Model for the agent (default: the one your setup uses)
  --judge-model <model>  Model for judge checks, which Claude Code answers (default: haiku)
  --runs <n>             Always run this many times (default: 1, or 3 after a failure)
  --max-cost <usd>       Start no further expectation once this much is spent (claude only)

Exit codes: 0 nothing broken, 1 something is broken, 2 something could not run.`;

class UsageError extends Error {}

const AGENTS: readonly AgentAdapter[] = [claudeCode, codex];

async function main(): Promise<number> {
  const { values, positionals } = readArguments();
  const [command, name, ...extra] = positionals;
  if (values.help === true || command === undefined) {
    console.log(USAGE);
    return command === undefined && values.help !== true ? 2 : 0;
  }
  if (extra.length > 0) throw new UsageError(`Unexpected argument "${extra[0]}".`);
  const root = resolve(values.dir ?? "expectations");

  switch (command) {
    case "validate":
      return validate(root, name);
    case "check":
      return check(root, name, {
        agent: readAgent(values.agent),
        model: values.model,
        judge: claudeJudge(values["judge-model"]),
        runs: readPositive("--runs", values.runs, true),
        maxCost: readPositive("--max-cost", values["max-cost"], false),
      });
    case "why": {
      if (name === undefined) throw new UsageError("care why needs the name of an expectation.");
      const latest = readHistory(root).findLast((record) => record.expectation === name && record.verdict === "broken");
      console.log(latest ? formatWhy(latest).join("\n") : `${name} has no recorded break.`);
      return 0;
    }
    case "history": {
      const records = readHistory(root).filter((record) => name === undefined || record.expectation === name);
      console.log(records.length === 0 ? "No history yet." : records.map(formatHistoryLine).join("\n"));
      return 0;
    }
    default:
      throw new UsageError(`Unknown command "${command}".`);
  }
}

function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        dir: { type: "string" },
        agent: { type: "string" },
        model: { type: "string" },
        "judge-model": { type: "string" },
        runs: { type: "string" },
        "max-cost": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (cause) {
    throw new UsageError((cause as Error).message, { cause });
  }
}

function readAgent(name = "claude"): AgentAdapter {
  const agent = AGENTS.find((known) => known.name === name);
  if (!agent)
    throw new UsageError(`Unknown agent "${name}". Use one of: ${AGENTS.map((known) => known.name).join(", ")}.`);
  return agent;
}

function readPositive(option: string, text: string | undefined, whole: boolean): number | undefined {
  if (text === undefined) return undefined;
  const value = Number(text);
  if (!(value > 0) || (whole && !Number.isInteger(value)))
    throw new UsageError(`${option} must be a ${whole ? "whole " : ""}number above 0.`);
  return value;
}

async function validate(root: string, name: string | undefined): Promise<number> {
  let sound = true;
  for (const expectation of loadExpectations(root, name)) {
    const problems = await findExpectationProblems(expectation);
    if (problems.length > 0) sound = false;
    console.log(`${expectation.name.padEnd(24)} ${problems.length === 0 ? "sound" : "UNSOUND"}`);
    for (const problem of problems) console.log(`  ${problem}`);
  }
  return sound ? 0 : 1;
}

interface CheckArguments {
  agent: AgentAdapter;
  judge: Judge;
  model: string | undefined;
  runs: number | undefined;
  maxCost: number | undefined;
}

async function check(
  root: string,
  name: string | undefined,
  { agent, judge, model, runs, maxCost }: CheckArguments,
): Promise<number> {
  if (maxCost !== undefined && !agent.reportsCost) {
    throw new UsageError(`--max-cost does not work with ${agent.name}, which reports tokens and no cost.`);
  }
  const history = readHistory(root);
  let spent = 0;
  let broken = false;
  let incomplete = false;
  for (const expectation of loadExpectations(root, name)) {
    if (maxCost !== undefined && spent >= maxCost) {
      console.log(`${expectation.name.padEnd(24)} skipped  Spent $${spent.toFixed(2)} of $${maxCost.toFixed(2)}.`);
      incomplete = true;
      continue;
    }
    const problems = await findExpectationProblems(expectation);
    if (problems.length > 0) {
      console.log(`${expectation.name.padEnd(24)} UNSOUND  Run care validate ${expectation.name}.`);
      incomplete = true;
      continue;
    }
    const record = await checkExpectation(expectation, { agent, judge, model, runs, history });
    appendHistory(root, record);
    console.log([formatVerdictLine(record), ...formatDetails(record)].join("\n"));
    spent += record.spend.usd;
    if (record.verdict === "broken") broken = true;
    if (record.verdict === "not run") incomplete = true;
  }
  if (broken) return 1;
  return incomplete ? 2 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  if (error instanceof UsageError) console.error(`${error.message}\n\n${USAGE}`);
  else if (error instanceof ExpectationError || error instanceof SandboxUnavailableError) console.error(error.message);
  else throw error;
  process.exitCode = 2;
}
