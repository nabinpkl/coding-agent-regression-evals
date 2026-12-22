import type { Expectation } from "@/expectation";
import { findFailedChecks, isOrdinary } from "@/evaluate-checks";
import { applySolution, createWorkspace } from "@/workspace";

/** Returns the problems that make an expectation unusable. Calls no model. */
export async function findExpectationProblems(expectation: Expectation): Promise<string[]> {
  const problems: string[] = [];

  const untouched = createWorkspace(expectation);
  try {
    const hasJudge = expectation.checks.some((check) => check.kind === "judge");
    const failed = await findFailedChecks(expectation, expectation.checks.filter(isOrdinary), untouched, {
      reply: "",
      toolsUsed: new Set(),
    });
    // A judge check always fails when there is nothing to judge.
    if (failed.length === 0 && !hasJudge)
      problems.push("An agent that does nothing would pass. Add a check on the result.");
  } finally {
    untouched.dispose();
  }

  if (expectation.solutionPatch === undefined && expectation.solutionReply === undefined) {
    return [...problems, "No known solution. Add solution.patch or solution.md."];
  }
  problems.push(...findWrongAnswerProblems(expectation));
  const solved = createWorkspace(expectation);
  try {
    if (expectation.solutionPatch) {
      try {
        applySolution(solved, expectation.solutionPatch);
      } catch (error) {
        return [...problems, `solution.patch does not apply: ${(error as Error).message.trim()}`];
      }
    }
    const resultChecks = expectation.checks
      .filter(isOrdinary)
      .filter((check) => check.kind !== "used" && check.kind !== "not_used");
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

/** A judge is trusted only after it rejects a known wrong answer, so there has to be one. */
function findWrongAnswerProblems(expectation: Expectation): string[] {
  if (!expectation.checks.some((check) => check.kind === "judge")) return [];
  if (expectation.wrongAnswers.length === 0) {
    return ["A judge check needs a known wrong answer. Add one to the wrong folder, as <name>.md or <name>.patch."];
  }
  return expectation.wrongAnswers.flatMap(({ name, patch }) => {
    if (patch === undefined) return [];
    const workspace = createWorkspace(expectation);
    try {
      applySolution(workspace, patch);
      return [];
    } catch (error) {
      return [`wrong/${name}.patch does not apply: ${(error as Error).message.trim()}`];
    } finally {
      workspace.dispose();
    }
  });
}
