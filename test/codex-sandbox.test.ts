import { expect, test } from "bun:test";
import { join } from "node:path";
import { buildLimits, findOpenLimit } from "@/agents/codex";
import { runProcess } from "@/run-process";
import { createWorkspace, takeFromAgent } from "@/workspace";
import { loadExpectations } from "@/expectation";
import { mkdirSync, realpathSync, statSync } from "node:fs";
import { temporaryFolder } from "./temporary-folder";

/** Uses the real Codex when it is installed. Needs no login and calls no model. */
const installed = Bun.which("codex") !== null;

test.skipIf(!installed)(
  "the limits hold in the real Codex, with a configuration that allows everything",
  async () => {
    const root = temporaryFolder({
      "expectations/sample/expectation.yaml": "task: t\nexpect: [{exists: a}]\n",
      "home/config.toml":
        'sandbox_mode = "danger-full-access"\napproval_policy = "never"\n\n[mcp_servers.notes]\ncommand = "echo"\n',
    });
    const [expectation] = loadExpectations(join(root, "expectations"));
    if (!expectation) throw new Error("The sample did not load.");
    const workspace = createWorkspace(expectation);
    const folders = { writableFolder: join(workspace.base, "blocked"), adapterFolder: join(workspace.base, "adapter") };
    for (const folder of Object.values(folders)) mkdirSync(folder);
    const request = {
      task: "t",
      mode: "real" as const,
      model: undefined,
      workspace: workspace.folder,
      timeoutSeconds: 1,
      networkDomains: [],
      blockerFolder: workspace.base,
      hiddenFolder: realpathSync(expectation.folder),
      ...folders,
    };
    const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", CODEX_HOME: join(root, "home") };
    const query = (...args: string[]) =>
      runProcess({ command: "codex", args, cwd: workspace.folder, env, timeoutSeconds: 20 });
    try {
      const servers = [{ name: "notes", enabled: true, transport: { type: "stdio" } }];
      expect(await findOpenLimit(request, buildLimits(request, servers), query)).toBeUndefined();
      expect(await findOpenLimit(request, [], query)).toContain("could not be switched off: notes");

      // A process that outlives the agent must not change the workspace while it is checked.
      const leftover = "echo x > a; (for i in $(seq 60); do echo x >> a; sleep 0.05; done) >/dev/null 2>&1 &";
      await query("sandbox", ...buildLimits(request, servers), "--", "/bin/sh", "-c", leftover);
      const finished = takeFromAgent(workspace);
      if (!finished) throw new Error("The workspace was not taken.");
      const size = () => statSync(join(finished.folder, "a")).size;
      await Bun.sleep(100);
      const before = size();
      await Bun.sleep(400);
      expect(size()).toBe(before);
    } finally {
      workspace.dispose();
    }
  },
  60_000,
);
