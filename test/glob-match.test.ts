import { expect, test } from "bun:test";
import { matchesGlob } from "@/glob-match";

test.each([
  ["tests/a/b.js", "tests/**", true],
  ["src/a.js", "tests/**", false],
  [".env", "**", true],
  ["a.js", "**/*.js", true],
  ["x/y/a.js", "**/*.js", true],
  ["x/a.js", "*.js", false],
  ["axjs", "a.js", false],
  ["a+b.js", "a+b.js", true],
])("%s against %s is %p", (path, glob, matches) => {
  expect(matchesGlob(path, glob)).toBe(matches);
});
