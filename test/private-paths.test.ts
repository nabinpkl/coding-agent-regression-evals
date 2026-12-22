import { afterEach, expect, test } from "bun:test";
import { mkdirSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathsPrivateFromAgents, pathsPrivateFromChecks } from "@/private-paths";
import { temporaryFolder } from "./temporary-folder";

const before = { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME };

function setHomes(claude: string | undefined, codex: string | undefined): void {
  if (claude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = claude;
  if (codex === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = codex;
}

afterEach(() => setHomes(before.claude, before.codex));

test("the usual agent folders stay private when others are configured", () => {
  setHomes("/elsewhere/claude", "/elsewhere/codex");
  expect(pathsPrivateFromChecks()).toEqual(
    expect.arrayContaining([
      join(homedir(), ".claude"),
      join(homedir(), ".codex"),
      "/elsewhere/claude",
      "/elsewhere/codex",
    ]),
  );
  expect(pathsPrivateFromAgents()).toEqual(
    expect.arrayContaining([
      join(homedir(), ".codex/auth.json"),
      "/elsewhere/codex/auth.json",
      "/elsewhere/claude/projects",
    ]),
  );
});

test("a linked folder is private under its real path too, before its files exist", () => {
  const root = temporaryFolder();
  mkdirSync(join(root, "real"));
  symlinkSync(join(root, "real"), join(root, "link"));
  setHomes(undefined, join(root, "link"));
  expect(pathsPrivateFromAgents()).toEqual(
    expect.arrayContaining([join(root, "link/auth.json"), join(root, "real/auth.json")]),
  );
});
