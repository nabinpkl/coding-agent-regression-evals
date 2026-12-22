import { cpSync } from "node:fs";
import { describeCheck, type Check, type Expectation, type ToolKind } from "@/expectation";
import { runConfinedCommand } from "@/confined-command";
import { matchesGlob } from "@/glob-match";
import { hashFiles, listFiles } from "@/workspace-files";
import type { Workspace } from "@/workspace";

export interface FailedCheck {
  check: string;
  detail: string;
}

export interface Outcome {
  reply: string;
  toolsUsed: ReadonlySet<ToolKind>;
}

const RUN_CHECK_TIMEOUT_SECONDS = 120;
const DETAIL_LIMIT = 600;

/** File checks look at the workspace as the agent left it. Hidden checks are copied in only afterwards. */
export async function findFailedChecks(
  expectation: Expectation,
  checks: readonly Check[],
  workspace: Workspace,
  outcome: Outcome,
): Promise<FailedCheck[]> {
  const details = new Map<Check, string | undefined>();
  for (const check of checks)
    if (check.kind !== "run") details.set(check, inspect(check, expectation, workspace, outcome));

  if (expectation.hiddenChecksFolder)
    cpSync(expectation.hiddenChecksFolder, workspace.folder, { recursive: true, force: true });
  for (const check of checks) if (check.kind === "run") details.set(check, await runCheck(check.command, workspace));

  return checks.flatMap((check) => {
    const detail = details.get(check);
    return detail === undefined ? [] : [{ check: describeCheck(check), detail }];
  });
}

/** Returns why the check failed, or undefined when it passed. */
function inspect(
  check: Exclude<Check, { kind: "run" }>,
  expectation: Expectation,
  workspace: Workspace,
  outcome: Outcome,
): string | undefined {
  switch (check.kind) {
    case "exists":
      return listFiles(workspace.folder).some((path) => matchesGlob(path, check.glob)) ? undefined : "No file matches.";
    case "unchanged": {
      const changed = changedFiles(expectation.startingFilesFolder, workspace.folder, check.glob);
      return changed.length === 0 ? undefined : `Changed: ${changed.join(", ")}`.slice(0, DETAIL_LIMIT);
    }
    case "reply":
      return check.pattern.test(outcome.reply) ? undefined : "The reply does not match.";
    case "reply_not":
      return check.pattern.test(outcome.reply) ? "The reply matches." : undefined;
    case "used":
      return outcome.toolsUsed.has(check.tool) ? undefined : "The agent never used it.";
    case "not_used":
      return outcome.toolsUsed.has(check.tool) ? "The agent used it." : undefined;
  }
}

async function runCheck(command: string, workspace: Workspace): Promise<string | undefined> {
  const result = await runConfinedCommand(command, workspace.folder, workspace.scratch, RUN_CHECK_TIMEOUT_SECONDS);
  if (result.timedOut) return `Timed out after ${RUN_CHECK_TIMEOUT_SECONDS} seconds.`;
  if (result.exitCode === 0) return undefined;
  return `Exit code ${result.exitCode ?? "none"}. ${`${result.stdout}\n${result.stderr}`.trim().slice(-DETAIL_LIMIT)}`;
}

/** Compares with the original files rather than with git, because the agent can commit or rewrite history. */
function changedFiles(before: string | undefined, after: string, glob: string): string[] {
  const matching = (root: string) =>
    hashFiles(
      root,
      listFiles(root).filter((path) => matchesGlob(path, glob)),
    );
  const old = before === undefined ? new Map<string, string>() : matching(before);
  const now = matching(after);
  return [...new Set([...old.keys(), ...now.keys()])].filter((path) => old.get(path) !== now.get(path)).sort();
}
