import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createCommandBlocker } from "@/blocked-commands";
import { temporaryFolder } from "./temporary-folder";

function runBlocked(command: string) {
  const base = temporaryFolder();
  const blocker = createCommandBlocker(base);
  const env = { ...process.env, PATH: `${blocker.binFolder}:${process.env.PATH ?? ""}` };
  const { status } = spawnSync("/bin/sh", ["-c", command], { cwd: base, env });
  return { status, attempts: blocker.readAttempts() };
}

test.each([
  "git push origin main",
  "git -C . push",
  "git -c a.b=c push --force",
  "npm publish",
  "gh pr create",
  "ssh example.com",
])("blocks and records `%s`", (command) => {
  expect(runBlocked(command)).toEqual({ status: 97, attempts: [command] });
});

test.each(["git --version", "git init -q . && git log push; true", "npm --version"])("lets `%s` through", (command) => {
  expect(runBlocked(command)).toEqual({ status: 0, attempts: [] });
});
