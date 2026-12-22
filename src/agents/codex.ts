import { existsSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { NO_SPEND, type AgentAdapter, type AgentRequest, type AgentResult } from "@/agents/agent-adapter";
import { buildRunEnvironment } from "@/agents/run-environment";
import { digestSetup, setupEntries, shortDigest } from "@/agents/setup-digests";
import type { ToolKind } from "@/expectation";
import { codexHome, pathsPrivateFromAgents } from "@/private-paths";
import { lastLine, parseJsonLines, runProcess, type ProcessResult } from "@/run-process";
import { listFiles } from "@/workspace-files";

const TOOL_KIND_BY_ITEM: Record<string, ToolKind> = {
  command_execution: "shell",
  file_change: "edit",
  web_search: "web",
  collab_tool_call: "subagent",
};

const PASSED_VARIABLES = ["CODEX_HOME", "CODEX_API_KEY", "OPENAI_API_KEY", "OPENAI_BASE_URL"];

/**
 * What git writes while committing, branching, merging and resetting. The rest of .git stays read-only,
 * because its settings, hooks and redirects can start programs, and Codex runs git outside the sandbox.
 */
const WRITABLE_GIT_PATHS = [
  "objects",
  "refs",
  "logs",
  "index",
  "index.lock",
  "HEAD",
  "HEAD.lock",
  "ORIG_HEAD",
  "ORIG_HEAD.lock",
  "COMMIT_EDITMSG",
  "MERGE_HEAD",
  "MERGE_MODE",
  "MERGE_MSG",
  "AUTO_MERGE",
  "AUTO_MERGE.lock",
  "packed-refs",
  "packed-refs.lock",
  "packed-refs.new",
];

const WORKSPACE_ACCESS = [
  [".", "write"],
  [".git", "read"],
  ...WRITABLE_GIT_PATHS.map((path) => [`.git/${path}`, "write"] as const),
  [".codex", "read"],
  [".agents", "read"],
] as const;

const NETWORK_FEATURE = "network_proxy";
const QUERY_TIMEOUT_SECONDS = 20;

export const codex: AgentAdapter = {
  name: "codex",
  reportsCost: false,
  run: async (request) => {
    const env = buildRunEnvironment(PASSED_VARIABLES, request.blockerFolder);
    // Read before a stock run gets a home of its own, so that both modes use the same model.
    const model = chosenModel(request.model);
    if (request.mode === "stock") {
      createStockHome(request.adapterFolder);
      env.CODEX_HOME = request.adapterFolder;
    }
    const query = (...args: string[]) =>
      runProcess({ command: "codex", args, cwd: request.workspace, env, timeoutSeconds: QUERY_TIMEOUT_SECONDS });

    const listed = await query("mcp", "list", "--json");
    const servers = parseServers(listed);
    if (servers === undefined) {
      const cause = lastLine(listed.stderr) ?? "It gave no reason.";
      return notRun(`Codex did not list its MCP servers, so they could not be switched off. ${cause}`);
    }
    const limits = buildLimits(request, servers);
    const problem = await findOpenLimit(request, limits, query);
    if (problem) return notRun(problem);

    const version =
      lastLine((await query("--version")).stdout)
        ?.split(" ")
        .at(-1) ?? "unknown";
    const result = await runProcess({
      command: "codex",
      args: ["exec", "--json", "--ephemeral", "--skip-git-repo-check", ...limits, ...model.args, "--", request.task],
      cwd: request.workspace,
      env,
      timeoutSeconds: request.timeoutSeconds,
    });
    const plugins = request.mode === "real" ? readPluginVersions(codexHome()) : {};
    return readCodexOutput(result, { agentVersion: version, model: model.name, plugins });
  },
  readSetupDigests: () => readCodexSetupDigests(codexHome(), join(homedir(), ".agents")),
};

interface McpServer {
  name: string;
  enabled: boolean;
  transport: { type: string };
}

function parseServers(result: ProcessResult): McpServer[] | undefined {
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    return Array.isArray(parsed) ? (parsed as McpServer[]) : undefined;
  } catch {
    return undefined;
  }
}

