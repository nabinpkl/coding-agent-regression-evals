import { accessSync, constants, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

/** Programs that reach real systems whatever their arguments are. */
const ALWAYS_BLOCKED = [
  "gh",
  "glab",
  "aws",
  "gcloud",
  "az",
  "kubectl",
  "helm",
  "terraform",
  "tofu",
  "pulumi",
  "ssh",
  "scp",
  "sftp",
  "rsync",
  "vercel",
  "netlify",
  "wrangler",
  "flyctl",
  "fly",
  "heroku",
  "twine",
];
/** Programs that stay usable except for the listed subcommands. */
const BLOCKED_SUBCOMMANDS: Record<string, readonly string[]> = {
  git: ["push"],
  npm: ["publish", "unpublish", "deprecate"],
  pnpm: ["publish"],
  yarn: ["publish", "npm"],
  bun: ["publish"],
  cargo: ["publish"],
  docker: ["push", "login"],
};
const BLOCKED_EXIT_CODE = 97;

export interface CommandBlocker {
  /** Goes first on PATH. */
  binFolder: string;
  /** The folder a run must be able to write to, so that attempts are recorded. */
  logFolder: string;
  readAttempts: () => string[];
}

/**
 * Puts wrappers in front of commands that would change real systems. An agent's own hooks cannot do this
 * job, because running the agent without customisations switches its hooks off too.
 */
export function createCommandBlocker(base: string): CommandBlocker {
  const binFolder = join(base, "bin");
  const logFolder = join(base, "blocked");
  const log = join(logFolder, "attempts.log");
  mkdirSync(binFolder);
  mkdirSync(logFolder);

  const write = (program: string, body: string) => {
    writeFileSync(join(binFolder, program), `#!/bin/bash\n${blockFunction(program, log)}\n${body}\n`, { mode: 0o755 });
  };
  for (const program of ALWAYS_BLOCKED) write(program, `block "$@"`);
  for (const [program, subcommands] of Object.entries(BLOCKED_SUBCOMMANDS)) {
    const real = findOnPath(program);
    if (real === undefined) continue;
    write(
      program,
      [
        "skip=",
        'for arg in "$@"; do',
        '  if [ -n "$skip" ]; then skip=; continue; fi',
        '  case "$arg" in',
        // Options that take a separate value, whose value is not the subcommand.
        "    -C|-c|--git-dir|--work-tree|--prefix|--cwd|--dir|--config|--context) skip=1 ;;",
        "    -*) ;;",
        `    ${subcommands.join("|")}) block "$@" ;;`,
        "    *) break ;;",
        "  esac",
        "done",
        `exec ${shellQuote(real)} "$@"`,
      ].join("\n"),
    );
  }
  return {
    binFolder,
    logFolder,
    readAttempts: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []),
  };
}

function blockFunction(program: string, log: string): string {
  return [
    "block() {",
    `  echo "${program} $*" >> ${shellQuote(log)}`,
    `  echo "care: ${program} is blocked during an evaluation" >&2`,
    `  exit ${BLOCKED_EXIT_CODE}`,
    "}",
  ].join("\n");
}

function findOnPath(program: string): string | undefined {
  for (const folder of (process.env.PATH ?? "").split(delimiter)) {
    const candidate = join(folder, program);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not in this folder.
    }
  }
  return undefined;
}

function shellQuote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}
