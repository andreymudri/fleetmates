# Refute a blocking finding on a different model

Status: not built. One small measurement found no benefit; see "First measurement".

`phase-gate` sends every finding at a `blockOn` severity to a second reviewer prompted to refute
it. The hypothesis is that a refuter on a different model catches wrong findings that a refuter on
the reviewer's own model lets stand.

## What to measure

1. Collect findings from past runs whose outcome is known, both confirmed and refuted.
   `scripts/review-outcomes.mjs` already validates those outcomes.
2. Give each finding to a refuter on the reviewer's model and to one on another model, with the
   same prompt and the same tree.
3. Compare two error counts: wrong findings that survived, and real findings that were refuted.
   Record cost and time per finding beside them.

## When to adopt it

Adopt it only if fewer wrong findings survive and no more real findings are refuted. The second
count matters more, because a real finding refuted by mistake stops blocking the gate.

The refuter's model must come from the tracked manifest, like the reviewer's tier: the gitignored
layer must not let the party being judged pick its own judge.

## First measurement, 2026-12-22

Ten findings against `scripts/usage.mjs`, `scripts/usage-store.mjs` and `scripts/quiet-reporter.mjs`
as they stood at `6a9edff`: five real and five false, each label settled by running the code. Each
went to a refuter on opus and one on sonnet, twice, with the `tm-reviewer` contract and the same
prompt.

| refuter | real findings kept | false findings refuted | cost per finding (list price) |
|---|---|---|---|
| opus | 10 of 10 | 10 of 10 | $0.13 |
| sonnet | 10 of 10 | 10 of 10 | $0.05 |

Neither model made an error, so this set cannot show one catching what the other misses. The false
findings were written for the test, because past runs recorded only one refuted finding, and they
may be easier than the ones a reviewer really gets wrong. The next measurement needs refuted
findings from real runs.
