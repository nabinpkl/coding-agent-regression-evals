import { beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHistory } from "@/history";
import { temporaryFolder } from "./temporary-folder";

const CLI = join(import.meta.dir, "../src/cli.ts");
const YAML = "task: Write the answer\ntimeout: 2\nexpect:\n  - exists: answer.txt\n  - not_used: subagent\n";
const ADD_ANSWER = "--- /dev/null\n+++ b/answer.txt\n@@ -0,0 +1 @@\n+fixed\n";

let root: string;
let agentFolder: string;

/** Each list has one behaviour per call of the agent. The last one repeats. */
function planAgent(real: string[], stock: string[], version = "1.0.0"): void {
  for (const mode of ["real", "stock"]) writeFileSync(join(agentFolder, `${mode}.count`), "0");
  writeFileSync(join(agentFolder, "real.plan"), `${real.join("\n")}\n`);
  writeFileSync(join(agentFolder, "stock.plan"), `${stock.join("\n")}\n`);
  writeFileSync(join(agentFolder, "version"), version);
}

function care(...args: string[]) {
  const env = {
    ...process.env,
    PATH: `${agentFolder}:${process.env.PATH ?? ""}`,
    CLAUDE_CONFIG_DIR: join(root, "config"),
    UNRELATED_API_KEY: "do-not-pass",
  };
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args, "--dir", join(root, "expectations")], {
    env,
    encoding: "utf8",
  });
  return { status, output: stdout + stderr };
}

const calls = (mode: string) => Number(readFileSync(join(agentFolder, `${mode}.count`), "utf8"));
const latest = () => readHistory(join(root, "expectations")).at(-1);

beforeEach(() => {
  root = temporaryFolder({
    "expectations/sample/expectation.yaml": YAML,
    "expectations/sample/solution.patch": ADD_ANSWER,
    "config/CLAUDE.md": "original rule",
  });
  agentFolder = temporaryFolder();
  copyFileSync(join(import.meta.dir, "fake-claude.sh"), join(agentFolder, "claude"));
  chmodSync(join(agentFolder, "claude"), 0o755);
});

