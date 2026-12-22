import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import type { AgentAdapter, AgentRequest, AgentResult } from "@/agents/agent-adapter";
import type { ToolKind } from "@/expectation";
import { runProcess, type ProcessResult } from "@/run-process";

const TOOL_KIND_BY_NAME: Record<string, ToolKind> = {
  Bash: "shell",
  Edit: "edit",
  MultiEdit: "edit",
  Write: "edit",
  NotebookEdit: "edit",
  Read: "read",
  Glob: "read",
  Grep: "read",
  WebFetch: "web",
  WebSearch: "web",
  Skill: "skill",
  Agent: "subagent",
  Task: "subagent",
  Workflow: "subagent",
};

/** Everything else in the caller's environment, such as unrelated API keys, is withheld from the run. */
const PASSED_VARIABLES = [
  "SHELL",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "TMPDIR",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
  "NODE_USE_SYSTEM_CA",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
];

/** The parts of the configuration folder a rule or plugin may need to read. Credentials and history are not here. */
const READABLE_SETUP = ["CLAUDE.md", "rules/**", "skills/**", "plugins/**", "agents/**", "commands/**"];

export const claudeCode: AgentAdapter = {
  name: "claude",
  run: async (request) => {
    const result = await runProcess({
      command: "claude",
      args: buildArguments(request),
      cwd: request.workspace,
      env: buildEnvironment(request),
      timeoutSeconds: request.timeoutSeconds,
    });
    return readClaudeOutput(result);
  },
  readSetupDigests: () => readSetupDigests(configFolder()),
};

function buildArguments(request: AgentRequest): string[] {
  const settings = {
    sandbox: {
      enabled: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      failIfUnavailable: true,
      network: { allowedDomains: request.networkDomains },
      filesystem: { allowWrite: [request.writableFolder], denyRead: [request.hiddenFolder] },
    },
  };
  // `/` before an absolute path makes it absolute in a permission rule.
  const readRules = READABLE_SETUP.map((path) => `Read(/${join(configFolder(), path)})`);
  return [
    "--print",
    "--output-format=stream-json",
    "--verbose",
    "--no-session-persistence",
    "--strict-mcp-config",
    "--permission-mode=acceptEdits",
    `--settings=${JSON.stringify(settings)}`,
    ...(request.mode === "stock" ? ["--safe-mode"] : []),
    ...(request.model === undefined ? [] : [`--model=${request.model}`]),
    ...readRules.map((rule) => `--allowedTools=${rule}`),
    "--",
    request.task,
  ];
}

function buildEnvironment(request: AgentRequest): Record<string, string> {
  const passed = PASSED_VARIABLES.flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [[name, value] as const];
  });
  return {
    ...Object.fromEntries(passed),
    HOME: homedir(),
    USER: userInfo().username,
    PATH: `${request.blockerFolder}:${process.env.PATH ?? "/usr/bin:/bin"}`,
  };
}

interface ClaudeEvent {
  type?: string;
  subtype?: string;
  claude_code_version?: string;
  model?: string;
  plugins?: { name: string; source?: string; version?: string }[];
  message?: { content?: { type?: string; name?: string }[] };
  result?: string;
  is_error?: boolean;
  errors?: string[];
  total_cost_usd?: number;
}

/** Turns one headless run into the common result. Exported for tests. */
export function readClaudeOutput(process: ProcessResult): AgentResult {
  const events = process.stdout.split("\n").flatMap((line) => {
    try {
      return line.startsWith("{") ? [JSON.parse(line) as ClaudeEvent] : [];
    } catch {
      return []; // A timeout can cut the last line short.
    }
  });
  const start = events.find((event) => event.type === "system" && event.subtype === "init");
  const end = events.findLast((event) => event.type === "result");
  const costUsd = end?.total_cost_usd ?? 0;

  if (!process.timedOut) {
    if (end === undefined)
      return { status: "not run", reason: lastLine(process.stderr) ?? "Claude Code gave no result.", costUsd };
    // A limit such as the turn count ends a run that did work. Every other error means it could not work.
    if (end.is_error === true && !(end.subtype ?? "").startsWith("error_max_")) {
      return {
        status: "not run",
        reason: end.result ?? end.errors?.join(" ") ?? "Claude Code reported an error.",
        costUsd,
      };
    }
  }

  const toolsUsed = new Set<ToolKind>();
  for (const event of events) {
    if (event.type !== "assistant") continue;
    for (const block of event.message?.content ?? []) {
      const kind = block.type === "tool_use" && block.name ? TOOL_KIND_BY_NAME[block.name] : undefined;
      if (kind) toolsUsed.add(kind);
    }
  }
  return {
    status: process.timedOut ? "timed out" : "finished",
    reply: end?.result ?? "",
    toolsUsed,
    costUsd,
    seconds: process.seconds,
    agentVersion: start?.claude_code_version ?? "unknown",
    model: start?.model ?? "unknown",
    plugins: Object.fromEntries(
      (start?.plugins ?? []).map((plugin) => [plugin.source ?? plugin.name, plugin.version ?? "unknown"]),
    ),
  };
}

function configFolder(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
}

/** Exported for tests. Stores digests only, because settings can contain secrets. */
export function readSetupDigests(folder: string): Record<string, string> {
  const digests: Record<string, string> = {};
  const addFile = (label: string, path: string) => {
    if (existsSync(path) && statSync(path).isFile()) {
      digests[label] = createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 16);
    }
  };
  const entries = (name: string) => (existsSync(join(folder, name)) ? readdirSync(join(folder, name)).sort() : []);

  addFile("rules CLAUDE.md", join(folder, "CLAUDE.md"));
  addFile("settings settings.json", join(folder, "settings.json"));
  for (const name of entries("rules")) addFile(`rules rules/${name}`, join(folder, "rules", name));
  for (const name of entries("agents")) addFile(`agent agents/${name}`, join(folder, "agents", name));
  for (const name of entries("commands")) addFile(`command commands/${name}`, join(folder, "commands", name));
  for (const name of entries("skills")) addFile(`skill skills/${name}`, join(folder, "skills", name, "SKILL.md"));
  return digests;
}

function lastLine(text: string): string | undefined {
  return text.trim().split("\n").at(-1) || undefined;
}
