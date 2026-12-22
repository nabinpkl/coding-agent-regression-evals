import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { pathsPrivateFromChecks } from "@/private-paths";
import { runProcess, type ProcessResult } from "@/run-process";

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/**
 * Runs a check command. It may execute code the agent wrote, after the agent's own sandbox has ended,
 * so it gets no network, may write only to the workspace, and cannot read common credential folders.
 */
export function runConfinedCommand(
  command: string,
  workspace: string,
  scratch: string,
  timeoutSeconds: number,
): Promise<ProcessResult> {
  if (process.platform !== "darwin" || !existsSync(SANDBOX_EXEC)) {
    throw new Error("`run` checks need the macOS sandbox. Other systems are not supported yet.");
  }
  mkdirSync(scratch, { recursive: true });
  return runProcess({
    command: SANDBOX_EXEC,
    args: ["-p", sandboxProfile(workspace, scratch), "/bin/sh", "-c", command],
    cwd: workspace,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: homedir(), TMPDIR: scratch, LANG: "en_US.UTF-8", CI: "1" },
    timeoutSeconds,
  });
}

function sandboxProfile(workspace: string, scratch: string): string {
  const quote = (path: string) => `"${path.replace(/[\\"]/g, "\\$&")}"`;
  const privatePaths = pathsPrivateFromChecks()
    .map((path) => `(subpath ${quote(path)})`)
    .join(" ");
  return [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    "(deny file-write*)",
    `(allow file-write* (subpath ${quote(workspace)}) (subpath ${quote(scratch)}) (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))`,
    `(deny file-read* ${privatePaths})`,
  ].join("\n");
}