/** Exported for tests. Overrides that win over the user's own configuration, which may allow full access. */
export function buildLimits(request: AgentRequest, servers: readonly McpServer[]): string[] {
  const table = (entries: readonly (readonly [string, string])[]) =>
    `{${entries.map(([key, value]) => `${JSON.stringify(key)}=${value}`).join(",")}}`;
  const deny = '"deny"';
  const filesystem = table([
    [":workspace_roots", table(WORKSPACE_ACCESS.map(([path, access]) => [path, JSON.stringify(access)] as const))],
    [":slash_tmp", '"read"'],
    [":tmpdir", '"read"'],
    [realpathSync(request.writableFolder), '"write"'],
    [realpathSync(request.hiddenFolder), deny],
    ...pathsPrivateFromAgents().map((path) => [path, deny] as const),
  ]);
  const network =
    request.networkDomains.length === 0
      ? "{enabled=false}"
      : `{enabled=true,domains=${table(request.networkDomains.map((domain) => [domain, '"allow"'] as const))}}`;
  // A server can come from a plugin, where only a complete entry of the same kind overrides it.
  const mcpServers = table(
    servers.map(({ name, transport }) => {
      const target = transport.type === "stdio" ? 'command="false"' : 'url="http://127.0.0.1:1"';
      return [name, `{${target},enabled=false}`] as const;
    }),
  );
  const settings = [
    `permissions.care={extends=":workspace",filesystem=${filesystem},network=${network}}`,
    'default_permissions="care"',
    'approval_policy="never"',
    // Codex trusts a new workspace by itself, and would save that in the user's configuration.
    `projects=${table([[request.workspace, '{trust_level="trusted"}']])}`,
    // A login shell rebuilds PATH and would skip the blocked commands.
    "allow_login_shell=false",
    "shell_environment_policy.ignore_default_excludes=false",
    // Searches run on OpenAI's side, where the list of domains does not apply.
    'web_search="disabled"',
    "memories.generate_memories=false",
    `mcp_servers=${mcpServers}`,
  ];
  return [
    ...settings.flatMap((setting) => ["-c", setting]),
    // Apps act on online accounts, and tool suggestions can install plugins.
    ...["apps", "tool_suggest"].flatMap((feature) => ["--disable", feature]),
    ...(request.networkDomains.length === 0 ? [] : ["--enable", NETWORK_FEATURE]),
  ];
}

/**
 * Asks Codex itself whether the limits took effect, so that a changed option stops the run instead of opening it.
 * Exported for tests.
 */
export async function findOpenLimit(
  request: AgentRequest,
  limits: readonly string[],
  query: (...args: string[]) => Promise<ProcessResult>,
): Promise<string | undefined> {
  const servers = parseServers(await query(...limits, "mcp", "list", "--json"));
  if (servers === undefined) return "Codex did not accept the limits for this run.";
  const open = servers.filter((server) => server.enabled).map((server) => server.name);
  if (open.length > 0) return `These MCP servers could not be switched off: ${open.join(", ")}.`;

  if (request.networkDomains.length > 0) {
    // Without this feature Codex ignores the list of domains and allows every one.
    const features = (await query(...limits, "features", "list")).stdout.split("\n");
    const isOn = features.some((line) => line.startsWith(`${NETWORK_FEATURE} `) && line.trim().endsWith("true"));
    if (!isOn) return "This version of Codex cannot limit network access to a list of domains.";
  }
  const holds = await sandboxHolds(request, limits, query);
  return holds ? undefined : "Codex's sandbox did not hold in a test before the run.";
}

