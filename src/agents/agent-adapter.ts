import type { ToolKind } from "@/expectation";

/** `real` is the user's own setup. `stock` is the same agent without any of their customisations. */
export type SetupMode = "real" | "stock";

export interface AgentRequest {
  task: string;
  mode: SetupMode;
  model: string | undefined;
  /** The folder the agent works in. */
  workspace: string;
  timeoutSeconds: number;
  networkDomains: readonly string[];
  /** Goes first on PATH and blocks commands that reach real systems. */
  blockerFolder: string;
  /** The agent's commands may not read this folder, because it has the hidden checks and the solution. */
  hiddenFolder: string;
  /** Extra folder the agent's commands may write to. */
  writableFolder: string;
}

export type AgentResult =
  | {
      status: "finished" | "timed out";
      reply: string;
      toolsUsed: ReadonlySet<ToolKind>;
      costUsd: number;
      seconds: number;
      agentVersion: string;
      model: string;
      plugins: Record<string, string>;
    }
  | { status: "not run"; reason: string; costUsd: number };

export interface AgentAdapter {
  name: string;
  run: (request: AgentRequest) => Promise<AgentResult>;
  /** Digests of the files that make up the user's global setup, keyed by a readable name. */
  readSetupDigests: () => Record<string, string>;
}
