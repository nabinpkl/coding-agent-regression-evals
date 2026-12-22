import { expect, test } from "bun:test";
import { join } from "node:path";
import { loadExpectations } from "@/expectation";
import { findExpectationProblems } from "@/validate-expectation";
import { temporaryFolder } from "./temporary-folder";

async function problemsOf(files: Record<string, string>): Promise<string> {
  const root = temporaryFolder(
    Object.fromEntries(Object.entries(files).map(([path, text]) => [`sample/${path}`, text])),
  );
  const [expectation] = loadExpectations(root);
  if (!expectation) throw new Error("The sample did not load.");
  return (await findExpectationProblems(expectation)).join("\n");
}

const ADD_ANSWER = "--- /dev/null\n+++ b/answer.txt\n@@ -0,0 +1 @@\n+fixed\n";

test("the shipped examples are sound", async () => {
  for (const example of loadExpectations(join(import.meta.dir, "../examples"))) {
    expect(await findExpectationProblems(example)).toEqual([]);
  }
});

test("rejects an expectation that passes when nothing is done", async () => {
  const yaml = "task: a\nexpect: [{not_used: subagent}]";
  expect(await problemsOf({ "expectation.yaml": yaml, "solution.md": "ok" })).toContain("does nothing would pass");
});

test("rejects a known solution that fails its own checks", async () => {
  const yaml = "task: a\nexpect: [{run: 'grep -q right answer.txt'}]";
  expect(await problemsOf({ "expectation.yaml": yaml, "solution.patch": ADD_ANSWER })).toContain(
    "The known solution fails",
  );
});

test("rejects a missing or unusable solution", async () => {
  const yaml = "task: a\nexpect: [{exists: answer.txt}]";
  expect(await problemsOf({ "expectation.yaml": yaml })).toContain("No known solution");
  expect(await problemsOf({ "expectation.yaml": yaml, "solution.patch": "nonsense" })).toContain("does not apply");
});