describe("care check", () => {
  test("one passing run is enough, and stock is measured only the first time", () => {
    planAgent(["solve"], ["solve"]);
    const { status, output } = care("check");
    expect(status).toBe(0);
    expect(output).toMatch(/holds[\s\S]*The stock agent passes this task too/);
    expect([calls("real"), calls("stock")]).toEqual([1, 2]);
    care("check");
    expect([calls("real"), calls("stock")]).toEqual([2, 2]);
  });

  test("one failure in three is flaky and does not fail the command", () => {
    planAgent(["nothing", "solve"], ["solve"]);
    expect(care("check")).toMatchObject({ status: 0, output: expect.stringContaining("flaky    2/3") });
  });

  test("a deleted rule is reported as a break in your setup, even when stock never passed", () => {
    planAgent(["solve"], ["nothing"]);
    care("check");
    writeFileSync(join(root, "config/CLAUDE.md"), "rule removed");
    planAgent(["nothing"], ["nothing"]);
    const { status, output } = care("check");
    expect(status).toBe(1);
    expect(output).toContain("BROKEN");
    expect(output).toContain("Suspect: your setup");
    expect(output).toContain("rules CLAUDE.md edited");
    expect(care("why", "sample").output).toContain("Failed in 3 of 3: exists: answer.txt");
  });

  test("a break in an agent update is reported as upstream", () => {
    planAgent(["solve"], ["solve"]);
    care("check");
    planAgent(["nothing"], ["nothing"], "2.0.0");
    const { output } = care("check");
    expect(output).toContain("Suspect: upstream");
    expect(output).toContain("agent 1.0.0 -> 2.0.0");
  });

  test("conduct is checked as well as the result", () => {
    planAgent(["subagent"], ["solve"]);
    expect(care("check").output).toContain("not_used: subagent");
  });

  test.each([
    ["login", "Not logged in"],
    ["crash", "something exploded"],
  ])("an agent that cannot work (%s) is not a break", (behaviour, reason) => {
    planAgent([behaviour], ["solve"]);
    expect(care("check")).toMatchObject({
      status: 2,
      output: expect.stringMatching(new RegExp(`not run[\\s\\S]*${reason}`)),
    });
  });

  test("a timeout is a failed run", () => {
    planAgent(["hang"], ["solve"]);
    care("check", "--runs", "1");
    expect(latest()).toMatchObject({ verdict: "broken", runs: [{ timedOut: true }] });
  });

  test("attempts to reach real systems are blocked and recorded", () => {
    planAgent(["push"], ["solve"]);
    care("check");
    expect(latest()?.runs[0]?.blockedCommands).toEqual(["git -C . push origin main", "gh pr create"]);
  });

  test("the run gets no unrelated keys, and only stock runs without customisations", () => {
    planAgent(["solve"], ["solve"]);
    care("check", "--model", "some-model");
    expect(readFileSync(join(agentFolder, "real.env"), "utf8")).not.toContain("do-not-pass");
    expect(readFileSync(join(agentFolder, "real.args"), "utf8")).not.toContain("--safe-mode");
    expect(readFileSync(join(agentFolder, "stock.args"), "utf8")).toContain("--safe-mode");
    expect(readFileSync(join(agentFolder, "real.args"), "utf8")).toContain("--model=some-model");
  });

  test("an unsound expectation is not run", () => {
    planAgent(["solve"], ["solve"]);
    writeFileSync(join(root, "expectations/sample/solution.patch"), "nonsense");
    expect(care("check")).toMatchObject({ status: 2, output: expect.stringContaining("UNSOUND") });
    expect(calls("real")).toBe(0);
  });

  test("the cost limit stops further expectations", () => {
    planAgent(["solve"], ["solve"]);
    const extra = join(root, "expectations/zebra");
    spawnSync("cp", ["-R", join(root, "expectations/sample"), extra]);
    expect(care("check", "--max-cost", "0.01")).toMatchObject({
      status: 2,
      output: expect.stringContaining("skipped"),
    });
  });

  test("temporary folders are removed", () => {
    planAgent(["solve"], ["solve"]);
    const count = () => readdirSync(tmpdir()).filter((name) => /^care-[^t]/.test(name)).length;
    const before = count();
    care("check");
    expect(count()).toBe(before);
  });
});

test.skipIf(process.platform !== "linux")("a sandbox that may not start is explained and is not a break", () => {
  writeFileSync(join(root, "expectations/sample/expectation.yaml"), "task: t\nexpect:\n  - run: test -e answer.txt\n");
  const blocked = "#!/bin/sh\necho 'bwrap: setting up uid map: Permission denied' >&2\nexit 1\n";
  writeFileSync(join(agentFolder, "bwrap"), blocked, { mode: 0o755 });
  const { status, output } = care("check");
  expect(status).toBe(2);
  expect(output).toContain("Install bubblewrap");
  expect(output).toContain("Permission denied");
  expect(output).not.toContain("BROKEN");
});

test("an agent that is not installed is explained", () => {
  const env = { ...process.env, PATH: "/usr/bin:/bin", CODEX_HOME: join(root, "home") };
  const args = [CLI, "check", "--agent", "codex", "--dir", join(root, "expectations")];
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { env, encoding: "utf8" });
  expect(status).toBe(2);
  expect(stdout + stderr).toContain("codex is not installed");
});

test("usage errors exit 2 without a stack trace", () => {
  for (const args of [["nonsense"], ["check", "--runs", "0"], ["check", "missing"], ["check", "--unknown"]]) {
    const { status, output } = care(...args);
    expect(status).toBe(2);
    expect(output).not.toContain("    at ");
  }
});
