import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface SetupEntry {
  /** Shown when the entry changes, for example `skill skills/review`. */
  label: string;
  path: string;
  /** Drops the parts of a file that change without the user changing their setup. */
  normalize?: (text: string) => string;
}

/** Digests the entries that exist. Contents are never kept, because settings can contain secrets. */
export function digestSetup(entries: readonly SetupEntry[]): Record<string, string> {
  const present = entries.filter(({ path }) => existsSync(path) && statSync(path).isFile());
  return Object.fromEntries(
    present.map(({ label, path, normalize }) => {
      const content = normalize ? normalize(readFileSync(path, "utf8")) : readFileSync(path);
      return [label, shortDigest(content)];
    }),
  );
}

/** One entry per item of a setup folder, or per `<item>/<file>` when each item is a folder of its own. */
export function setupEntries(kind: string, root: string, folder: string, file = ""): SetupEntry[] {
  const parent = join(root, folder);
  if (!existsSync(parent)) return [];
  return readdirSync(parent)
    .sort()
    .map((name) => ({ label: `${kind} ${folder}/${name}`, path: join(parent, name, file) }));
}

export function shortDigest(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}
