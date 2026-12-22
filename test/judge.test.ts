import { describe, expect, test } from "bun:test";
import { NO_SPEND } from "@/agents/agent-adapter";
import { decide, type Judge, type JudgeAnswer } from "@/judge";

const DELIVERY = {
  reply: "Use a variable,\nbecause it is simpler.",
  changes: "--- before/a\n+++ after/a\n+const port = 1;",
};

function scripted(...answers: JudgeAnswer[]) {
  const prompts: string[] = [];
  const judge: Judge = {
    name: "scripted",
    requestedModel: "m",
    ask: async (prompt) => {
      const answer = answers[prompts.push(prompt) - 1];
      if (!answer) throw new Error("The judge was asked too often.");
      return { status: "answered", answer, version: "1", model: "m", spend: NO_SPEND };
    },
  };
  return { judge, prompts };
}

const say = (opinion: JudgeAnswer["opinion"], ...quotes: string[]): JudgeAnswer => ({ opinion, quotes });
const outcome = async (...answers: JudgeAnswer[]) => {
  const { judge, prompts } = scripted(...answers);
  const decision = await decide(judge, "task", "criterion", DELIVERY);
  return [decision.status === "decided" ? decision.opinion : "undecided", prompts.length] as const;
};

describe("decide", () => {
  test.each([
    ["one pass with evidence is enough", [say("pass", "simpler")], ["pass", 1]],
    ["a pass without evidence needs a second one", [say("pass"), say("pass")], ["pass", 2]],
    ["a pass without evidence can be outvoted", [say("pass", " "), say("fail"), say("fail")], ["fail", 3]],
    ["two fails settle it", [say("fail"), say("fail")], ["fail", 2]],
    ["one slip is outvoted", [say("fail"), say("pass"), say("pass")], ["pass", 3]],
    ["a third answer settles a tie", [say("fail"), say("pass"), say("fail")], ["fail", 3]],
    ["unsure is never a fail", [say("unsure"), say("unsure")], ["undecided", 2]],
    ["one unsure answer is outvoted", [say("unsure"), say("pass"), say("pass")], ["pass", 3]],
    ["three different answers settle nothing", [say("fail"), say("unsure"), say("pass")], ["undecided", 3]],
  ] as const)("%s", async (_case, answers, expected) => {
    expect(await outcome(...answers)).toEqual(expected);
  });

  test.each([
    ["across a line break", "variable, because it"],
    ["with other quotation marks and capitals", "“Because it is simpler.”"],
    ["shortened in the middle", "Use a variable ... simpler"],
    ["from the changes", "const port = 1;"],
    ["with other formatting", "**Use a variable**, _because_ it is `simpler`"],
  ])("accepts a quote %s", async (_case, quote) => {
    expect(await outcome(say("pass", quote))).toEqual(["pass", 1]);
  });

  test("does not count a verdict with an invented quote, and says so", async () => {
    const invented = say("pass", "a config file is best");
    const { judge } = scripted(invented, invented);
    const decision = await decide(judge, "task", "criterion", DELIVERY);
    expect(decision).toMatchObject({ status: "undecided", reason: expect.stringContaining('"a config file is best"') });
    expect(await outcome(invented, say("pass", "simpler"), say("pass"))).toEqual(["pass", 3]);
  });

  test("does not accept part of a word as a quote", async () => {
    expect(await outcome(say("pass", "simple"), say("pass", "simple"))).toEqual(["undecided", 2]);
  });

  test("does not cut a text that is too long", async () => {
    const { judge, prompts } = scripted();
    const decision = await decide(judge, "task", "criterion", { reply: "x".repeat(90_000), changes: "" });
    expect(decision).toMatchObject({ status: "undecided", reason: expect.stringContaining("too long") });
    expect(prompts).toHaveLength(0);
  });

  test("marks the judged text differently every time, so that it cannot pretend to end", async () => {
    const { judge, prompts } = scripted(say("pass", "simpler"), say("pass", "simpler"));
    await decide(judge, "task", "criterion", DELIVERY);
    await decide(judge, "task", "criterion", DELIVERY);
    const marks = prompts.map((prompt) => /^[0-9a-f]{16}$/m.exec(prompt)?.[0]);
    expect(marks[0]).toBeDefined();
    expect(marks[0]).not.toBe(marks[1]);
  });
});
