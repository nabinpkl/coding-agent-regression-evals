import type { Spend } from "@/agents/agent-adapter";
import type { CheckRecord } from "@/history";
import type { Change } from "@/verdict";

const MAX_LISTED_CHANGES = 12;

export function formatVerdictLine(record: CheckRecord): string {
  const passed = record.runs.filter((run) => run.passed).length;
  const verdict = record.verdict === "broken" ? "BROKEN" : record.verdict;
  const score = record.verdict === "not run" ? "-" : `${passed}/${record.runs.length}`;
  return `${record.expectation.padEnd(24)} ${verdict.padEnd(8)} ${score.padEnd(5)} ${formatSpend(record.spend)}`;
}

function formatSpend({ usd, tokens }: Spend): string {
  // An agent and its judge can report in different units.
  const dollars = usd < 0.005 ? "<$0.01" : `$${usd.toFixed(2)}`;
  const parts = [tokens > 0 ? `${Math.round(tokens / 1000)}k tokens` : "", usd > 0 ? dollars : ""];
  return parts.filter(Boolean).join(" + ") || "$0.00";
}

export function formatDetails(record: CheckRecord): string[] {
  if (record.verdict === "not run") return [`  ${record.notRunReason ?? "The agent could not run."}`];
  const blocked = [...new Set(record.runs.flatMap((run) => run.blockedCommands))].map(
    (command) => `  Blocked: ${command}`,
  );
  if (record.verdict !== "broken") {
    if (record.stockPassed === undefined) return blocked;
    const stock = record.stockPassed ? "passes this task too" : "fails this task, so your setup makes the difference";
    return [...blocked, `  The stock agent ${stock}.`];
  }
  return [...failedCheckLines(record), ...blocked, ...suspectLines(record)];
}

export function formatWhy(record: CheckRecord): string[] {
  const reply = record.runs.find((run) => !run.passed)?.replyExcerpt ?? "";
  const replyLines =
    reply === "" ? [] : ["", "  Reply from the first failed run:", ...reply.split("\n").map((line) => `    ${line}`)];
  return [
    `${record.expectation} broke on ${formatDate(record.at)}.`,
    ...failedCheckLines(record),
    ...suspectLines(record),
    ...replyLines,
  ];
}

export function formatHistoryLine(record: CheckRecord): string {
  return `${formatDate(record.at)}  ${formatVerdictLine(record)}  ${record.fingerprint.model ?? ""}`.trimEnd();
}

/** Shares one line between runs that failed the same check. */
function failedCheckLines(record: CheckRecord): string[] {
  const failures = new Map<string, { count: number; detail: string }>();
  for (const { check, detail } of record.runs.flatMap((run) => run.failedChecks)) {
    failures.set(check, {
      count: (failures.get(check)?.count ?? 0) + 1,
      detail: failures.get(check)?.detail ?? detail,
    });
  }
  return [...failures].map(([check, { count, detail }]) => {
    const [firstLine = ""] = detail.split("\n");
    const end = /[.!?]$/.test(check) ? "" : ".";
    return `  Failed in ${count} of ${record.runs.length}: ${check}${end} ${firstLine}`;
  });
}

function suspectLines(record: CheckRecord): string[] {
  const stock =
    record.stockPassed === undefined
      ? "The stock agent could not be measured."
      : `The stock agent ${record.stockPassed ? "passes" : "fails"} this task.`;
  const changes = record.changes ?? [];
  const listed = changes.slice(0, MAX_LISTED_CHANGES).map((change) => `    ${formatChange(change)}`);
  const hidden = changes.length > listed.length ? [`    and ${changes.length - listed.length} more`] : [];
  return [
    `  Suspect: ${record.suspect ?? "unknown"}. ${stock}`,
    changes.length === 0
      ? "  Nothing recorded has changed since it last held, or it has never held."
      : "  Changed since it last held:",
    ...listed,
    ...hidden,
  ];
}

function formatChange({ item, before, after }: Change): string {
  if (before === undefined) return `${item} added`;
  if (after === undefined) return `${item} removed`;
  const hasVersion = item === "agent" || item === "model" || item.startsWith("plugin ");
  return hasVersion ? `${item} ${before} -> ${after}` : `${item} edited`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}
