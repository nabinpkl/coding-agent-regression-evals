import { homedir, userInfo } from "node:os";
import { delimiter } from "node:path";

const COMMON_VARIABLES = [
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
];

/** Passes on only what an agent needs. Anything else, such as unrelated API keys, is withheld from the run. */
export function buildRunEnvironment(agentVariables: readonly string[], blockerFolder?: string): Record<string, string> {
  const passed = [...COMMON_VARIABLES, ...agentVariables].flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [[name, value] as const];
  });
  return {
    ...Object.fromEntries(passed),
    HOME: homedir(),
    USER: userInfo().username,
    PATH: [blockerFolder, process.env.PATH ?? "/usr/bin:/bin"].filter(Boolean).join(delimiter),
  };
}
