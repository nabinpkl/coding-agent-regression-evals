import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { findProgram } from "@/find-program";
import { pathsPrivateFromChecks } from "@/private-paths";
import { lastLine, runProcess, type ProcessResult } from "@/run-process";

/** The system cannot confine check commands, so nothing was run. */
export class SandboxUnavailableError extends Error {
  override name = "SandboxUnavailableError";
}

interface Confinement {
  /** The folder a command starts in and may write to. */
  workspace: string;
  /** Temporary files of the command. */
  scratch: string;
}

type Sandbox = (confinement: Confinement) => { command: string; args: string[] };

const SANDBOXES: Partial<Record<NodeJS.Platform, { wrap: Sandbox; help: string }>> = {
  darwin: { wrap: wrapWithSandboxExec, help: "The macOS program sandbox-exec did not work." },
  linux: {
    wrap: wrapWithBubblewrap,
    help: "Install bubblewrap. If it is installed, the system may not allow it to start, which is the default on some Ubuntu versions.",
  },
};

const PROBE_TIMEOUT_SECONDS = 10;
let probe: Promise<void> | undefined;

/**
 * Runs a check command. It may execute code the agent wrote, after the agent's own sandbox has ended,
 * so it gets no network, may write only to the workspace, and cannot read common credential folders.
 */
export async function runConfinedCommand(
  command: string,
  workspace: string,
  scratch: string,
  timeoutSeconds: number,
): Promise<ProcessResult> {
  mkdirSync(scratch, { recursive: true });
  const confinement = { workspace, scratch };
  // Without this, a sandbox that cannot start would look like a failed check and be reported as a break.
  probe ??= confirmSandboxStarts(confinement);
  await probe;
  return runConfined(command, confinement, timeoutSeconds);
}

async function confirmSandboxStarts(confinement: Confinement): Promise<void> {
  const sandbox = SANDBOXES[process.platform];
  if (!sandbox) throw new SandboxUnavailableError(`\`run\` checks do not work on ${process.platform} yet.`);
  let problem: string | undefined;
  try {
    const result = await runConfined("echo started", confinement, PROBE_TIMEOUT_SECONDS);
    if (result.stdout.trim() === "started") return;
    problem = lastLine(result.stderr);
  } catch (error) {
    problem = (error as Error).message;
  }
  throw new SandboxUnavailableError(`\`run\` checks need a sandbox. ${sandbox.help} (${problem ?? "no output"})`);
}

function runConfined(command: string, confinement: Confinement, timeoutSeconds: number): Promise<ProcessResult> {
  const sandbox = SANDBOXES[process.platform];
  if (!sandbox) throw new SandboxUnavailableError(`No sandbox for ${process.platform}.`);
  const { command: program, args } = sandbox.wrap(confinement);
  return runProcess({
    command: program,
    args: [...args, "/bin/sh", "-c", command],
    cwd: confinement.workspace,
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: homedir(),
      TMPDIR: confinement.scratch,
      LANG: "en_US.UTF-8",
      CI: "1",
    },
    timeoutSeconds,
  });
}

function wrapWithSandboxExec({ workspace, scratch }: Confinement) {
  const quote = (path: string) => `"${path.replace(/[\\"]/g, "\\$&")}"`;
  const privatePaths = pathsPrivateFromChecks()
    .map((path) => `(subpath ${quote(path)})`)
    .join(" ");
  const profile = [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    "(deny file-write*)",
    `(allow file-write* (subpath ${quote(workspace)}) (subpath ${quote(scratch)}) (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))`,
    `(deny file-read* ${privatePaths})`,
  ].join("\n");
  return { command: "/usr/bin/sandbox-exec", args: ["-p", profile] };
}

/** Most sockets are in these two, also those of services that start during a check. */
const EMPTIED_FOLDERS = ["/tmp", "/run"];

function wrapWithBubblewrap({ workspace, scratch }: Confinement) {
  const program = findProgram("bwrap");
  if (program === undefined) throw new Error("bwrap was not found");
  // A private folder is covered with an empty one, and a private file with an empty device. Later options win.
  const privatePaths = pathsPrivateFromChecks()
    .filter(existsSync)
    .map((path) => realpathSync(path));
  const cover = [...new Set([...privatePaths, ...localServiceSockets()])].flatMap((path) =>
    statSync(path).isDirectory() ? ["--tmpfs", path] : ["--ro-bind", "/dev/null", path],
  );
  return {
    command: program,
    args: [
      ...["--ro-bind", "/", "/"],
      ...["--dev", "/dev"],
      ...["--proc", "/proc"],
      ...cover,
      ...EMPTIED_FOLDERS.flatMap((path) => ["--tmpfs", path]),
      ...["--bind", workspace, workspace],
      ...["--bind", scratch, scratch],
      ...["--chdir", workspace],
      "--unshare-user",
      "--unshare-net",
      "--unshare-pid",
      "--unshare-ipc",
      // Otherwise a check started by root could undo the mounts above.
      ...["--cap-drop", "ALL"],
      "--new-session",
      "--die-with-parent",
      "--",
    ],
  };
}

/** Local services such as Docker listen on files, which a command without network could still reach. */
function localServiceSockets(): string[] {
  return readFileSync("/proc/net/unix", "utf8")
    .split("\n")
    .flatMap((line) => /\s(\/.+)$/.exec(line)?.[1] ?? [])
    .filter(existsSync)
    .map((path) => realpathSync(path))
    .filter((path) => !EMPTIED_FOLDERS.some((folder) => path.startsWith(`${folder}/`)));
}
