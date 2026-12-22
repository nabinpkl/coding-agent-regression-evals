export type Verdict = "holds" | "flaky" | "broken" | "not run";
export type Suspect = "your setup" | "upstream" | "unknown";

/** Decides from the runs that finished. More than half failing is a break, any other failure is noise. */
export function decideVerdict(passes: readonly boolean[]): Exclude<Verdict, "not run"> {
  if (passes.length === 0) throw new Error("A verdict needs at least one run.");
  const failures = passes.filter((passed) => !passed).length;
  if (failures === 0) return "holds";
  return failures / passes.length > 0.5 ? "broken" : "flaky";
}

export interface Change {
  /** For example `agent`, `model`, `plugin example@market` or `rules CLAUDE.md`. */
  item: string;
  before: string | undefined;
  after: string | undefined;
}

export type Fingerprint = Record<string, string>;

export function compareFingerprints(before: Fingerprint, after: Fingerprint): Change[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((item) => before[item] !== after[item])
    .sort()
    .map((item) => ({ item, before: before[item], after: after[item] }));
}

const isUpstream = (change: Change) => change.item === "agent" || change.item === "model";

export function decideSuspect(
  stockNow: boolean | undefined,
  stockBefore: boolean | undefined,
  changes: readonly Change[],
): Suspect {
  if (stockNow === true) return "your setup";
  if (stockNow === false && stockBefore === true) return "upstream";
  const upstream = changes.some(isUpstream);
  const setup = changes.some((change) => !isUpstream(change));
  if (upstream === setup) return "unknown";
  return setup ? "your setup" : "upstream";
}
