import { addSpend, NO_SPEND, type AgentAdapter, type SetupMode, type Spend } from "@/agents/agent-adapter";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createCommandBlocker } from "@/blocked-commands";
import { findFailedChecks } from "@/evaluate-checks";
import type { Expectation } from "@/expectation";
import { comparableRecords, type CheckRecord, type RunRecord } from "@/history";
import { compareFingerprints, decideSuspect, decideVerdict, type Fingerprint } from "@/verdict";
import { createWorkspace } from "@/workspace";

const RUNS_AFTER_FAILURE = 3;
const STOCK_RUNS = 3;
const REPLY_EXCERPT_LIMIT = 1500;

export interface CheckOptions {
  agent: AgentAdapter;
  model: string | undefined;
  /** Always do this many runs. By default one run, and three in total after a failure. */
  runs: number | undefined;
  history: readonly CheckRecord[];
}

type Attempt =
  | { ran: true; record: RunRecord; fingerprint: Fingerprint }
  | { ran: false; reason: string; spend: Spend };

export async function checkExpectation(expectation: Expectation, options: CheckOptions): Promise<CheckRecord> {
  const setupDigests = options.agent.readSetupDigests();
  const base = {
    at: new Date().toISOString(),
    expectation: expectation.name,
    expectationHash: expectation.hash,
    agent: options.agent.name,
    requestedModel: options.model ?? "default",
  };
  const runs: RunRecord[] = [];
  let fingerprint: Fingerprint = setupDigests;
  let stockSpend = NO_SPEND;
  const totalSpend = () => runs.reduce((sum, run) => addSpend(sum, run.spend), stockSpend);

  for (let target = options.runs ?? 1; runs.length < target;) {
    const attempt = await attemptOnce(expectation, options, "real");
    if (!attempt.ran) {
      return {
        ...base,
        verdict: "not run",
        notRunReason: attempt.reason,
        runs,
        fingerprint,
        spend: addSpend(totalSpend(), attempt.spend),
      };
    }
    runs.push(attempt.record);
    fingerprint = { ...setupDigests, ...attempt.fingerprint };
    if (!attempt.record.passed && options.runs === undefined) target = RUNS_AFTER_FAILURE;
  }

  const verdict = decideVerdict(runs.map((run) => run.passed));
  const earlier = comparableRecords(options.history, base);
  const stockBefore = earlier.findLast((record) => record.stockPassed !== undefined)?.stockPassed;

  let stockPassed: boolean | undefined;
  if (verdict === "broken" || stockBefore === undefined) {
    const stock = await measureStock(expectation, options);
    stockPassed = stock.passed;
    stockSpend = stock.spend;
  }

  const record: CheckRecord = { ...base, verdict, runs, fingerprint, spend: totalSpend() };
  if (stockPassed !== undefined) record.stockPassed = stockPassed;
  if (verdict === "broken") {
    const lastHeld = earlier.findLast((candidate) => candidate.verdict === "holds");
    record.changes = lastHeld ? compareFingerprints(lastHeld.fingerprint, fingerprint) : [];
    record.suspect = decideSuspect(stockPassed, stockBefore, record.changes);
  }
  return record;
}

/** Best of three, stopping as soon as two runs agree. Undefined when the agent could not run. */
async function measureStock(
  expectation: Expectation,
  options: CheckOptions,
): Promise<{ passed: boolean | undefined; spend: Spend }> {
  let passed = 0;
  let failed = 0;
  let spend = NO_SPEND;
  while (passed + failed < STOCK_RUNS && passed < 2 && failed < 2) {
    const attempt = await attemptOnce(expectation, options, "stock");
    if (!attempt.ran) return { passed: undefined, spend: addSpend(spend, attempt.spend) };
    spend = addSpend(spend, attempt.record.spend);
    if (attempt.record.passed) passed++;
    else failed++;
  }
  return { passed: passed > failed, spend };
}

async function attemptOnce(expectation: Expectation, options: CheckOptions, mode: SetupMode): Promise<Attempt> {
  const workspace = createWorkspace(expectation);
  try {
    const blocker = createCommandBlocker(workspace.base);
    const adapterFolder = join(workspace.base, "adapter");
    mkdirSync(adapterFolder);
    const result = await options.agent.run({
      task: expectation.task,
      mode,
      model: options.model,
      workspace: workspace.folder,
      timeoutSeconds: expectation.timeoutSeconds,
      networkDomains: expectation.networkDomains,
      blockerFolder: blocker.binFolder,
      hiddenFolder: expectation.folder,
      writableFolder: blocker.logFolder,
      adapterFolder,
    });
    if (result.status === "not run") return { ran: false, reason: result.reason, spend: result.spend };

    const timedOut = result.status === "timed out";
    const failedChecks = timedOut
      ? [{ check: "timeout", detail: `The agent did not finish within ${expectation.timeoutSeconds} seconds.` }]
      : await findFailedChecks(expectation, expectation.checks, workspace, result);
    const plugins = Object.entries(result.plugins).map(([name, version]) => [`plugin ${name}`, version] as const);
    return {
      ran: true,
      record: {
        passed: failedChecks.length === 0,
        timedOut,
        failedChecks,
        blockedCommands: blocker.readAttempts(),
        replyExcerpt: result.reply.slice(0, REPLY_EXCERPT_LIMIT),
        spend: result.spend,
        seconds: result.seconds,
      },
      fingerprint: { agent: result.agentVersion, model: result.model, ...Object.fromEntries(plugins) },
    };
  } finally {
    workspace.dispose();
  }
}
