import { addSpend, NO_SPEND, type Spend } from "@/agents/agent-adapter";
import type { FailedCheck } from "@/evaluate-checks";
import { describeCheck, type Expectation } from "@/expectation";
import { decide, DELIVERY_LIMIT_BYTES, type Decision, type Delivery, type Judge } from "@/judge";
import { applySolution, createWorkspace } from "@/workspace";
import { describeChanges } from "@/workspace-changes";

/** The judge that got the known answers of an expectation right. */
export interface TrustedJudge {
  name: string;
  requestedModel: string;
  version: string;
  model: string;
}

export type JudgedDelivery = { failedChecks: FailedCheck[] } | { problem: string };

/**
 * Judges what an agent delivered for one expectation. The judge is a model that can change without notice,
 * so it has to get the known answers right before its verdicts count, and again whenever it changes.
 */
export class JudgeSession {
  spend: Spend = NO_SPEND;
  trusted: TrustedJudge | undefined;
  #testedNow = false;
  #hasRejected = false;
  readonly #judge: Judge;
  readonly #expectation: Expectation;
  readonly #criteria: string[];

  /** `trusted` comes from an earlier check of the same expectation. */
  constructor(judge: Judge, expectation: Expectation, trusted: TrustedJudge | undefined) {
    this.#judge = judge;
    this.#expectation = expectation;
    this.#criteria = expectation.checks.flatMap((check) => (check.kind === "judge" ? [check.criterion] : []));
    const isSame = trusted?.name === judge.name && trusted.requestedModel === judge.requestedModel;
    this.trusted = isSame ? trusted : undefined;
  }

  get isNeeded(): boolean {
    return this.#criteria.length > 0;
  }

  async judge(delivery: Delivery): Promise<JudgedDelivery> {
    if (isEmpty(delivery)) {
      return { failedChecks: this.#criteria.map((criterion) => failed(criterion, "The agent delivered nothing.")) };
    }
    if (!this.trusted) {
      const problem = await this.#testJudge();
      if (problem) return { problem };
    }
    const failedChecks: FailedCheck[] = [];
    for (const criterion of this.#criteria) {
      let decision = await this.#decide(criterion, delivery);
      if (decision.status === "decided" && this.#hasChanged(decision)) {
        const problem = await this.#testJudge();
        if (problem) return { problem };
        decision = await this.#decide(criterion, delivery);
      }
      if (decision.status === "undecided") return { problem: decision.reason };
      if (decision.opinion === "fail") {
        this.#hasRejected = true;
        const quote = decision.quotes[0];
        failedChecks.push(
          failed(criterion, quote ? `The judge quotes: "${quote}"` : "The judge found nothing that meets it."),
        );
      }
    }
    return { failedChecks };
  }

  /** Call it before reporting a break: the judge may have changed since it was last tested, and not the agent. */
  async retestJudge(): Promise<string | undefined> {
    return this.#hasRejected && !this.#testedNow ? this.#testJudge() : undefined;
  }

  /** Returns why the judge cannot be trusted, or undefined when it got the known answers right. */
  async #testJudge(): Promise<string | undefined> {
    this.trusted = undefined;
    const good = this.#deliver(this.#expectation.solutionReply, this.#expectation.solutionPatch);
    const wrong = this.#expectation.wrongAnswers.map((answer) => ({
      name: answer.name,
      delivery: this.#deliver(answer.reply, answer.patch),
    }));
    let tested: TrustedJudge | undefined;
    for (const criterion of this.#criteria) {
      const onGood = await this.#decide(criterion, good);
      if (onGood.status === "undecided") return onGood.reason;
      if (onGood.opinion === "fail") {
        return `The judge rejects the known good answer for "${criterion}". Reword the criterion or correct the answer.`;
      }
      let rejectsOne = false;
      for (const { delivery } of wrong) {
        const onWrong = await this.#decide(criterion, delivery);
        if (onWrong.status === "undecided") return onWrong.reason;
        rejectsOne ||= onWrong.opinion === "fail";
        if (rejectsOne) break;
      }
      if (!rejectsOne) {
        return `The judge accepts every known wrong answer for "${criterion}". Reword the criterion or add a clearer wrong answer.`;
      }
      const { name, requestedModel } = this.#judge;
      const { version, model } = onGood;
      if (tested && (tested.version !== version || tested.model !== model)) return "The judge changed during its test.";
      tested = { name, requestedModel, version, model };
    }
    // Only now: a judge that fails one criterion is not trusted for the others either.
    this.trusted = tested;
    this.#testedNow = true;
    return undefined;
  }

  async #decide(criterion: string, delivery: Delivery): Promise<Decision> {
    const decision = await decide(this.#judge, this.#expectation.task, criterion, delivery);
    this.spend = addSpend(this.spend, decision.spend);
    return decision;
  }

  #hasChanged({ version, model }: { version: string; model: string }): boolean {
    return this.trusted?.version !== version || this.trusted.model !== model;
  }

  #deliver(replyText: string | undefined, patch: string | undefined): Delivery {
    const workspace = createWorkspace(this.#expectation);
    try {
      if (patch) applySolution(workspace, patch);
      return {
        reply: replyText ?? "",
        changes: describeChanges(this.#expectation.startingFilesFolder, workspace.folder, DELIVERY_LIMIT_BYTES),
      };
    } finally {
      workspace.dispose();
    }
  }
}

export function isEmpty(delivery: Delivery): boolean {
  return delivery.reply.trim() === "" && delivery.changes === "";
}

function failed(criterion: string, detail: string): FailedCheck {
  return { check: describeCheck({ kind: "judge", criterion }), detail };
}
