import { beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readHistory } from "@/history";
import { temporaryFolder } from "./temporary-folder";

const CLI = join(import.meta.dir, "../src/cli.ts");
const ADD_ANSWER = "--- /dev/null\n+++ b/answer.txt\n@@ -0,0 +1 @@\n+fixed\n";

let root: string;
let agentFolder: string;

function planAgent(real: string, stock: string): void {
  writeFileSync(join(agentFolder, "real.plan"), real);
  writeFileSync(join(agentFolder, "stock.plan"), stock);
}

function care(...args: string[]) {
  const env = { ...process.env, PATH: `${agentFolder}:${process.env.PATH ?? ""}`, CODEX_HOME: join(root, "home") };
  const all = [CLI, "check", "--agent", "codex", "--dir", join(root, "expectations"), ...args];
  const { status, stdout, stderr } = spawnSync(process.execPath, all, { env, encoding: "utf8" });
  return { status, output: stdout + stderr };
}

const recorded = (file: string) => readFileSync(join(agentFolder, file), "utf8");

beforeEach(() => {
  root = temporaryFolder({
    "expectations/sample/expectation.yaml":
      "task: Write the answer\nexpect:\n  - exists: answer.txt\n  - not_used: subagent\n",
    "expectations/sample/solution.patch": ADD_ANSWER,
    "home/auth.json": "the login",
    "home/AGENTS.md": "a global rule",
    "home/config.toml": 'model = "my-model"\nsandbox_mode = "danger-full-access"\n',
  });
  agentFolder = temporaryFolder({ "real-home": join(root, "home") });
  copyFileSync(join(import.meta.dir, "fake-codex.sh"), join(agentFolder, "codex"));
  chmodSync(join(agentFolder, "codex"), 0o755);
});

test("a stock run has the login and the same model, without the user's rules", () => {
  planAgent("solve", "nothing");
  expect(care()).toMatchObject({ status: 0, output: expect.stringMatching(/holds .*21k tokens|holds .*63k tokens/) });
  expect(recorded("real.home")).toContain("AGENTS.md");
  expect(recorded("stock.home")).not.toContain("AGENTS.md");
  expect(recorded("stock.login")).toBe("the login");
  expect(recorded("stock.args")).toContain('model="my-model"');
  const [record] = readHistory(join(root, "expectations"));
  expect(record).toMatchObject({
    agent: "codex",
    stockPassed: false,
    fingerprint: { agent: "9.9.9", model: "my-model" },
  });
});

test("deleting a run's temporary home leaves the login in place, and a refreshed login is kept", () => {
  planAgent("solve", "refresh");
  care();
  expect(readFileSync(join(root, "home/auth.json"), "utf8")).toBe("refreshed\n");
});

test("subagents are seen", () => {
  planAgent("subagent", "solve");
  expect(care("--runs", "1")).toMatchObject({ status: 1, output: expect.stringContaining("not_used: subagent") });
});

test("a usage limit is not a break", () => {
  planAgent("limit", "solve");
  expect(care()).toMatchObject({ status: 2, output: expect.stringContaining("hit your usage limit") });
});

test("nothing runs while an MCP server stays on", () => {
  planAgent("solve", "solve");
  writeFileSync(join(agentFolder, "stubborn"), "");
  expect(care()).toMatchObject({
    status: 2,
    output: expect.stringContaining("could not be switched off: notes, docs"),
  });
  expect(() => recorded("real.args")).toThrow();
});

test("nothing runs when the sandbox lets a test command out", () => {
  planAgent("solve", "solve");
  writeFileSync(join(agentFolder, "leaky"), "");
  expect(care()).toMatchObject({ status: 2, output: expect.stringContaining("sandbox did not hold") });
  expect(() => recorded("real.args")).toThrow();
});

test("a list of domains is refused when Codex cannot enforce it", () => {
  planAgent("solve", "solve");
  writeFileSync(
    join(root, "expectations/sample/expectation.yaml"),
    "task: Write the answer\nnetwork: [example.com]\nexpect:\n  - exists: answer.txt\n",
  );
  writeFileSync(join(agentFolder, "features"), "network_proxy   experimental   false\n");
  expect(care()).toMatchObject({ status: 2, output: expect.stringContaining("cannot limit network access") });
  writeFileSync(join(agentFolder, "features"), "network_proxy   experimental   true\n");
  expect(care().status).toBe(0);
});

test("--max-cost is refused, because Codex reports no cost", () => {
  expect(care("--max-cost", "1")).toMatchObject({
    status: 2,
    output: expect.stringContaining("reports tokens and no cost"),
  });
});
