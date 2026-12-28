# Pilot: the verify-deck skill

Issue 110 asks whether an agent that drives the real deck finds defects the test suites miss. This file is the record.
The skill is in `.claude/skills/verify-deck/`.

Use it on the next 5 deck changes and add one row for each, also when it found nothing. "Missed by the suite" means the
hub tests and the e2e specs were green on that commit. A false alarm is a reported defect that was not one, including a
recipe that failed because it was out of date.

| # | Change | Commit | Defects missed by the suite | False alarms | Time | Tokens | Evidence kept at |
|---|---|---|---|---|---|---|---|

Time runs from `start` to the report. For tokens, use the session's own usage figure, and write "not measured" when
there is none.

## Decision after 5 changes

- It found real defects: use this table as the measurement issues 38 and 40 ask for before reopening.
- It found nothing: keep the feature map only if it is useful as documentation, and leave 38 and 40 closed.
