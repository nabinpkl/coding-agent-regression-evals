import { spawn } from "node:child_process";

export interface ProcessResult {
  /** Undefined when the process was killed or never started. */
  exitCode: number | undefined;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  seconds: number;
}

export interface ProcessRequest {
  command: string;
  args: readonly string[];
  cwd: string;
  env: Record<string, string>;
  timeoutSeconds: number;
}

/** Reads JSON lines and skips anything else. A timeout can cut the last line short. */
export function parseJsonLines<T>(text: string): T[] {
  return text.split("\n").flatMap((line) => {
    try {
      return line.startsWith("{") ? [JSON.parse(line) as T] : [];
    } catch {
      return [];
    }
  });
}

export function lastLine(text: string): string | undefined {
  return text.trim().split("\n").at(-1) || undefined;
}

const KILL_GRACE_MS = 3000;

/** Runs a program in its own process group, so a timeout also ends everything it started. */
export function runProcess(request: ProcessRequest): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(request.command, request.args, {
      cwd: request.cwd,
      env: request.env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));

    const signalGroup = (signal: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, signal);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    };
    let forceKill: NodeJS.Timeout | undefined;
    const deadline = setTimeout(() => {
      timedOut = true;
      signalGroup("SIGTERM");
      forceKill = setTimeout(() => signalGroup("SIGKILL"), KILL_GRACE_MS);
    }, request.timeoutSeconds * 1000);
    const interrupted = () => {
      signalGroup("SIGKILL");
      process.exit(130);
    };
    process.once("SIGINT", interrupted);

    const stopWatching = () => {
      clearTimeout(deadline);
      clearTimeout(forceKill);
      process.off("SIGINT", interrupted);
    };
    child.on("error", (error: NodeJS.ErrnoException) => {
      stopWatching();
      if (error.code !== "ENOENT") return reject(error);
      const stderr = `${request.command} is not installed.`;
      resolve({ exitCode: undefined, stdout: "", stderr, timedOut: false, seconds: 0 });
    });
    child.on("close", (code) => {
      stopWatching();
      // Nothing the run started may outlive it.
      signalGroup("SIGKILL");
      const seconds = Math.round((performance.now() - started) / 100) / 10;
      resolve({ exitCode: code ?? undefined, stdout, stderr, timedOut, seconds });
    });
  });
}
