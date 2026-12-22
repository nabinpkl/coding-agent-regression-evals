import type { Expectation } from "@/expectation";
import { findFailedChecks } from "@/evaluate-checks";
import { applySolution, createWorkspace } from "@/workspace";

/** Returns the problems that make an expectation unusable. Calls no model. */
export async function findExpectationProblems(expectation: Expectation): Promise<string[]> {
  const problems: string[] = [];

  const untouched = createWorkspace(expectation);
  try {
    const failed = await findFailedChecks(expectation, expectation.checks, untouched, {
      reply: "",
      toolsUsed: new Set(),
    });
    if (failed.length === 0) problems.push("An agent that does nothing would pass. Add a check on the result.");
  } finally {
    untouched.dispose();
  }

  if (expectation.solutionPatch === undefined && expectation.solutionReply === undefined) {
    return [...problems, "No known solution. Add solution.patch or solution.md."];
  }
  const solved = createWorkspace(expectation);
  try {
    if (expectation.solutionPatch) {
      try {
        applySolution(solved, expectation.solutionPatch);
      } catch (error) {
        return [...problems, `solution.patch does not apply: ${(error as Error).message.trim()}`];
      }
    }
    const resultChecks = expectation.checks.filter((check) => check.kind !== "used" && check.kind !== "not_used");
    const reply = expectation.solutionReply ?? "";
    for (const { check, detail } of await findFailedChecks(expectation, resultChecks, solved, {
      reply,
      toolsUsed: new Set(),
    })) {
      problems.push(`The known solution fails \`${check}\`. ${detail}`);
    }
  } finally {
    solved.dispose();
  }
  return problems;
}
