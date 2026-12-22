import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Expectation } from "@/expectation";
import { listFiles } from "@/workspace-files";

export interface Workspace {
  /** The folder the agent works in. */
  folder: string;
  /** Holds everything belonging to one run and is deleted with it. */
  base: string;
  /** Tells the original folder from one that the agent put in its place. */
  identity: string | undefined;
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
    identity: identify(folder),
    scratch: join(base, "scratch"),
    dispose: () => rmSync(base, { recursive: true, force: true }),
  };
}

/**
 * Moves the workspace to a path that the agent's sandbox may not write to. A process can outlive the agent,
 * and would otherwise be able to change files between a check and its use. Returns undefined when the agent
 * removed its workspace or put something else in its place, such as a link to another folder.
 */
export function takeFromAgent(workspace: Workspace): Workspace | undefined {
  if (identify(workspace.folder) === undefined) return undefined;
  const folder = join(workspace.base, "finished");
  renameSync(workspace.folder, folder);
  // Checked after the move, when it can no longer change.
  return identify(folder) === workspace.identity ? { ...workspace, folder } : undefined;
}

function identify(folder: string): string | undefined {
  const status = lstatSync(folder, { throwIfNoEntry: false });
  return status?.isDirectory() ? `${status.dev}:${status.ino}` : undefined;
}

/**
 * Copies files over what an agent left. The agent may have replaced a folder with a link to somewhere else,
 * so anything in the way that is not a real folder is removed first, and nothing is written through a link.
 */
export function copyIntoWorkspace(source: string, workspace: string): void {
  for (const path of listFiles(source)) {
    const parts = path.split("/");
    for (let depth = 1; depth <= parts.length; depth++) {
      const target = join(workspace, ...parts.slice(0, depth));
      const isFolder = lstatSync(target, { throwIfNoEntry: false })?.isDirectory() === true;
      if (depth < parts.length && isFolder) continue;
      rmSync(target, { recursive: true, force: true });
      if (depth < parts.length) mkdirSync(target);
      else copyFileSync(join(source, path), target);
    }
  }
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
