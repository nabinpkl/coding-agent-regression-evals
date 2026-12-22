import { describe, expect, test } from "bun:test";
import { readClaudeOutput, readSetupDigests } from "@/agents/claude-code";
import { temporaryFolder } from "./temporary-folder";

const output = (events: object[], extra = {}) => ({
  exitCode: 0,
  stdout: events.map((event) => JSON.stringify(event)).join("\n"),
  stderr: "",
  timedOut: false,
  seconds: 1,
  ...extra,
});

describe("readClaudeOutput", () => {
  test("a turn limit is a finished run, because the agent did work", () => {
    expect(readClaudeOutput(output([{ type: "result", subtype: "error_max_turns", is_error: true }])).status).toBe(
      "finished",
    );
  });

  test("an API error is not a finished run", () => {
    const result = readClaudeOutput(
      output([{ type: "result", subtype: "success", is_error: true, result: "API Error: 529" }]),
    );
    expect(result).toEqual({ status: "not run", reason: "API Error: 529", spend: { usd: 0, tokens: 0 } });
  });

  test("a timeout keeps what was seen before it, despite a cut last line", () => {
    const seen = output([{ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash" }] } }]);
    const result = readClaudeOutput({ ...seen, stdout: `${seen.stdout}\n{"type":"assi`, timedOut: true });
    expect(result).toMatchObject({ status: "timed out", toolsUsed: new Set(["shell"]) });
  });
});

test("setup digests never contain file contents", () => {
  const folder = temporaryFolder({
    "CLAUDE.md": "secret-rule",
    "settings.json": '{"token":"secret-token"}',
    "skills/one/SKILL.md": "secret-skill",
  });
  const digests = readSetupDigests(folder);
  expect(Object.keys(digests)).toEqual(["rules CLAUDE.md", "settings settings.json", "skill skills/one"]);
  expect(JSON.stringify(digests)).not.toContain("secret");
});
