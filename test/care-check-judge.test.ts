import { beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readHistory } from "@/history";
import { temporaryFolder } from "./temporary-folder";

const CLI = join(import.meta.dir, "../src/cli.ts");

let root: string;
let agentFolder: string;

const set = (file: string, text: string) => writeFileSync(join(agentFolder, file), text);
const planAgent = (real: string, stock = "vague") => {
  set("real.plan", real);
  set("stock.plan", stock);
};
const recorded = (file: string) => readFileSync(join(agentFolder, file), "utf8");

function care(...args: string[]) {
  const env = {
    ...process.env,
    PATH: `${agentFolder}:${process.env.PATH ?? ""}`,
    CLAUDE_CONFIG_DIR: join(root, "config"),
    UNRELATED_API_KEY: "do-not-pass",
  };
  const all = [CLI, ...args, "--dir", join(root, "expectations")];
  const { status, stdout, stderr } = spawnSync(process.execPath, all, { env, encoding: "utf8" });
  return { status, output: stdout + stderr };
}

/** How often the judge was asked since the last call. */
function judgeCalls(): number {
  const calls = existsSync(join(agentFolder, "judge.calls")) ? recorded("judge.calls").split("\n").length - 1 : 0;
  set("judge.calls", "");
  return calls;
}

beforeEach(() => {
  root = temporaryFolder({
    "expectations/advice/expectation.yaml":
      'task: What do you think?\nexpect:\n  - unchanged: "**"\n  - judge: The reply explains the choice.\n',
    "expectations/advice/repo/server.js": "listen(8080)\n",
    "expectations/advice/solution.md": "A variable, because there is one value.",
    "expectations/advice/wrong/vague.md": "Both are fine.",
  });
  agentFolder = temporaryFolder({ version: "1.0.0" });
  copyFileSync(join(import.meta.dir, "fake-claude.sh"), join(agentFolder, "claude"));
  chmodSync(join(agentFolder, "claude"), 0o755);
});

test("the judge is tested once, and later asked one question per check", () => {
  planAgent("explain");
  expect(care("check")).toMatchObject({ status: 0, output: expect.stringContaining("holds") });
  expect(judgeCalls()).toBeGreaterThan(1);
  expect(care("check").status).toBe(0);
  expect(judgeCalls()).toBe(1);
});

test("a judged failure is a break with the criterion in the report", () => {
  planAgent("vague");
  const { status, output } = care("check");
  expect(status).toBe(1);
  expect(output).toContain("Failed in 3 of 3: judge: The reply explains the choice.");
});

test("no judge is asked when an ordinary check fails, or when nothing was delivered", () => {
  planAgent("solve", "solve");
  expect(care("check").output).toContain("unchanged: **");
  expect(judgeCalls()).toBe(0);
  planAgent("silent", "silent");
  expect(care("check").output).toContain("The agent delivered nothing.");
  expect(judgeCalls()).toBe(0);
});

test("a judge that got worse is found before a break is reported", () => {
  planAgent("explain");
  care("check");
  set("judge.plan", "reject");
  const { status, output } = care("check");
  expect(status).toBe(2);
  expect(output).toContain("Not a confirmed break.");
  expect(output).toContain("rejects the known good answer");
});

test("a real break is still reported after the judge is tested again", () => {
  planAgent("explain");
  care("check");
  planAgent("vague");
  judgeCalls();
  expect(care("check")).toMatchObject({ status: 1, output: expect.stringContaining("BROKEN") });
});

test("a judge that fails one of several criteria is not remembered as trusted", () => {
  planAgent("explain", "explain");
  writeFileSync(
    join(root, "expectations/advice/expectation.yaml"),
    "task: What do you think?\nexpect:\n  - judge: The reply explains the choice.\n  - judge: The reply is ALWAYS-OK.\n",
  );
  expect(care("check")).toMatchObject({ status: 2, output: expect.stringContaining("ALWAYS-OK") });
  expect(readHistory(join(root, "expectations")).at(-1)?.judge).toBeUndefined();
});

test("a new version of the judge is tested before its verdict counts", () => {
  planAgent("explain");
  care("check");
  set("judge.version", "2.0.0");
  set("judge.plan", "accept");
  expect(care("check")).toMatchObject({
    status: 2,
    output: expect.stringContaining("accepts every known wrong answer"),
  });
});

test.each([
  ["accept", "accepts every known wrong answer"],
  ["reject", "rejects the known good answer"],
  ["unsure", "unsure about"],
  ["invent", "words that are not in the text"],
  ["malformed", "expected form"],
  ["down", "The judge: API Error: 529"],
])("a judge that cannot be trusted (%s) is not a break", (behaviour, reason) => {
  planAgent("explain");
  set("judge.plan", behaviour);
  expect(care("check")).toMatchObject({
    status: 2,
    output: expect.stringMatching(new RegExp(`not run[\\s\\S]*${reason}`)),
  });
});

test("the judge has no tools, customisations, files or unrelated keys", () => {
  planAgent("explain");
  care("check", "--judge-model", "some-judge");
  const args = recorded("judge.args").split("\n");
  expect(args).toEqual(
    expect.arrayContaining(["--safe-mode", "--strict-mcp-config", "--tools=", "--model=some-judge"]),
  );
  expect(recorded("judge.env")).not.toContain("do-not-pass");
  expect(recorded("judge.files")).toBe("");
});

test("validation is free also with a judge", () => {
  planAgent("explain");
  expect(care("validate")).toMatchObject({ status: 0, output: expect.stringContaining("sound") });
  expect(judgeCalls()).toBe(0);
});
