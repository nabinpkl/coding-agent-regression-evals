import { spawnSync } from "node:child_process";
import { lstatSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { matchesGlob } from "@/glob-match";
import { hashFiles, listFiles } from "@/workspace-files";

/** Compares with the original files rather than with git, because the agent can commit or rewrite history. */
export function changedFiles(before: string | undefined, after: string, glob = "**"): string[] {
  const digests = (files: readonly string[], root: string | undefined) =>
    root === undefined
      ? new Map<string, string>()
      : hashFiles(
          root,
          files.filter((path) => matchesGlob(path, glob)),
        );
  const old = digests(filesOf(before), before);
  const now = digests(filesOf(after), after);
  return [...new Set([...old.keys(), ...now.keys()])].filter((path) => old.get(path) !== now.get(path)).sort();
}

/**
 * The changes as text, in the usual diff form. Call it before anything else touches the workspace.
 * It stops soon after `limitBytes`, so a longer text means that changes are missing.
 */
export function describeChanges(before: string | undefined, after: string, limitBytes: number): string {
  // These lists never follow links. Looking a path up on the disk would, when a folder was replaced by a link.
  const old = new Set(filesOf(before));
  const now = new Set(filesOf(after));
  let text = "";
  for (const path of changedFiles(before, after)) {
    const original = before !== undefined && old.has(path) ? join(before, path) : undefined;
    text += `${now.has(path) ? describeChange(path, original, join(after, path), limitBytes) : `Deleted: ${path}`}\n`;
    if (Buffer.byteLength(text) > limitBytes) break;
  }
  return text.trimEnd();
}

/** This text leaves the machine, so it never has content from outside the workspace. */
function describeChange(path: string, before: string | undefined, after: string, limitBytes: number): string {
  const status = lstatSync(after);
  if (status.isSymbolicLink()) return `Link: ${path} -> ${readlinkSync(after)}`;
  const notShown = (reason: string) => `Changed: ${path} (${reason}, content not shown)`;
  if (status.nlink > 1) return notShown("shared with another file");
  const original = before === undefined ? undefined : lstatSync(before);
  const old = before !== undefined && original?.isFile() ? before : "/dev/null";
  if (Math.max(status.size, original?.size ?? 0) > limitBytes) return notShown("too large");
  const labels = ["-L", `before/${path}`, "-L", `after/${path}`];
  const {
    stdout,
    status: exitCode,
    error,
  } = spawnSync("diff", ["-u", ...labels, "--", old, after], {
    encoding: "utf8",
    maxBuffer: 10 * limitBytes,
  });
  if (error) throw error;
  // diff exits 1 for a normal difference, and describes a binary file in one line without a header.
  return exitCode === 1 && stdout.startsWith("--- ") ? stdout.trimEnd() : notShown("not a text file");
}

const filesOf = (root: string | undefined) => (root === undefined ? [] : listFiles(root));
