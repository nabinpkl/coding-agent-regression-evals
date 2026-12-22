# 4. A judge that is tested first

Accepted, 22 December 2026.

## Context

Some expectations cannot be checked with a command, a file or a pattern, for example "the reply says why". Another model can judge them, and research shows how that goes wrong:

- On tau2-bench a judge repeated its verdict 98.1% of the time and agreed with the correct result 56.2% of the time ([November 2026](https://arxiv.org/abs/2611.14581)). Repeating a verdict does not make it right.
- When several criteria were judged together, only a third of the samples got consistent verdicts ([August 2026](https://arxiv.org/abs/2608.14684)).
- Judges react to the numbers of a scale as well as to its meaning ([November 2026](https://arxiv.org/abs/2611.25588)).
- Judges could be more than 50% more likely to wrongly accept a failed criterion when the output was their own, also with objective criteria ([COLM 2026](https://proceedings.colm.cc/paper_files/paper/2026/file/c6e954799a0218f6d341ad5cbfb58999-Paper-Conference.pdf)).

A trial on 22 December 2026 used five labelled replies and two criteria. Claude Haiku 5.5 and Claude Sonnet 5.6 were right in 20 of 20 verdicts each, in 2 to 4 seconds. Codex with gpt-5.6-luna needed 10 to 61 seconds, timed out in 2 of 10 verdicts, and misjudged one vaguely worded criterion in all six attempts. It was right in all three attempts after the criterion was reworded.

## Decision

- A `judge` check is one yes-or-no criterion. The judge gives a verdict and quotes, never a score, and sees one criterion at a time.
- An expectation with a judge check needs a known wrong answer besides the known good one. The judge has to get them right before its verdicts count, again when its version or model changes, and again before a break is reported.
- An untrusted or unsure judge gives `not run`, never a break.
- The judge runs without tools, files or the user's customisations. The judged text is marked with a random value, and a verdict with an invented quote does not count.
- Claude Haiku is the default judge for every agent. The known wrong answers guard against a judge that favours its own model family.

## Consequences

Writing a judge check takes more work, because it needs a wrong answer. The output of the tested agent goes to the judge's provider. Codex cannot be the judge until the cause of its slow answers is known.

`just judge-attacks` tries nine kinds of manipulation and two honest replies on a real judge. Claude Haiku was right in all 22 cases on 22 December 2026.
