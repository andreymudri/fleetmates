---
name: executing-plans
description: Use when you have a written implementation plan to execute inline in this session, with checkpoints - the non-fleet execution path.
---

# Executing Plans

_Adapted from the MIT-licensed superpowers plugin by Jesse Vincent. See NOTICE.md._

Execute a written plan inline, in this session, task by task, checkpointing with your human
partner as you go. This is the counterpart to `parallel-execution`: same run state, different
cadence. Use `using-fleetmates` to decide which one applies before reaching for this skill.

## 1. Initialize the run

    node "<fleetmates root>/scripts/cli.mjs" init-run <planPath> --run <runId> --root <project root>

This writes `.fleetmates/<runId>/plan.json` and `status.json` — the same shared state a fleet
run would write. Because of that:

- `node "<fleetmates root>/scripts/cli.mjs" digest --run <runId> --root <project root>`
  renders this run unchanged, whether it ran inline or across teammates.
- `fleet-lifecycle resume <runId>` can resume it later.
- If the work turns out to be bigger than expected mid-run, hand it to `parallel-execution`
  without translating anything — the state is already in the shape it expects.

An Acceptance entry is checkable when it ends with `run:` and a command in one code span, for
example ``- A signed-out request gets 401 run: `npm test -- auth` `` (see `writing-plans`).
Then bind this session to the run, so it cannot end a turn while a checkable acceptance entry is
unproven:

    node "<fleetmates root>/scripts/cli.mjs" inline-bind --run <runId> --plan <planPath> --root <project root>

The plan must be committed: the guard reads the entries' commands from the commit the session was
bound at, never from the working file. It names this session from `CLAUDE_CODE_SESSION_ID`; outside
Claude Code pass `--session <id>`. If you amend the plan, commit it and run `inline-bind` again:
until you do, the guard reports that the plan moved. Binding again prints what it replaced, and
your human partner reads that line. To stop without finishing, `suspend` or `abandon` the run
(see `fleet-lifecycle`); never weaken an entry's command to get past the guard.

Never start implementation on `main`/`master` without explicit consent from your human partner.

## 2. Review the plan critically

Read it fully before touching code. Raise concerns with your human partner before starting —
gaps, unclear steps, or a task that looks bigger than a single sitting.

Before the first task, run `plan-check --plan <planPath>` and give the prompt it prints to one
`tm-reviewer`, then fix its high findings in the plan. Nothing else reads the plan against its
statement: the plan's own verification steps judge the work against the plan, so a plan that
leaves out what the statement requires passes them.

A plan with no `## Statement` section is refused by `plan-check`. Add it, with `## Acceptance`,
before going on (see `writing-plans`).

## 3. Execute and checkpoint

Work through tasks in dependency order. Follow each step; run the verifications it specifies.

Checkpoint with your human partner **per task, or per small batch of related tasks** — not
automatically per phase the way a fleet gate does, and not silently at the end of the whole
plan. Report what changed, what you verified, and any deviation from the plan before moving on.

### Gate manifest is optional here

A fleet phase demands a `fleetmates.gate.json` manifest before it will pass. Inline work does
not need one. When no manifest exists, checkpoint against the plan's own verification steps
instead of demanding one be written first.

**Do not require a phase structure, a manifest, or a reviewer dispatch for small inline work.**
Ceremony that makes a two-task change expensive is ceremony that gets skipped — and a skipped
skill protects nothing. Reserve that machinery for work that has actually grown into a fleet
(see `parallel-execution` and `phase-gate`).

## 4. Finish

Before the final review, ask how much review the change needs:

    node "<fleetmates root>/scripts/cli.mjs" review-depth --base <base branch> --root <project root>

It suggests `tests-only`, `two-lenses` (correctness and tests), `with-security` (correctness,
security and tests) or `all-lenses` from the size of the diff and the files history couples to
it. A changed path that names auth, sessions, passwords, permissions, payments, billing,
webhooks, migrations, crypto or a `.env` file lifts a small or medium diff to `with-security`
whatever its size. Size the final review by the suggestion, and tell
each reviewer to judge the diff against the plan's `## Acceptance` entries as well as the task
specs. The suggestion is advisory: the command exits 0 whatever it says, no gate reads it, and
your human partner's standing instructions outrank it.

When the plan has `## Acceptance` entries, run each entry that ends with `run:` and record what
proved the others, then list them:

    node "<fleetmates root>/scripts/cli.mjs" acceptance --run <runId> --plan <planPath> --entry <An> --check --root <project root>

    node "<fleetmates root>/scripts/cli.mjs" acceptance --run <runId> --plan <planPath> --entry <An> --pass --note "<what proved it>" --root <project root>
    node "<fleetmates root>/scripts/cli.mjs" acceptance --run <runId> --plan <planPath> --root <project root>

Record `--fail` for an entry the work does not meet. Name in your final message every entry the
list shows without `pass` evidence. The evidence is your own record, not a proof: no gate reads
it, and the command runs no test. `--check` is the exception: it runs the committed command and
records its exit code, with a receipt the inline guard reads.

After all tasks are complete and verified, use `finishing-a-development-branch` (if available)
or otherwise confirm tests pass and present integration options to your human partner.

## When to stop and ask for help

Stop immediately when you hit a blocker (missing dependency, failing test, unclear
instruction), when the plan has a gap that prevents starting, or when a verification fails
repeatedly. Ask rather than guess.

## Remember

- Shared state with the fleet path: `.fleetmates/<run-id>/`, `init-run`, `digest`, resumable via
  `fleet-lifecycle`.
- Checkpoint per task or per batch, with the user — not per phase, not automated.
- No gate manifest required; the plan's own verification steps stand in for one.
- Scale up to `parallel-execution` any time without rewriting state.
