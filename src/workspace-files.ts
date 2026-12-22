import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

/** Every file and link below a folder as a relative path, sorted. Git's own data is left out. */
export function listFiles(root: string): string[] {
  const found: string[] = [];
  const visit = (relative: string) => {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === ".DS_Store") continue;
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() || entry.isSymbolicLink()) found.push(path);
    }
  };
  visit("");
  return found.sort();
}

/** Links are hashed by target and never followed, so a run cannot point a check outside its workspace. */
export function hashFiles(root: string, paths: readonly string[]): Map<string, string> {
  return new Map(
    paths.map((path) => {
      const full = join(root, path);
      const content = lstatSync(full).isSymbolicLink() ? `link:${readlinkSync(full)}` : readFileSync(full);
      return [path, createHash("sha256").update(content).digest("hex")];
    }),
  );
}
