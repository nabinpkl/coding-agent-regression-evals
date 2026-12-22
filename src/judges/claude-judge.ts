import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildRunEnvironment } from "@/agents/run-environment";
import { CLAUDE_VARIABLES, readClaudeOutput } from "@/agents/claude-code";
import { ANSWER_SCHEMA, type Judge, type JudgeAnswer, type JudgeResult } from "@/judge";
import { parseJsonLines, runProcess } from "@/run-process";

const DEFAULT_MODEL = "haiku";
const TIMEOUT_SECONDS = 120;

export function claudeJudge(requestedModel = DEFAULT_MODEL): Judge {
  return { name: "claude", requestedModel, ask: (prompt) => ask(requestedModel, prompt) };
}

async function ask(model: string, prompt: string): Promise<JudgeResult> {
  const folder = mkdtempSync(join(tmpdir(), "care-judge-"));
  try {
    const process = await runProcess({
      command: "claude",
      args: [
        "--print",
        "--output-format=stream-json",
        "--verbose",
        "--no-session-persistence",
        "--safe-mode",
        "--strict-mcp-config",
        "--tools=",
        `--model=${model}`,
        `--json-schema=${JSON.stringify(ANSWER_SCHEMA)}`,
        "--",
        prompt,
      ],
      cwd: folder,
      env: buildRunEnvironment(CLAUDE_VARIABLES),
      timeoutSeconds: TIMEOUT_SECONDS,
    });
    const run = readClaudeOutput(process);
    if (run.status === "not run") return run;
    if (run.status === "timed out") return { status: "not run", reason: "It took too long.", spend: run.spend };
    const answer = readAnswer(process.stdout);
    if (!answer) return { status: "not run", reason: "It did not answer in the expected form.", spend: run.spend };
    return { status: "answered", answer, version: run.agentVersion, model: run.model, spend: run.spend };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function readAnswer(stdout: string): JudgeAnswer | undefined {
  const events = parseJsonLines<{ type?: string; structured_output?: { quotes?: unknown; verdict?: unknown } }>(stdout);
  const output = events.findLast((event) => event.type === "result")?.structured_output;
  const opinion = ANSWER_SCHEMA.properties.verdict.enum.find((known) => known === output?.verdict);
  const quotes = output?.quotes;
  if (!opinion || !Array.isArray(quotes) || !quotes.every((quote) => typeof quote === "string")) return undefined;
  return { opinion, quotes };
}
