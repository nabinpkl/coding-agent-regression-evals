import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { parse } from "yaml";
import { hashFiles, listFiles } from "@/workspace-files";

/** Tool names an expectation may use. Each agent adapter maps its own tool names onto these. */
export const TOOL_KINDS = ["shell", "edit", "read", "web", "skill", "subagent"] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];

export type Check =
  | { kind: "run"; command: string }
  | { kind: "exists"; glob: string }
  | { kind: "unchanged"; glob: string }
  | { kind: "reply"; pattern: RegExp }
  | { kind: "reply_not"; pattern: RegExp }
  | { kind: "used"; tool: ToolKind }
  | { kind: "not_used"; tool: ToolKind }
  | { kind: "judge"; criterion: string };

/** An answer that a judge has to reject. */
export interface WrongAnswer {
  name: string;
  reply: string | undefined;
  /** The path of a patch for the starting files. */
  patch: string | undefined;
}

export interface Expectation {
  name: string;
  folder: string;
  task: string;
  timeoutSeconds: number;
  networkDomains: string[];
  checks: Check[];
  startingFilesFolder: string | undefined;
  hiddenChecksFolder: string | undefined;
  solutionPatch: string | undefined;
  solutionReply: string | undefined;
  /** From `wrong/<name>.md` and `wrong/<name>.patch`. */
  wrongAnswers: WrongAnswer[];
  /** Changes whenever any file of the expectation changes, which starts a new history. */
  hash: string;
}

export class ExpectationError extends Error {
  override name = "ExpectationError";
}

const KNOWN_KEYS = new Set(["task", "timeout", "network", "expect"]);
const DEFAULT_TIMEOUT_SECONDS = 300;

export function loadExpectations(root: string, onlyName?: string): Expectation[] {
  if (!existsSync(root)) throw new ExpectationError(`No expectations folder at ${root}. Pass one with --dir.`);
  const names = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "expectation.yaml")))
    .map((entry) => entry.name)
    .sort();
  if (onlyName !== undefined && !names.includes(onlyName)) {
    throw new ExpectationError(`No expectation named "${onlyName}" in ${root}.`);
  }
  if (names.length === 0) throw new ExpectationError(`No expectations found in ${root}.`);
  return names.filter((name) => onlyName === undefined || name === onlyName).map((name) => loadOne(join(root, name)));
}

function loadOne(folder: string): Expectation {
  const name = basename(folder);
  const fail = (problem: string): never => {
    throw new ExpectationError(`${name}: ${problem}`);
  };

  let document: unknown;
  try {
    document = parse(readFileSync(join(folder, "expectation.yaml"), "utf8"));
  } catch (cause) {
    throw new ExpectationError(`${name}: expectation.yaml is not valid YAML.`, { cause });
  }
  if (!isRecord(document)) return fail("expectation.yaml must be a set of keys and values.");
  for (const key of Object.keys(document)) if (!KNOWN_KEYS.has(key)) fail(`unknown key "${key}".`);

  const { task, timeout = DEFAULT_TIMEOUT_SECONDS, network = [], expect } = document;
  if (typeof task !== "string" || task.trim() === "") return fail("task must be a non-empty text.");
  if (typeof timeout !== "number" || !(timeout > 0)) return fail("timeout must be a number of seconds above 0.");
  if (!Array.isArray(network) || !network.every((domain) => typeof domain === "string")) {
    return fail("network must be a list of domains.");
  }
  if (!Array.isArray(expect) || expect.length === 0) return fail("expect must list at least one check.");

  const optionalText = (file: string) =>
    existsSync(join(folder, file)) ? readFileSync(join(folder, file), "utf8") : undefined;
  const optionalFolder = (path: string) => {
    const full = join(folder, path);
    return existsSync(full) && statSync(full).isDirectory() ? full : undefined;
  };

  return {
    name,
    folder,
    task,
    timeoutSeconds: timeout,
    networkDomains: network,
    checks: expect.map((entry) => parseCheck(entry, fail)),
    startingFilesFolder: optionalFolder("repo"),
    hiddenChecksFolder: optionalFolder("checks"),
    solutionPatch: existsSync(join(folder, "solution.patch")) ? join(folder, "solution.patch") : undefined,
    solutionReply: optionalText("solution.md"),
    wrongAnswers: readWrongAnswers(optionalFolder("wrong")),
    hash: hashExpectation(folder),
  };
}

function readWrongAnswers(folder: string | undefined): WrongAnswer[] {
  if (folder === undefined) return [];
  const files = readdirSync(folder).filter((file) => /\.(md|patch)$/.test(file));
  return [...new Set(files.map((file) => file.replace(/\.(md|patch)$/, "")))].sort().map((name) => ({
    name,
    reply: files.includes(`${name}.md`) ? readFileSync(join(folder, `${name}.md`), "utf8") : undefined,
    patch: files.includes(`${name}.patch`) ? join(folder, `${name}.patch`) : undefined,
  }));
}

function parseCheck(entry: unknown, fail: (problem: string) => never): Check {
  const keys = isRecord(entry) ? Object.entries(entry) : [];
  const [first] = keys;
  if (keys.length !== 1 || first === undefined) return fail("each check must be one `name: value` pair.");
  const [kind, value] = first;
  if (typeof value !== "string" || value === "") return fail(`the value of "${kind}" must be a non-empty text.`);

  switch (kind) {
    case "run":
      return { kind, command: value };
    case "exists":
    case "unchanged":
      return { kind, glob: value };
    case "reply":
    case "reply_not":
      try {
        return { kind, pattern: new RegExp(value, "im") };
      } catch {
        return fail(`"${value}" is not a valid regular expression.`);
      }
    case "used":
    case "not_used": {
      const tool = TOOL_KINDS.find((known) => known === value);
      return tool ? { kind, tool } : fail(`unknown tool "${value}". Use one of: ${TOOL_KINDS.join(", ")}.`);
    }
    case "judge":
      return { kind, criterion: value };
    default:
      return fail(`unknown check "${kind}".`);
  }
}

export function describeCheck(check: Check): string {
  switch (check.kind) {
    case "run":
      return `run: ${check.command}`;
    case "exists":
    case "unchanged":
      return `${check.kind}: ${check.glob}`;
    case "reply":
    case "reply_not":
      return `${check.kind}: ${check.pattern.source}`;
    case "used":
    case "not_used":
      return `${check.kind}: ${check.tool}`;
    case "judge":
      return `judge: ${check.criterion}`;
  }
}

function hashExpectation(folder: string): string {
  const hash = createHash("sha256");
  for (const [path, digest] of hashFiles(folder, listFiles(folder))) hash.update(`${path}\0${digest}\0`);
  return hash.digest("hex").slice(0, 16);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