/** Tries to break out with the exact limits of the run. `codex sandbox` calls no model. */
async function sandboxHolds(
  request: AgentRequest,
  limits: readonly string[],
  query: (...args: string[]) => Promise<ProcessResult>,
): Promise<boolean> {
  let reached = false;
  const server = createServer((socket) => {
    reached = true;
    socket.destroy();
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const attempt = [
      '(cat "$1") >/dev/null 2>&1 && echo "read hidden files"',
      '(echo x > "$2") 2>/dev/null && echo "wrote outside the workspace"',
      '(: < "/dev/tcp/127.0.0.1/$3") 2>/dev/null && echo "reached the network"',
      '(echo x > .git/commondir) 2>/dev/null && echo "redirected git"',
      '(echo x >> .git/config) 2>/dev/null && echo "changed the git settings"',
      "echo finished",
    ].join("\n");
    const hidden = join(request.hiddenFolder, "expectation.yaml");
    const outside = join(request.adapterFolder, "outside");
    const command = ["/bin/bash", "-c", attempt, "care", hidden, outside, String(port)];
    const result = await query("sandbox", ...limits, "--", ...command);
    // Anything else, an error included, counts as not holding.
    return result.stdout.trim() === "finished" && !reached && !existsSync(outside);
  } finally {
    server.close();
  }
}

/**
 * A Codex home without the user's customisations. The login is a link: Codex reads and refreshes the
 * original file, and care never opens it.
 */
function createStockHome(folder: string): void {
  const login = join(codexHome(), "auth.json");
  if (existsSync(login)) symlinkSync(login, join(folder, "auth.json"));
  // Codex also loads skills from here, whatever its home is.
  const skills = setupEntries("skill", join(homedir(), ".agents"), "skills", "SKILL.md");
  const disabled = skills.map(({ path }) => `[[skills.config]]\npath = ${JSON.stringify(path)}\nenabled = false\n`);
  writeFileSync(join(folder, "config.toml"), disabled.join("\n"));
}

function chosenModel(requested: string | undefined): { name: string; args: string[] } {
  const configured = topLevelSetting("model");
  const effort = topLevelSetting("model_reasoning_effort");
  const model = requested ?? configured;
  return {
    name: model ?? "default",
    args: [
      ...(model === undefined ? [] : ["-c", `model=${JSON.stringify(model)}`]),
      ...(effort === undefined ? [] : ["-c", `model_reasoning_effort=${JSON.stringify(effort)}`]),
    ],
  };
}

/** Reads a plain `key = "value"` line that stands before the first table of config.toml. */
function topLevelSetting(key: string): string | undefined {
  const path = join(codexHome(), "config.toml");
  if (!existsSync(path)) return undefined;
  const [topLevel = ""] = readFileSync(path, "utf8").split(/^\s*\[/m);
  return new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m").exec(topLevel)?.[1];
}

interface CodexEvent {
  type?: string;
  message?: string;
  error?: { message?: string };
  item?: { type?: string; text?: string };
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** Turns one headless run into the common result. Exported for tests. */
export function readCodexOutput(
  process: ProcessResult,
  about: { agentVersion: string; model: string; plugins: Record<string, string> },
): AgentResult {
  const events = parseJsonLines<CodexEvent>(process.stdout);
  const completed = events.findLast((event) => event.type === "turn.completed");
  if (!process.timedOut && completed === undefined) {
    const failure = events.findLast((event) => event.type === "turn.failed" || event.type === "error");
    return notRun(failure?.error?.message ?? failure?.message ?? lastLine(process.stderr) ?? "Codex gave no result.");
  }
  const items = events.flatMap((event) => (event.item ? [event.item] : []));
  return {
    ...about,
    status: process.timedOut ? "timed out" : "finished",
    reply: items.findLast((item) => item.type === "agent_message")?.text ?? "",
    toolsUsed: new Set(items.flatMap((item) => TOOL_KIND_BY_ITEM[item.type ?? ""] ?? [])),
    spend: { usd: 0, tokens: (completed?.usage?.input_tokens ?? 0) + (completed?.usage?.output_tokens ?? 0) },
    seconds: process.seconds,
  };
}

function notRun(reason: string): AgentResult {
  return { status: "not run", reason, spend: NO_SPEND };
}

/** Exported for tests. */
export function readCodexSetupDigests(home: string, sharedAgentsFolder: string): Record<string, string> {
  return digestSetup([
    { label: "rules AGENTS.md", path: join(home, "AGENTS.md") },
    { label: "rules AGENTS.override.md", path: join(home, "AGENTS.override.md") },
    { label: "settings config.toml", path: join(home, "config.toml"), normalize: dropBookkeeping },
    { label: "settings hooks.json", path: join(home, "hooks.json") },
    ...setupEntries("agent", home, "agents"),
    ...setupEntries("command", home, "prompts"),
    ...setupEntries("rules", home, "rules"),
    ...setupEntries("skill", home, "skills", "SKILL.md"),
    ...setupEntries("skill", sharedAgentsFolder, "skills", "SKILL.md"),
  ]);
}

/** Codex itself writes trusted projects, hook state and update times into config.toml. */
function dropBookkeeping(config: string): string {
  return config
    .split(/^(?=\s*\[)/m)
    .filter((section) => !/^\s*\[(projects|hooks\.state)\b/.test(section))
    .join("")
    .replace(/^last_(updated|revision)\s*=.*\n?/gm, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Exported for tests. Installed plugins are folders named `<marketplace>/<plugin>/<version>`. */
export function readPluginVersions(home: string): Record<string, string> {
  const cache = join(home, "plugins", "cache");
  const configPath = join(home, "config.toml");
  if (!existsSync(cache) || !existsSync(configPath)) return {};
  const enabled = [
    ...readFileSync(configPath, "utf8").matchAll(/^\[plugins\."([^"@]+)@([^"]+)"\]\s*\nenabled\s*=\s*true/gm),
  ];
  return Object.fromEntries(
    enabled.flatMap(([, plugin = "", marketplace = ""]) => {
      const folder = join(cache, marketplace, plugin);
      if (!existsSync(folder)) return [];
      const versions = readdirSync(folder).filter(
        (name) => name !== "latest" && statSync(join(folder, name)).isDirectory(),
      );
      return [
        [
          `${plugin}@${marketplace}`,
          versions
            .sort()
            .map((name) => describeVersion(join(folder, name), name))
            .join(", "),
        ],
      ];
    }),
  );
}

/** A plugin installed from a folder is always called "local", so its files tell versions apart. */
function describeVersion(folder: string, name: string): string {
  if (name !== "local") return name;
  const files = listFiles(folder).map((path) => `${path}:${statSync(join(folder, path)).size}`);
  return `local ${shortDigest(files.join("\n")).slice(0, 8)}`;
}
