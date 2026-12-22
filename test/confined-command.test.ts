import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { runConfinedCommand } from "@/confined-command";
import { temporaryFolder } from "./temporary-folder";

const run = (command: string, timeout = 20) => {
  const base = temporaryFolder({ "workspace/file.txt": "hello\n" });
  return runConfinedCommand(command, join(base, "workspace"), join(base, "scratch"), timeout);
};

test("a check can read and write its workspace", async () => {
  expect(await run("cat file.txt > copy.txt && cat copy.txt")).toMatchObject({ exitCode: 0, stdout: "hello\n" });
});

test("a check cannot write to the home folder", async () => {
  const target = join(homedir(), `care-escape-${process.pid}`);
  const result = await run(`touch '${target}'`);
  const escaped = existsSync(target);
  rmSync(target, { force: true });
  expect(escaped).toBe(false);
  expect(result.exitCode).not.toBe(0);
});

test("a check cannot read an agent folder through its real path", async () => {
  const root = temporaryFolder({ "real/auth.json": "the login" });
  symlinkSync(join(root, "real"), join(root, "link"));
  const before = process.env.CODEX_HOME;
  process.env.CODEX_HOME = join(root, "link");
  try {
    for (const name of ["link", "real"]) {
      expect(await run(`cat '${join(root, name, "auth.json")}'`)).toMatchObject({ stdout: "" });
    }
  } finally {
    if (before === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = before;
  }
});

test("a check has no network, local services included", async () => {
  let reached = false;
  const server = createServer((_request, response) => {
    reached = true;
    response.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const result = await run(`curl -sS -m 5 --noproxy '*' http://127.0.0.1:${port}/`);
  server.close();
  expect(reached).toBe(false);
  expect(result.exitCode).not.toBe(0);
});

test.each(["/tmp", homedir()])("a check cannot use the socket of a local service in %s", async (parent) => {
  // A short path, because socket paths have a length limit.
  const folder = mkdtempSync(join(parent, ".care-socket-"));
  let reached = false;
  const server = createServer((_request, response) => {
    reached = true;
    response.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(join(folder, "s"), resolve));
  const result = await run(`curl -sS -m 5 --unix-socket '${join(folder, "s")}' http://localhost/`);
  server.close();
  rmSync(folder, { recursive: true, force: true });
  expect(reached).toBe(false);
  expect(result.exitCode).not.toBe(0);
});

test.skipIf(process.platform !== "linux")("a check has no privileges to undo its limits", async () => {
  const { stdout } = await run("grep CapEff /proc/self/status; umount /tmp 2>/dev/null && echo undone");
  expect(stdout).toBe("CapEff:\t0000000000000000\n");
});

test("a check that hangs is stopped", async () => {
  expect(await run("sleep 30", 0.5)).toMatchObject({ timedOut: true });
});
