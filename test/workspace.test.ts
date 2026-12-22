import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { loadExpectations } from "@/expectation";
import { copyIntoWorkspace, createWorkspace, takeFromAgent } from "@/workspace";
import { temporaryFolder } from "./temporary-folder";

const read = (...path: string[]) => readFileSync(join(...path), "utf8");

test("copies over what is there and keeps the other files", () => {
  const source = temporaryFolder({ "tests/a.txt": "check", "tests/deep/b.txt": "check" });
  const workspace = temporaryFolder({ "tests/a.txt": "from the agent", "tests/other.txt": "kept" });
  copyIntoWorkspace(source, workspace);
  expect(read(workspace, "tests/a.txt")).toBe("check");
  expect(read(workspace, "tests/deep/b.txt")).toBe("check");
  expect(read(workspace, "tests/other.txt")).toBe("kept");
});

test("never writes outside the workspace through a link", () => {
  const source = temporaryFolder({ "tests/a.txt": "check", "b.txt": "check" });
  const outside = temporaryFolder({ "a.txt": "original", "b.txt": "original" });
  const workspace = temporaryFolder();
  symlinkSync(outside, join(workspace, "tests"));
  symlinkSync(join(outside, "b.txt"), join(workspace, "b.txt"));
  copyIntoWorkspace(source, workspace);
  expect([read(outside, "a.txt"), read(outside, "b.txt")]).toEqual(["original", "original"]);
  expect(read(workspace, "tests/a.txt")).toBe("check");
  expect(lstatSync(join(workspace, "tests")).isDirectory()).toBe(true);
});

test("replaces a file that is in the way of a folder, and a folder in the way of a file", () => {
  const source = temporaryFolder({ "tests/a.txt": "check", "b.txt": "check" });
  const workspace = temporaryFolder({ tests: "a file" });
  mkdirSync(join(workspace, "b.txt"));
  copyIntoWorkspace(source, workspace);
  expect(read(workspace, "tests/a.txt")).toBe("check");
  expect(existsSync(join(workspace, "b.txt")) && read(workspace, "b.txt")).toBe("check");
});

describe.skipIf(process.platform !== "darwin")("takeFromAgent, with the macOS sandbox", () => {
  /** Runs a command as an agent would: it may write only to its workspace. */
  function afterAgent(command: string) {
    const [expectation] = loadExpectations(
      temporaryFolder({ "sample/expectation.yaml": "task: t\nexpect: [{exists: a}]\n", "sample/repo/a.txt": "" }),
    );
    if (!expectation) throw new Error("The sample did not load.");
    const workspace = createWorkspace(expectation);
    const { folder } = workspace;
    const profile = `(version 1)(allow default)(deny file-write*)(allow file-write* (subpath "${folder}") (literal "/dev/null"))`;
    spawnSync("/usr/bin/sandbox-exec", ["-p", profile, "/bin/sh", "-c", command, "sh", folder], { cwd: folder });
    return workspace;
  }

  test("a process that outlives the agent cannot change a finished workspace", async () => {
    const workspace = afterAgent("(for i in $(seq 40); do echo x >> a.txt; sleep 0.05; done) >/dev/null 2>&1 &");
    await Bun.sleep(200);
    const finished = takeFromAgent(workspace);
    if (!finished) throw new Error("The workspace was not taken.");
    const size = () => statSync(join(finished.folder, "a.txt")).size;
    await Bun.sleep(100);
    const before = size();
    expect(before).toBeGreaterThan(0);
    await Bun.sleep(300);
    expect(size()).toBe(before);
    expect(existsSync(workspace.folder)).toBe(false);
    workspace.dispose();
  });

  test("a workspace that was replaced by a link is refused", () => {
    const outside = temporaryFolder({ "a.txt": "original" });
    const workspace = afterAgent(`cd / && rm -rf "$1" && ln -s '${outside}' "$1"`);
    expect(lstatSync(workspace.folder).isSymbolicLink()).toBe(true);
    expect(takeFromAgent(workspace)).toBeUndefined();
    workspace.dispose();
    expect(read(outside, "a.txt")).toBe("original");
  });

  test("a workspace that was removed or made anew is refused", () => {
    for (const command of ['cd / && rm -rf "$1"', 'cd / && rm -rf "$1" && mkdir "$1"']) {
      const workspace = afterAgent(command);
      expect(takeFromAgent(workspace)).toBeUndefined();
      workspace.dispose();
    }
  });
});
