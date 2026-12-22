import type { ToolKind } from "@/expectation";

/** `real` is the user's own setup. `stock` is the same agent without any of their customisations. */
export type SetupMode = "real" | "stock";

/** What a run used, in whichever unit the agent reports. The other one stays 0. */
export interface Spend {
  usd: number;
  tokens: number;
}

export const NO_SPEND: Spend = { usd: 0, tokens: 0 };

export function addSpend(first: Spend, second: Spend): Spend {
  return { usd: first.usd + second.usd, tokens: first.tokens + second.tokens };
}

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
  /** An empty folder for the adapter's own files. It is deleted after the run. */
  adapterFolder: string;
}

export type AgentResult =
  | {
      status: "finished" | "timed out";
      reply: string;
      toolsUsed: ReadonlySet<ToolKind>;
      spend: Spend;
      seconds: number;
      agentVersion: string;
      model: string;
      plugins: Record<string, string>;
    }
  | { status: "not run"; reason: string; spend: Spend };

export interface AgentAdapter {
  name: string;
  /** Whether runs report a cost in dollars, which --max-cost needs. */
  reportsCost: boolean;
  run: (request: AgentRequest) => Promise<AgentResult>;
  /** Digests of the files that make up the user's global setup, keyed by a readable name. */
  readSetupDigests: () => Record<string, string>;
}
