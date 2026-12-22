import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export function claudeHome(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
}

export function codexHome(): string {
  return process.env.CODEX_HOME ?? join(homedir(), ".codex");
}

const CREDENTIALS = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".docker",
  ".netrc",
  ".npmrc",
  ".pypirc",
  ".git-credentials",
  // Not all of .config, because version managers and git need their settings there.
  ".config/gh",
  ".config/gcloud",
  ".config/op",
  ...(process.platform === "darwin" ? ["Library/Keychains"] : [".local/share/keyrings"]),
];
const CLAUDE_PRIVATE = [".credentials.json", "settings.json", "projects", "history.jsonl"];
const CODEX_PRIVATE = ["auth.json", "config.toml", "sessions", "archived_sessions", "history.jsonl"];

/** Paths that commands of an agent may not read. Rules, skills and plugins stay readable, because the setup needs them. */
export function pathsPrivateFromAgents(): string[] {
  return withRealPaths([
    ...underHome([...CREDENTIALS, ".claude.json"]),
    ...claudeHomes().flatMap((home) => CLAUDE_PRIVATE.map((path) => join(home, path))),
    ...codexHomes().flatMap((home) => CODEX_PRIVATE.map((path) => join(home, path))),
  ]);
}

/** Check commands need nothing from an agent's setup, so all of it is private from them. */
export function pathsPrivateFromChecks(): string[] {
  return withRealPaths([...underHome([...CREDENTIALS, ".claude.json", ".config"]), ...claudeHomes(), ...codexHomes()]);
}

const underHome = (paths: readonly string[]) => paths.map((path) => join(homedir(), path));

/** The usual folder stays private when another one is configured, because it can still have a login. */
const claudeHomes = () => [join(homedir(), ".claude"), claudeHome()];
const codexHomes = () => [join(homedir(), ".codex"), codexHome()];

/** Sandboxes compare real paths, so a rule for a link alone would protect nothing. */
function withRealPaths(paths: readonly string[]): string[] {
  return [...new Set(paths.flatMap((path) => [resolve(path), realPath(resolve(path))]))];
}

/** Resolves links in the part of the path that exists. */
function realPath(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(realPath(parent), basename(path));
}
