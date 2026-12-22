import { addSpend, NO_SPEND, type AgentAdapter, type SetupMode, type Spend } from "@/agents/agent-adapter";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createCommandBlocker } from "@/blocked-commands";
import { findFailedChecks, isOrdinary, type FailedCheck } from "@/evaluate-checks";
import type { Expectation, ToolKind } from "@/expectation";
import { DELIVERY_LIMIT_BYTES, type Judge } from "@/judge";
import { JudgeSession, type JudgedDelivery } from "@/judge-session";
import { comparableRecords, type CheckRecord, type RunRecord } from "@/history";
import { compareFingerprints, decideSuspect, decideVerdict, type Fingerprint } from "@/verdict";
import { createWorkspace, takeFromAgent, type Workspace } from "@/workspace";
import { describeChanges } from "@/workspace-changes";

const RUNS_AFTER_FAILURE = 3;
const STOCK_RUNS = 3;
const REPLY_EXCERPT_LIMIT = 1500;

export interface CheckOptions {
  agent: AgentAdapter;
  /** Used only by expectations with judge checks. */
  judge: Judge;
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
  const earlier = comparableRecords(options.history, base);
  const trustedBefore = earlier.findLast((record) => record.judge !== undefined)?.judge;
  const session = new JudgeSession(options.judge, expectation, trustedBefore);
  const runs: RunRecord[] = [];
  let fingerprint: Fingerprint = setupDigests;
  let stockSpend = NO_SPEND;
  const totalSpend = () => runs.reduce((sum, run) => addSpend(sum, run.spend), addSpend(stockSpend, session.spend));
  const notRun = (reason: string, spend = NO_SPEND): CheckRecord => ({
    ...base,
    verdict: "not run",
    notRunReason: reason,
    runs,
    fingerprint,
    spend: addSpend(totalSpend(), spend),
  });

  for (let target = options.runs ?? 1; runs.length < target;) {
    const attempt = await attemptOnce(expectation, options, session, "real");
    if (!attempt.ran) return notRun(attempt.reason, attempt.spend);
    runs.push(attempt.record);
    fingerprint = { ...setupDigests, ...attempt.fingerprint };
    if (!attempt.record.passed && options.runs === undefined) target = RUNS_AFTER_FAILURE;
  }

  const verdict = decideVerdict(runs.map((run) => run.passed));
  if (verdict === "broken") {
    // A judge can change without notice, like an agent.
    const problem = await session.retestJudge();
    if (problem) return notRun(`Not a confirmed break. ${problem}`);
  }

  const stockBefore = earlier.findLast((record) => record.stockPassed !== undefined)?.stockPassed;

  let stockPassed: boolean | undefined;
  if (verdict === "broken" || stockBefore === undefined) {
    const stock = await measureStock(expectation, options, session);
    stockPassed = stock.passed;
    stockSpend = stock.spend;
  }

  const record: CheckRecord = { ...base, verdict, runs, fingerprint, spend: totalSpend() };
  if (session.trusted) record.judge = session.trusted;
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
  session: JudgeSession,
): Promise<{ passed: boolean | undefined; spend: Spend }> {
  let passed = 0;
  let failed = 0;
  let spend = NO_SPEND;
  while (passed + failed < STOCK_RUNS && passed < 2 && failed < 2) {
    const attempt = await attemptOnce(expectation, options, session, "stock");
    if (!attempt.ran) return { passed: undefined, spend: addSpend(spend, attempt.spend) };
    spend = addSpend(spend, attempt.record.spend);
    if (attempt.record.passed) passed++;
    else failed++;
  }
  return { passed: passed > failed, spend };
}

async function attemptOnce(
  expectation: Expectation,
  options: CheckOptions,
  session: JudgeSession,
  mode: SetupMode,
): Promise<Attempt> {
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
    let failedChecks: FailedCheck[];
    if (timedOut) {
      const detail = `The agent did not finish within ${expectation.timeoutSeconds} seconds.`;
      failedChecks = [{ check: "timeout", detail }];
    } else {
      const finished = takeFromAgent(workspace);
      if (!finished) return { ran: false, reason: "The agent replaced its workspace folder.", spend: result.spend };
      const evaluated = await evaluate(expectation, finished, result, session);
      if ("problem" in evaluated) return { ran: false, reason: evaluated.problem, spend: result.spend };
      failedChecks = evaluated.failedChecks;
    }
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

/** Ordinary checks are free and certain, so a judge is asked only when all of them pass. */
async function evaluate(
  expectation: Expectation,
  workspace: Workspace,
  outcome: { reply: string; toolsUsed: ReadonlySet<ToolKind> },
  session: JudgeSession,
): Promise<JudgedDelivery> {
  // Before the checks, which copy files into the workspace and can run code that changes it.
  const changes = session.isNeeded
    ? describeChanges(expectation.startingFilesFolder, workspace.folder, DELIVERY_LIMIT_BYTES)
    : "";
  const failedChecks = await findFailedChecks(expectation, expectation.checks.filter(isOrdinary), workspace, outcome);
  if (failedChecks.length > 0 || !session.isNeeded) return { failedChecks };
  return session.judge({ reply: outcome.reply, changes });
}
