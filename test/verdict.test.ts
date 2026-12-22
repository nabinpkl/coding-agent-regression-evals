import { describe, expect, test } from "bun:test";
import { compareFingerprints, decideSuspect, decideVerdict, type Change } from "@/verdict";

test.each([
  [[true], "holds"],
  [[false, true, true], "flaky"],
  [[false, false, true], "broken"],
  [[false], "broken"],
] as const)("runs %p give %s", (passes, verdict) => {
  expect(decideVerdict(passes)).toBe(verdict);
});

describe("decideSuspect", () => {
  const agent: Change = { item: "agent", before: "1", after: "2" };
  const rule: Change = { item: "rules CLAUDE.md", before: "a", after: "b" };

  test.each([
    ["stock passes now", true, false, [agent], "your setup"],
    ["stock used to pass", false, true, [rule], "upstream"],
    ["only the setup changed", false, false, [rule], "your setup"],
    ["only the agent changed", false, false, [agent], "upstream"],
    ["both changed", false, false, [agent, rule], "unknown"],
    ["nothing changed", false, false, [], "unknown"],
    ["stock was never measured", undefined, undefined, [rule], "your setup"],
  ] as const)("when %s", (_case, now, before, changes, suspect) => {
    expect(decideSuspect(now, before, changes)).toBe(suspect);
  });
});

test("compareFingerprints lists edits, additions and removals", () => {
  expect(compareFingerprints({ a: "1", b: "1", same: "1" }, { a: "2", c: "1", same: "1" })).toEqual([
    { item: "a", before: "1", after: "2" },
    { item: "b", before: "1", after: undefined },
    { item: "c", before: undefined, after: "1" },
  ]);
});
