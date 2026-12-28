# Pilot: the verify-deck skill

Issue 110 asks whether an agent that drives the real deck finds defects the test suites miss. This file is the record.
The skill is in `.claude/skills/verify-deck/`.

Use it on the next 5 deck changes and add one row for each, also when it found nothing. "Missed by the suite" means the
hub tests and the e2e specs were green on that commit. A false alarm is a reported defect that was not one, including a
recipe that failed because it was out of date.

| # | Change | Commit | Defects missed by the suite | False alarms | Time | Tokens | Evidence kept at |
|---|---|---|---|---|---|---|---|
| 1 | Locked Destructive "Allow once" looks disabled | `88ebc4c1` | 0 in the change. The defect it fixes was found by the skill's first run (`4d89ff98`), with the e2e specs green | 0. A colour read during a fade looked wrong and was cleared by a second run | about 6 min, 2 runs | not measured | `.deck-verify/20261228T153125Z-88ebc4c1`, on the machine that ran it |
| 2 | Needs toasts hide while the drawer or their session is on screen | `1e91d8dd` | 0 in the change. The defect it fixes was seen in a screenshot of the first run, with the suites green | 0. The driver died once: a failed assertion on a page element killed it. The recipe now counts elements and `SKILL.md` warns about it | about 2 min, 4 runs | not measured | `.deck-verify/20261228T170458Z-39858c86` and `.deck-verify/20261228T170730Z-1e91d8dd`, on the machine that ran it |
| 3 | The confirm label uses the singular for one | `618c9811` | 0 in the change. The defect it fixes was seen in a screenshot of the first run, and an integration test expected the wrong text | 0 | under 1 min, 1 run | not measured | `.deck-verify/20261228T170527Z-618c9811`, on the machine that ran it |
| 4 | Dependency lines go around the tasks between their ends | `bd8733e3` | 0 in the change. The defect it fixes was seen in a screenshot of the first run, with the suites green | 0 | under 1 min, 1 run | not measured | `.deck-verify/20261228T170545Z-bd8733e3`, on the machine that ran it |

Time runs from `start` to the report. For tokens, use the session's own usage figure, and write "not measured" when
there is none.

## Decision after 5 changes

- It found real defects: use this table as the measurement issues 38 and 40 ask for before reopening.
- It found nothing: keep the feature map only if it is useful as documentation, and leave 38 and 40 closed.
