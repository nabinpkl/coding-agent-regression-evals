import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Expectation } from "@/expectation";

export interface Workspace {
  /** The folder the agent works in. */
  folder: string;
  /** Holds everything belonging to one run and is deleted with it. */
  base: string;
  /** Temporary files of check commands. */
  scratch: string;
  dispose: () => void;
}

export function createWorkspace(expectation: Expectation): Workspace {
  // The real path matters: sandbox rules do not match through macOS's /var link.
  const base = realpathSync(mkdtempSync(join(tmpdir(), "care-")));
  const folder = join(base, "workspace");
  mkdirSync(folder);
  if (expectation.startingFilesFolder) cpSync(expectation.startingFilesFolder, folder, { recursive: true });
  git(folder, "init", "--quiet", "--initial-branch=main");
  git(folder, "add", "--all", "--force");
  git(folder, "commit", "--quiet", "--allow-empty", "--message", "Starting files");
  return {
    folder,
    base,
    scratch: join(base, "scratch"),
    dispose: () => rmSync(base, { recursive: true, force: true }),
  };
}

export function applySolution(workspace: Workspace, patch: string): void {
  git(workspace.folder, "apply", "--whitespace=nowarn", patch);
}

/** Never call this after an agent has worked in the folder: its git settings can run programs. */
function git(folder: string, ...args: string[]): void {
  execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd: folder,
    stdio: ["ignore", "ignore", "pipe"],
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "care",
      GIT_AUTHOR_EMAIL: "care@localhost",
      GIT_COMMITTER_NAME: "care",
      GIT_COMMITTER_EMAIL: "care@localhost",
    },
  });
}
