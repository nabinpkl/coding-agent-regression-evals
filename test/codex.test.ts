import { expect, test } from "bun:test";
import { join } from "node:path";
import { buildLimits, readCodexOutput, readCodexSetupDigests, readPluginVersions } from "@/agents/codex";
import { temporaryFolder } from "./temporary-folder";

const ABOUT = { agentVersion: "1", model: "m", plugins: {} };
const output = (events: object[], timedOut = false) => ({
  exitCode: 0,
  stdout: events.map((event) => JSON.stringify(event)).join("\n"),
  stderr: "",
  timedOut,
  seconds: 1,
});

test("reads the last reply, the tools and the tokens", () => {
  const result = readCodexOutput(
    output([
      { type: "item.completed", item: { type: "agent_message", text: "I will look." } },
      { type: "item.started", item: { type: "command_execution", command: "ls" } },
      { type: "item.completed", item: { type: "collab_tool_call", tool: "spawn_agent" } },
      { type: "item.completed", item: { type: "agent_message", text: "Done." } },
      { type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5 } },
    ]),
    ABOUT,
  );
  expect(result).toMatchObject({
    status: "finished",
    reply: "Done.",
    toolsUsed: new Set(["shell", "subagent"]),
    spend: { usd: 0, tokens: 15 },
  });
});

test("a run without a completed turn did not run, unless it timed out", () => {
  expect(readCodexOutput(output([{ type: "error", message: "No access" }]), ABOUT)).toMatchObject({
    status: "not run",
    reason: "No access",
  });
  expect(readCodexOutput(output([], true), ABOUT).status).toBe("timed out");
});

function limitsFor(networkDomains: string[]): string {
  const base = temporaryFolder({ "blocked/log": "", "hidden/solution.md": "" });
  const request = {
    task: "t",
    mode: "real" as const,
    model: undefined,
    workspace: base,
    timeoutSeconds: 1,
    networkDomains,
    blockerFolder: base,
    writableFolder: join(base, "blocked"),
    hiddenFolder: join(base, "hidden"),
    adapterFolder: base,
  };
  return buildLimits(request, [{ name: "my-notes", enabled: true, transport: { type: "stdio" } }])
    .join("\n")
    .replaceAll(base, "BASE");
}

test("limits override a configuration that allows everything", () => {
  const limits = limitsFor([]);
  expect(limits).toContain('default_permissions="care"');
  expect(limits).toContain('"BASE/hidden"="deny"');
  expect(limits).toContain("network={enabled=false}");
  expect(limits).toContain('".git"="read",".git/objects"="write"');
  expect(limits).not.toMatch(/"\.git\/(config|hooks|info|commondir)[^"]*"="write"/);
  expect(limits).toContain('".codex"="read"');
  expect(limits).toMatch(/config\.toml"="deny"/);
  expect(limits).toContain('"my-notes"={command="false",enabled=false}');
  expect(limits).toContain("--disable\napps");
  expect(limits).toContain('projects={"BASE"={trust_level="trusted"}}');
});

test("a list of domains always comes with the feature that enforces it", () => {
  const limits = limitsFor(["example.com"]);
  expect(limits).toContain('domains={"example.com"="allow"}');
  expect(limits).toContain("--enable\nnetwork_proxy");
});

test("settings that Codex itself maintains do not count as a change", () => {
  const digest = (config: string) =>
    readCodexSetupDigests(temporaryFolder({ "config.toml": config }), temporaryFolder())["settings config.toml"];
  const before = digest('model = "a"\n\n[marketplaces.m]\nlast_updated = "1"\nsource = "s"\n');
  const after = digest(
    'model = "a"\n\n[marketplaces.m]\nlast_updated = "2"\nsource = "s"\n\n[projects."/x"]\ntrust_level = "trusted"\n',
  );
  expect(after).toBe(before);
  expect(digest('model = "b"\n\n[marketplaces.m]\nlast_updated = "1"\nsource = "s"\n')).not.toBe(before);
});

test("plugin versions come from enabled plugins only, and a local plugin is told apart by its files", () => {
  const read = (content: string) =>
    readPluginVersions(
      temporaryFolder({
        "config.toml":
          '[plugins."a@m"]\nenabled = true\n\n[plugins."b@m"]\nenabled = false\n\n[plugins."c@m"]\nenabled = true\n',
        "plugins/cache/m/a/1.2.0/plugin.json": "{}",
        "plugins/cache/m/b/1.0.0/plugin.json": "{}",
        "plugins/cache/m/c/local/rules.md": content,
      }),
    );
  expect(read("one")).toEqual({ "a@m": "1.2.0", "c@m": expect.stringMatching(/^local \w{8}$/) });
  expect(read("longer")["c@m"]).not.toBe(read("one")["c@m"]);
});
