---
name: verify-deck
description: Use after changing anything under hub/ that a user can see or trigger, before saying the change works - drives the real deck in a browser, one step at a time, and keeps screenshots and a log tied to the tested commit.
---

# Verify the deck

The hub's test suites cover paths somebody already thought of. This skill is for the change you just made: start the
real deck, use it the way a user would, look at the screenshots, and keep the evidence.

It is a pilot (issue 110). It is not a gate check, and a clean run is not a proof of correctness.

The deck runs with a temporary HOME and a fake `claude`. Never point it at a real session or a real `~/.claude`.

## Run it

Commit first: the evidence names one commit, so uncommitted changes under `hub/` or `scripts/` are refused.

On Windows, or without Chromium, use the container (needs Docker; the first start builds the image):

    D=.claude/skills/verify-deck/container.sh
    $D start

On Linux or macOS with Chromium or Chrome, after `npm ci --prefix hub`:

    D="node .claude/skills/verify-deck/deck.mjs"
    $D start

`start` returns when the deck answers and the browser shows Home. Then:

    $D recipe answer-request                 # a known-good path from the feature map
    $D step "open settings" "await page.goto(new URL('/settings', page.url()).href)"
    $D step "a longer step" <<'JS'
    ...
    JS
    $D stop

Always `stop`, also after a failure. It closes everything, reports processes that were left behind, and finishes the
manifest. A deck nobody uses stops itself after 30 minutes.

## How to verify a change

1. Pick the features your change can affect from the map below, and run their recipes. That is the baseline: a failure
   here is a regression, or a recipe your change made out of date.
2. Then leave the recipe. Write steps for what your change is meant to do, and for what could break it: the empty case,
   a refused or failed action, two sessions at once, a reload in the middle, a narrow window, keyboard only.
3. Assert on the end state each feature file names (the fake's log, the database row), not on the page alone.
4. Open the screenshots and look at them. A step can pass on a page that is visibly broken.
5. `stop`, then report: the commit, what you tried, what failed, and the evidence directory.

Record the change in `docs/deck/qa/verify-pilot.md`, also when nothing was found.

## Feature map

| Feature | File |
|---|---|
| Answer a request that needs you | `features/answer-request.md` |
| Type into a session | `features/type-in-session.md` |
| Launch a session | `features/launch-session.md` |
| Follow a team run | `features/team-run.md` |

Each file says how to reach the feature, how to drive it, what proves it works, and its gotchas. The js blocks under
"Drive it" are what `recipe` runs. When a change alters a feature, update its file in the same commit.

## What a step can use

A step is the body of an async function. What it returns is logged.

| Name | What it is |
|---|---|
| `page` | The current Playwright page |
| `open(route, options)` | Opens a fresh page on a route and makes it `page` from the next step on; use its return value in this step |
| `keep` | An object that survives between steps |
| `h` | The harness: `h.pty`, `h.wrapped`, `h.observe`, `h.teamLead`, `h.api`, `h.row`, `h.session`, `h.inputs`, `h.restart` |
| `assert`, `until`, `card`, `logEntries`, `typedInto`, `launchSize` | Helpers of the e2e specs |
| `control`, `unblock` | The parsed UI fixtures |

Compare plain values, never an element: a failed `assert.equal(await page.$(x), null)` prints the whole browser object
and kills the driver. Use `await page.locator(x).count()`.

The helpers come from `hub/test/e2e/control.spec.mjs` and `unblock.spec.mjs`; read those for more.

## Evidence

`.deck-verify/<time>-<commit>/` (gitignored, kept after `stop`):

- `manifest.json`: the tested commit, times, step and failure counts, page errors, leftover processes.
- `steps.jsonl`: each step's code, result or error, duration, URL and screenshot.
- `NN-<label>.png`: the page after each step, passed or failed.
- `deck.log`: the server's output.
