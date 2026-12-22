# Refute a blocking finding on a different model

Status: not built and not measured.

`phase-gate` sends every finding at a `blockOn` severity to a second reviewer prompted to refute
it. The hypothesis is that a refuter on a different model catches wrong findings that a refuter on
the reviewer's own model lets stand. Nothing here has tested that.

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
