import { homedir } from "node:os";
import { join } from "node:path";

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
  "Library/Keychains",
];
const CLAUDE_PRIVATE = [".credentials.json", "settings.json", "projects", "history.jsonl"];
const CODEX_PRIVATE = ["auth.json", "config.toml", "sessions", "archived_sessions", "history.jsonl"];

/** Paths that commands of an agent may not read. Rules, skills and plugins stay readable, because the setup needs them. */
export function pathsPrivateFromAgents(): string[] {
  return [
    ...CREDENTIALS.map((path) => join(homedir(), path)),
    join(homedir(), ".claude.json"),
    ...CLAUDE_PRIVATE.map((path) => join(claudeHome(), path)),
    ...CODEX_PRIVATE.map((path) => join(codexHome(), path)),
  ];
}

/** Check commands need nothing from an agent's setup, so all of it is private from them. */
export function pathsPrivateFromChecks(): string[] {
  return [
    ...CREDENTIALS.map((path) => join(homedir(), path)),
    join(homedir(), ".config"),
    join(homedir(), ".claude.json"),
    claudeHome(),
    codexHome(),
  ];
}
