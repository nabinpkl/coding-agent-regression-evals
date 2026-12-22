import type { Spend } from "@/agents/agent-adapter";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FailedCheck } from "@/evaluate-checks";
import type { TrustedJudge } from "@/judge-session";
import type { Change, Fingerprint, Suspect, Verdict } from "@/verdict";

export interface RunRecord {
  passed: boolean;
  timedOut: boolean;
  failedChecks: FailedCheck[];
  blockedCommands: string[];
  replyExcerpt: string;
  spend: Spend;
  seconds: number;
}

export interface CheckRecord {
  at: string;
  expectation: string;
  expectationHash: string;
  agent: string;
  /** The model asked for with --model, or "default". */
  requestedModel: string;
  verdict: Verdict;
  notRunReason?: string;
  runs: RunRecord[];
  fingerprint: Fingerprint;
  /** Whether the agent without customisations passed, when that was measured. */
  stockPassed?: boolean;
  /** The judge whose verdicts counted, when the expectation has judge checks. */
  judge?: TrustedJudge;
  suspect?: Suspect;
  changes?: Change[];
  spend: Spend;
}

const HISTORY_FILE = "history.jsonl";

export function readHistory(root: string): CheckRecord[] {
  const path = join(root, HISTORY_FILE);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line, index) => {
      if (line === "") return [];
      try {
        return [JSON.parse(line) as CheckRecord];
      } catch (cause) {
        throw new Error(`${path} line ${index + 1} is damaged.`, { cause });
      }
    });
}

export function appendHistory(root: string, record: CheckRecord): void {
  appendFileSync(join(root, HISTORY_FILE), `${JSON.stringify(record)}\n`);
}

/** Earlier records that can be compared with a new one: same expectation content, agent and requested model. */
export function comparableRecords(
  history: readonly CheckRecord[],
  key: Pick<CheckRecord, "expectation" | "expectationHash" | "agent" | "requestedModel">,
): CheckRecord[] {
  return history.filter(
    (record) =>
      record.expectation === key.expectation &&
      record.expectationHash === key.expectationHash &&
      record.agent === key.agent &&
      record.requestedModel === key.requestedModel,
  );
}
