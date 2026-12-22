import { describe, expect, test } from "bun:test";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { loadExpectations } from "@/expectation";
import { temporaryFolder } from "./temporary-folder";

const load = (yaml: string) => loadExpectations(temporaryFolder({ "sample/expectation.yaml": yaml }));

describe("loadExpectations", () => {
  test("reads a complete expectation", () => {
    const [sample] = load(
      "task: Do it\ntimeout: 60\nnetwork: [example.com]\nexpect:\n  - run: npm test\n  - not_used: subagent\n",
    );
    expect(sample).toMatchObject({
      name: "sample",
      task: "Do it",
      timeoutSeconds: 60,
      networkDomains: ["example.com"],
      checks: [
        { kind: "run", command: "npm test" },
        { kind: "not_used", tool: "subagent" },
      ],
    });
  });

  test.each([
    ["an unknown key", "task: a\nexpects: []\nexpect: [{run: x}]", 'unknown key "expects"'],
    ["an unknown check", "task: a\nexpect: [{runs: x}]", 'unknown check "runs"'],
    ["an unknown tool", "task: a\nexpect: [{used: Bash}]", 'unknown tool "Bash"'],
    ["no checks", "task: a\nexpect: []", "at least one check"],
    ["no task", "expect: [{run: x}]", "task must be"],
    ["a bad pattern", 'task: a\nexpect: [{reply: "("}]', "not a valid regular expression"],
    ["two checks in one entry", "task: a\nexpect: [{run: x, reply: y}]", "one `name: value` pair"],
    ["broken YAML", "task: [", "not valid YAML"],
  ])("rejects %s", (_case, yaml, message) => {
    expect(() => load(yaml)).toThrow(message);
  });

  test("gives a new hash when any file of the expectation changes", () => {
    const root = temporaryFolder({
      "sample/expectation.yaml": "task: a\nexpect: [{run: x}]",
      "sample/repo/a.txt": "1",
    });
    const before = loadExpectations(root)[0]?.hash;
    appendFileSync(join(root, "sample/repo/a.txt"), "2");
    expect(loadExpectations(root)[0]?.hash).not.toBe(before);
  });
});
