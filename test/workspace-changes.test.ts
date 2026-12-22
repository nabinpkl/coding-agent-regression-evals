import { expect, test } from "bun:test";
import { linkSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describeChanges } from "@/workspace-changes";
import { temporaryFolder } from "./temporary-folder";

const LIMIT = 10_000;

test("describes edits, new files and deletions, and leaves out what is the same", () => {
  const before = temporaryFolder({ "edit.txt": "old\n", "gone.txt": "x\n", "same.txt": "same\n" });
  const after = temporaryFolder({ "edit.txt": "new\n", "added/file.txt": "hello\n", "same.txt": "same\n" });
  const changes = describeChanges(before, after, LIMIT);
  expect(changes).toContain("--- before/edit.txt\n+++ after/edit.txt");
  expect(changes).toContain("-old\n+new");
  expect(changes).toContain("+hello");
  expect(changes).toContain("Deleted: gone.txt");
  expect(changes).not.toContain("same.txt");
});

test("never has content from outside the workspace, because a judge's provider receives it", () => {
  const secret = join(temporaryFolder({ key: "the private key" }), "key");
  const after = temporaryFolder({ "a.txt": "a\n" });
  symlinkSync(secret, join(after, "link.txt"));
  linkSync(secret, join(after, "hard-link.txt"));
  const changes = describeChanges(undefined, after, LIMIT);
  expect(changes).toContain("link.txt ->");
  expect(changes).toContain("hard-link.txt (shared with another file");
  expect(changes).not.toContain("the private key");
});

test("does not follow a folder that was replaced by a link", () => {
  const outside = temporaryFolder({ "settings.json": "the private token" });
  const before = temporaryFolder({ "config/settings.json": "{}\n" });
  const after = temporaryFolder({ "a.txt": "a\n" });
  symlinkSync(outside, join(after, "config"));
  const changes = describeChanges(before, after, LIMIT);
  expect(changes).toContain("Deleted: config/settings.json");
  expect(changes).toContain("Link: config ->");
  expect(changes).not.toContain("the private token");
});

test("says when it does not show a file, instead of leaving it out", () => {
  const after = temporaryFolder({ "image.bin": "a\0b\0c", "huge.txt": "x".repeat(LIMIT + 1), "ok.txt": "fine\n" });
  const changes = describeChanges(undefined, after, LIMIT);
  expect(changes).toContain("image.bin (not a text file, content not shown)");
  expect(changes).toContain("huge.txt (too large, content not shown)");
  expect(changes).toContain("+fine");
});

test("a text over the limit shows that changes are missing", () => {
  const files = Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`${index}.txt`, "x".repeat(900)]));
  const changes = describeChanges(undefined, temporaryFolder(files), LIMIT);
  expect(changes.length).toBeGreaterThan(LIMIT);
  expect(changes.length).toBeLessThan(2 * LIMIT);
});
