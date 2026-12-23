# Changelog

## v2.15.0

### Added

- `verify`: a standalone check for any git repository, with no run, plan or manifest. It runs the
  project's own command checks (from `fleetmates.gate.json`, or inferred for npm, Cargo, Go and
  pytest projects) on the work tree, and fails a change that is empty, switches a test off or
  deletes a test file. A deleted test file whose every test name is declared again in an added
  test file counts as split or moved: it is listed under `allowed` instead of failing. Names are
  read with regular expressions for JS, Python, Go and Rust, not parsed. Deterministic: no model
  is called. `package.json` now declares a `fleetmates` bin, so `npx fleetmates verify` works
  where the package is installed.

### Changed

- Outside a git repository, the SessionStart hook injects a short pointer to the process skills
  instead of the whole routing entrypoint, since a fleet needs a git repository. Version notices
  are still reported. A subdirectory of a repository and a linked worktree get the full
  entrypoint as before.

## v2.14.0

### Added

- An inline Stop guard. An Acceptance entry that ends with `run: \`<command>\`` is checkable:
  `acceptance --entry <An> --check` runs the command from the committed plan and keeps a receipt
  with the exit code and a fingerprint of the working tree. `inline-bind --run <id> --plan <path>`
  binds the current session (`CLAUDE_CODE_SESSION_ID`, or `--session`) to an inline run, and the
  Stop hook then holds the stop, once per turn, while a checkable entry has no receipt, a failing
  one, or one taken on a tree that has changed since. The commands are read from the plan at the
  commit the session was bound at, so editing or deleting an entry does not satisfy the guard; a
  committed plan change is reported until the session binds again, and binding again prints what
  it replaced. `suspend` and `abandon` release it. `executing-plans` and `writing-plans` describe
  both steps.
- The `security` review lens carries its own checklist (authorization and tenant scoping, account
  enumeration, rate limits, sessions and reset tokens, injection and open redirects, output
  escaping, CSRF, secrets, webhook signatures and replay, client-supplied amounts, uploads, CORS)
  instead of the generic prompt.
- `review-depth` has a risk floor: a changed path naming auth, sessions, passwords, permissions,
  payments, billing, webhooks, migrations, crypto or a `.env` file lifts a small or medium diff to
  the new `with-security` suggestion (correctness, security and tests). Its JSON gains `risky`,
  the matched paths. It stays advisory.
- Implementers look up how a library, tool or service behaves in the installed version or its
  official docs, fetched with `curl` when the tool is not installed, and mark what they could not
  check as unverified. They end `summary` with an
  `Assumptions:` line naming the defaults, placeholders and skipped cases they chose. Both rules are
  in `tm-implementer` and in every brief; no gate check reads either.
- `grilling` treats a fact from outside the repository as a lookup with a named source.
- `tm-reviewer` shows one finding with enough evidence to report and one to drop.

### Fixed

- `writing-skills` listed six CLI subcommands as the only real ones. It now points at the usage
  text the CLI prints.
- `usage` finds the sessions of a project whose path has a space, a dot, an underscore or another
  special character, or whose folder name is longer than 200 characters. It follows the names
  Claude Code 2.1.355 creates, which are not documented and can change.
- The "fixed prefix" share in `usage` counts only prefix that was read from the cache, so it no
  longer exceeds 100%. Shares are lower than before for a session where a turn wrote its prefix.
- The quiet reporter prints the stack of what a failing test threw, and of its causes, instead of
  node's wrapper, which has no frames.

## v2.13.0

### Added

- `FLEETMATES_EXECUTION=inline`: the session-start hook injects the entrypoint without the
  fleet-or-solo section, the `parallel-execution` routing row and the reference section for
  `fleet-or-solo.md`, and states instead that written plans run inline with `executing-plans`
  and a fleet runs only when the user asks for one by name. Only the injected context changes;
  every skill, agent and command stays installed. Any other value, or none, changes nothing.

### Fixed

- The two synchronous hooks that had no `timeout` now declare one: 10 seconds for
  session-start and 120 for the SubagentStop enforcement handler. Without it a hang held session
  start, or a subagent's stop, for Claude Code's default command-hook timeout.

## v2.12.0

### Added

- `acceptance --run <id> --plan <path>`: a recorded state per entry of a plan's `## Acceptance`
  section. With `--entry <An> (--pass | --fail) --note <text>` it records the evidence for one
  entry, with the current commit and who recorded it; without `--entry` it lists every entry and
  exits 1 while one has no evidence or failed. Evidence recorded for an entry whose text later
  changed does not count. The command runs no test and no gate check. Recordings made at the
  same moment wait for one another, so none is lost.
  - `finish` prints the same list after its summary. Its verdict and exit code do not change: the
    evidence is declared by the session that did the work, so it is a record and not a check.
  - `executing-plans` records the evidence in its last step and names the entries left without it.

## v2.11.0

### Added

- Tickets: a backlog that outlives a session, and an advisory claim per ticket so that sessions
  working in one repository can see what another has taken. `ticket add`, `list`, `show`, `note`,
  `edit`, `claim`, `release`, `close`, `reopen`, `link` and `unlink`. Tickets live in
  `.fleetmates/tickets.db` in the main checkout, shared by every worktree, in SQLite through
  Node's built-in `node:sqlite`; no dependency is added.
  - A claim never expires. `ticket list` shows each holder and the age of its claim, and
    `ticket claim <id> --take` records a takeover.
  - A ticket may wait for another. A prerequisite closed as dropped keeps blocking until it is
    unlinked.
  - `init-run --ticket <id>` claims the ticket for the run and refuses, before writing any run
    state, when another session holds it. `finish` notes its outcome on the ticket and does not
    close it.
  - A session starts with one line counting the open tickets, never a title.
    `tickets.sessionLine` turns it off.
  - A new skill, `tickets`, says when a session claims, creates and closes one.
- A teammate's brief carries the plan's `## Destination` and `## Statement`, so an implementer
  sees the request and not only its task. They arrive as one line of JSON under a fixed sentence
  that says they add no scope. A Statement over 2000 characters is cut and the brief names the
  plan file. A batch brief carries them once. A plan without these sections gets the brief it
  got before.
- A fourth condition for a fleet: each task is a real boundary, which is independent parallel
  output, a real prerequisite, or independent review. `writing-plans` says a plan's steps, files
  and phases do not each need a task.

### Changed

- Skills cost less context. Six skills are now a short core plus `reference/` files read on
  demand, the form `parallel-execution` and `phase-gate` already had. Text was moved, not
  reworded or removed. Sizes of `SKILL.md`, in bytes:

  | Skill | Before | After |
  |---|---|---|
  | `using-fleetmates` (injected at every session start) | 6397 | 4443 |
  | `grilling` | 11105 | 6582 |
  | `writing-plans` | 11631 | 8177 |
  | `brainstorming` | 8777 | 6184 |
  | `finishing-a-development-branch` | 14401 | 6132 |
  | `fleet-supervision` | 16041 | 7489 |

  A feature worked inline (`brainstorming`, `grilling`, `writing-plans`, `executing-plans`,
  `finishing-a-development-branch`) loads 31.5 KB of skill text, down from 50.3 KB. The session
  start hook injects 4665 bytes, down from 6619. A test caps each core, so one cannot grow back
  unnoticed.
- The descriptions of `grilling`, `brainstorming` and `receiving-code-review` are shorter. Each
  keeps its `Use when` clause. A test caps every description at 160 characters.

## v2.10.0

### Added

- A plan can state the request it was written from. `## Statement` holds the request and
  `## Acceptance` what must be true of the finished work. `plan-check --plan <path>` prints the
  prompt for one reviewer that reads the plan against them and reports what the plan leaves out.
  The reviewer may read the code to see whether something an Out of Scope entry excludes is
  needed.
  Gates and reviewers judge the work against the plan, so a plan that excluded something the
  request needed used to pass every gate. The run review now also judges the integrated diff
  against the Acceptance entries.
- `review-depth` measures a branch's diff and suggests how much review it needs: the suite only,
  two lenses, or every lens. It is advisory: it exits 0 whatever it suggests and no gate reads it.
- `cost.stopAtBudget` (off by default). When on, `workflow` and `dispatch` start nothing once the
  priced spend of the current session's subagents reaches `cost.budget`. Teammates already running are not stopped.
- The README and the `phase-gate` skill show static analysis tools as `command` checks.
- `doctor --hooks --stop` prints, under `stopGuard`, the one case in which the Stop guard blocks
  and every case in which it lets the stop through. The installation reference lists the same
  cases, and the README says the guard fails open.

### Changed

- `init-run` refuses a plan that has `## Out of Scope` without a `## Statement` and at least one
  `## Acceptance` entry, as it already refused one without a `## Destination`. Plans without
  `## Out of Scope` are not affected. An existing plan that declares Out of Scope needs the two
  sections added before a new run can be created from it.

### Fixed

- Releasing or reclaiming a storage lock no longer fails with `ENOTEMPTY`, leaving a `.stale`
  lock entry behind, when a waiting process creates its reclaim token inside the lock directory
  while that directory is being removed. The removal is repeated. Seen once in 480 contended
  acquisitions on Linux.
- Required native verification no longer fails with "restrictions were not independently observed"
  when the `codex` on `PATH` is a version manager's link (mise, asdf). Resolved, that link is the
  manager itself, and under the clean environment the verification uses it tried to download a
  Codex. Such an entry is now passed over, so the runtime is reported as unavailable unless the
  real binary's directory is on `PATH`.
- The test suite passes on npm 12, whose `pack --json` prints an object where npm 11 printed an
  array, and on Linux with `fs.protected_hardlinks` on, where a deck test could not hard-link the
  node binary.

## v2.9.2

### Fixed

- Installing or updating the plugin no longer fails with `EALLOWREMOTE` on npm 12, whose default
  refuses a package fetched by tarball URL. The marketplace now installs from the `directory`
  branch of this repository over git instead of from npm. That branch holds the same files the npm
  package ships and is refreshed by each release. Measured on Claude Code 2.1.322 and Codex CLI
  0.167.1; Codex does not accept the `github` source type, so the entry uses `url` with a `ref`.
- Hook receipts no longer stop once `hook-receipts.jsonl` reaches 1 MiB. The full file was
  refused on every write and the error was dropped, so `doctor --hooks` reported working hooks as
  unverified a day later. A full receipt file is now set aside as `hook-receipts.jsonl.1`, a new
  one is started, and `doctor --hooks` reads both. Run ledgers keep their bound and are not
  rotated.

## v2.9.1

### Changed

- `workflow --out` prints a third line when it derived the base branch itself, naming the branch
  and saying to pass `--base` if the run was cut from another one. The derived base is written
  into every brief as the task's checkout start point, and with `--out` nobody reads the briefs.

### Fixed

- A teammate whose resume fails after a provider-limit wait is orphaned without a stale
  `resumeAt` in its session record. The resume time is dropped as soon as the wait ends.

## v2.9.0

An A/B eval on 5 FeatureBench tasks found the same quality with and without the plugin, while the
fleet arm cost 5x to 12x as much; the orchestrator was about 30% of the fleet's cost and the
reviewers about 17%. The changes below cut those two shares.

### Changed

- Review runs once per run by default. An `agent` check gains `scope`: `"run"` (the default when
  it is absent) or `"phase"`, validated in the tracked manifest only. A run-scoped review leaves
  the phase gates, and `finish` computes one more entry, `run`, after the numbered phases: the
  command checks, the run-scoped reviews and `fileset-run`, or `phases.run.checks` when declared.
  A declared `phases.run.checks` still gets the run-scoped reviews it does not name, and
  `gate --no-fleet` keeps them in its own list, so a review is never left out of every gate.
  Its results arrive through `finish --results` under the key `run`, and a pending review there
  still fails the run. `"scope": "phase"` keeps a review in every phase gate. Existing manifests
  whose review has no `scope` move to run review; the inferred manifest writes `"scope": "run"`.
- `parallel-execution` and `phase-gate` are split into a core of at most 8 KB and `reference/`
  files the core names, read when the situation in its table comes up. The tests read each skill
  as one corpus, `SKILL.md` then `reference/*.md` in name order, through one shared reader, so a
  pinned sentence stays pinned wherever it lands.
- The watchdog's phase-idle exit prints nothing and exits 0; it still reports a stalled or orphaned
  teammate and a watch error. The skills say not to start it on the Workflow path, whose completion
  notification already wakes the orchestrator.

### Added

- `review-dispatch --phase run` and `collect-reviews --phase run` review the integrated diff
  `merge-base(base, run branch)..run branch`, stamped with the run branch tip, so any later commit
  on the run branch makes the findings stale.
- `fix --phase run` and `record-fix-round --phase run`: on `retry`, one `fix-<n>` task on
  `fleetmates/<run>/fix-<n>`, cut from the run tip, with the blocking findings and the cited paths
  some plan task declares, at most 2 rounds and then `escalate`. A finding citing only undeclared
  paths escalates at once, and only review findings are routable.
- `ownership` admits `fleetmates/<run>/fix-<n>` branches cut after the whole plan was integrated.
  Limit: a fix branch may change any path the plan declares, not only the files `fix` emitted,
  because that list is run state and no check reads it.
- `fileset-run`, a computed check of the run entry: every path changed on the run is declared by
  some task of the anchored plan, and a protected path only where a plan line marks it
  `(protected)`. It reads git and the anchored plan only.
- The Workflow profile emits `review-run` and `collect-run` before `finish` for a run-scoped
  review, and the controller builds the `run` entry of its finish results. Limit: on a run fix
  retry the controller stops with `run-fix-required` instead of running the round, and the fix
  route continues by hand.
- `workflow` without `--base` derives the base branch (the one of main/master that exists), so a
  phase is not dispatched with briefs that tell every teammate to stop and ask for one.
- `parallel-execution/reference/headless.md`: in print mode, background tasks still running 10
  minutes after the last turn are stopped; set `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0` for a
  headless fleet run (measured on Claude Code 2.1.306).
- `workflow --out <file>` writes the generated script to the file and prints only its path and a
  one-line summary.
- A self-inspection rule in the `parallel-execution` core: the orchestrator does not review diffs
  or re-run the suites the gate runs, except to investigate a FAIL verdict or a merge conflict.
- A plan check before execution in `parallel-execution`, `executing-plans` and `writing-plans`:
  the Out of Scope section excludes nothing the task statement requires, and every dependency
  exists. It is prose guidance, not enforced.
- Batched implementers. The ergonomics key `batchSize` (default 3, settable in
  `fleetmates.local.json`; `1` restores one teammate per task) groups a phase's tasks by tier, in
  plan order, into batches. The generated Workflow dispatches one `tm-implementer` per batch with
  the batch's model and a schema of one result per task, then flattens the answers to the per-task
  result shape, reporting every task without one `orphaned`; `workflow --out` names the batches.
  `brief --task A --task B` composes one batch brief: each task still checks out its own branch
  from the base, runs `locate`, commits and runs `complete` before the next. With `batchSize` 1 the
  generated script is unchanged byte for byte. The headless `dispatch` driver stays one task per
  teammate. Limits: a batch's tasks run in sequence, so a phase takes longer; the `SubagentStop`
  hook checks a stop against the batch's latest located task only; a teammate that dies mid-batch
  leaves its later tasks `orphaned`.
- `usage` shows each subagent's peak context. With the new `cost` config it prices each subagent
  per million tokens in your currency (`cost.prices`, with `*` as a fallback), shows the peak as a
  share of the model's window (`cost.contextWindows`, `!` at 85% or more), and warns at 80% and
  100% of `cost.budget`. The budget never stops a run or changes an exit code.
- A headless teammate whose turn ends on a retriable provider limit is waited out and continued in
  the same session, instead of being orphaned. `harnesses.<name>.limitWaitMinutes` caps a wait
  (default 60, 0 turns it off). Only OpenCode names its errors today.
- `retro --run <id>` prints proposed learnings from a run's fix rounds, failing gates, orphaned or
  failed teammates and limit waits, in the `fleetmates.learnings.md` format. It writes nothing.

### Fixed

- `usage` counts an assistant message once. Claude Code writes one transcript line per content
  block, each repeating the message's id and usage, so turns, output and cache tokens were summed
  two or three times over, and a priced report came out about double.

## v2.8.0

### Added

- An OpenCode harness (`--harness opencode`), EXPERIMENTAL: built on facts measured against
  OpenCode 2.2.5 (`@opencode/cli`), but its successful-turn path has never run, because every
  measurement was taken on a free tier that refuses the first model call. If the real event shape
  differs, a working turn is reported as orphaned. OpenCode has no operating system sandbox, so
  the only layout is a git-less checkout the host commits from (`sandbox: "files"`, with the
  opt-in `"none"`), the child gets an allowlisted environment, and concurrent OpenCode teammates
  are not isolated from each other. Every dispatch prints these limits.
- `docs/reference/deepseek.md`: running the whole fleet on DeepSeek through its
  Anthropic-compatible endpoint, with no adapter.

### Changed

- `ci-local` runs each job in an environment shaped like a fresh hosted runner by default: an
  empty `HOME` and XDG directories, with the toolchain directories (mise, asdf, volta, rustup,
  cargo, pyenv, nvm, bun, the npm cache) kept, and under `platform-sim` (symlinked temp dir with a
  space, `core.autocrlf=true`, `umask 077`), with the workflow's `env` applied over both.
  `--keep-home` and `--no-platform-sim` turn either off. Before this a test that read the
  developer's own `~/.config` or assumed a canonical temp path passed `ci-local` and failed on the
  runner.
- `platform-sim` sets `core.autocrlf=true` through `GIT_CONFIG_SYSTEM`, including the user's
  own system config, instead of `GIT_CONFIG_GLOBAL`. That is the level Git for Windows sets it at
  on a runner, and it leaves the global config alone: the global override made git ignore every
  `HOME`-based `.gitconfig`, so a test that points git at a fake `HOME` failed under the simulator
  and passed on every runner.

## v2.7.0

### Added

- Platform simulator. `cli.mjs platform-sim -- <command...>` runs a command with `TMPDIR`, `TMP`
  and `TEMP` reached through a symlink whose path holds a space, `GIT_CONFIG_GLOBAL` setting
  `core.autocrlf=true` over the user's own global config, and `umask 077` on POSIX, prints one
  `platform-sim: applied ...` line and exits with the command's code. On Windows the symlink and
  umask conditions are skipped and named. A gate `command` check with `"platformSim": true` runs
  under it instead of plainly.
- Flaky detector. `cli.mjs flaky [--report <path>] -- <command...>` retries a failing command
  exactly once; with a JUnit report it retries only the failed tests for node:test, vitest, jest and
  pytest. A pass on the retry exits 0, prints `flaky: <id>` per test (ids are
  `<file>::<classname>::<name>`) and records the test in the tracked `fleetmates.flaky.json`, which
  is in the protected set and is written only from the main worktree or under `GITHUB_ACTIONS=true`.
  A run is excused only when every failed test passed on the retry or is already quarantined, and
  an excused run prints the exit code it overrode; a command without a report that fails twice is
  always red. Under GitHub Actions it prints `::warning` annotations and a step summary table. A
  gate `command` check with `"flaky": true` runs through it, retrying the whole command. A malformed
  quarantine file is refused with exit 2.
- `portability` review lens, added by `review-dispatch` and expected by `collect-reviews` when a
  workflow under `.github/workflows` runs on macOS or Windows.
- `doctor` prints a `CI:` section warning when no workflow runs on a pushed run branch, when the CI
  matrix covers one operating system that `package.json` does not restrict the package to, and when
  no workflow step runs the flaky detector, and suggests removing a quarantined test after 20 passes
  in a row.
- `cli.mjs ci-wait --branch <name> [--minutes <1-720>]` polls the branch tip's GitHub Actions
  workflow runs through `gh api` every 30 seconds. It exits 0 when every run concluded `success` or
  `skipped` (or the tip has no workflows, printing `no CI workflows: skipped`), 1 when one failed, 3
  when runs are still pending at the deadline and 4 when `gh` cannot read them. It never pushes.
  `finishing-a-development-branch` gains a `Remote CI` step that pushes the run branch, asking first
  unless `ci.push` is `auto`, waits through `ci-wait`, and does not offer the merge while CI is red,
  pending or unreadable.
- Config keys `ci.push` (`ask` or `auto`, default `ask`) and `ci.waitMinutes` (1 to 720, default
  60), accepted by `config set` in either layer.
- `cli.mjs ci-local [--dry-run]` mirrors the remote CI on this machine: it runs, in order, the
  `run:` steps of every job in a push or pull request workflow whose runner is this OS, with the
  step's shell, env and working directory and `GITHUB_ENV`/`GITHUB_PATH` carried between steps,
  and stops at the first failure (exit 1). It skips and names `uses:` actions, other OSes, and the
  expressions and `if:` conditions it cannot evaluate; exit 3 when nothing runs here. A global
  git config file a step changes is restored after that step, and the run names it. The
  `finishing-a-development-branch` Remote CI step runs it before any push.

### Fixed

- The flaky detector read a `>` inside a quoted report attribute, such as a file path, as the end
  of the testcase tag, so the test did not match its quarantine entry.
- The integrator replay tool's scratch clone pins `core.autocrlf=false`, so a global
  `core.autocrlf=true` no longer checks the replayed files out as CRLF and fails a faithful session.

## v2.6.0

### Added

- Fleet watchdog. `cli.mjs watch --run <id> --plan <path>` prints one JSON event per line (`start`,
  `resume`, `respawn`, `orphan`, `unmeasured`, `watch-error`, `exit`) for the orchestrator to run
  under `Monitor`, walking a stalled or spinning teammate up a resume, respawn, orphan ladder kept in
  `.fleetmates/<run>/watch.json`, and exits on its own when the phase has nothing in flight.
  `cli.mjs rescue --run <id> --task <t>` saves a teammate's uncommitted work as a patch under
  `.fleetmates/<run>/rescue/` and removes its worktree, refusing a worktree of another repository.
  Seven `watch.*` config keys (`enabled`, `resumes`, `respawns`, `staleMinutes`, `intervalMinutes`,
  `learn`, `spinFailures`). Spin detection marks a working teammate whose ledger records the same
  command failing `spinFailures` times with no pass in between. The stale window is learned per
  repository from finished tasks the watchdog never acted on, clamped to 10-60 minutes. Watchdog
  state is supervision only and is read by no gate check.
- `grilling` asks up to four questions per round, in one `AskUserQuestion` call. A question that
  depends on another in the same round waits for the next round, and a round is never padded to
  reach four. `brainstorming` follows the same rule.

### Fixed

- A failed Bash call is now recorded in the event ledger, through `PostToolUseFailure`, and a
  successful one as `pass`. Claude Code's real hook payloads carry no exit code, so before this
  every success was recorded `unknown` and no failure was recorded at all. `doctor --hooks` reports the
  `PostToolUseFailure` receipt when seen and does not require it.
- The event ledger no longer refuses every write when the repository is reached through a symlink
  or a Windows 8.3 short name, as macOS temp directories and Windows CI runners are. Links are now
  refused only from the outermost `.fleetmates/` down, and a run id may not contain `fleetmates`
  or `.fleetmates`, so a teammate still cannot redirect its ledger outside the repository.

## v2.5.0

### Added

- The `grilling` skill: a requirements interview that walks the feature as a design tree, asks one
  question per message with its own recommended answer, reads the repository instead of asking what
  a file can answer, and keeps an open-questions ledger of resolved, open and deferred decisions. It
  stops when no branch is open and the user confirms, never at a question count. `brainstorming`
  hands its question phase to it, and its spec self-review now checks the ledger left nothing
  unresolved or silently dropped.

## v2.4.0

### Added

- Bounded workflow execution. `workflow-execute` runs a fixed profile (`bug-fix`, `feature`,
  `migration`, `ui` or `research`) from a version 1 request with no defaults, through `init-run`,
  each phase's dispatch, reviews, gate and a host-bounded merge, then acceptance and `finish`.
  `workflow-resume` reuses earlier outputs only after revalidating them; `workflow-status` only
  reads; `workflow-resolve` records the outcome of an effect the journal left unknown;
  `workflow-accept` retains acceptance evidence per criterion for the run branch's current tree;
  `workflow-prune` removes unreferenced artifacts past their retention bounds. `workflow-execute`
  and `workflow-resume` exit 0 only for a `verified-complete` report and 4 for any other.
- Profiles and the controller. `workflow-profile` expands a profile in dry-run mode. The controller
  journals each step before it runs and reads its outputs back before the next one. Repair rounds:
  on a gate FAIL and a `retry` decision it redispatches only the named tasks, at most the smaller of
  `maxRepairRounds` and the phase's fix budget, and at most 9 under the driver journal.
- A strict execution journal in the driver. Given an execution contract, it persists each attempt
  before spawning, binds model, effort and prompt to it, and recovers from it. Journal and
  artifacts are private and size-bounded under the git common directory. `execution-record` and
  `execution-status` store and reconcile execution observations.
- Required prerequisites. `environment-check` verifies a committed recipe at an exact commit, and
  `dispatch`, `dispatch-reviews` and `dispatch-integrator` take `--environment` and `--role-policy`.
  A required policy never falls back to legacy dispatch: a valid committed contract that cannot be
  honoured exits 4, a missing, uncommitted, modified or invalid one exits 2.
- Reviewed host integration. The controller merges each phase itself after a passing gate, bound to
  its own worktree, with conventional merge subjects. It refuses Git configuration that runs
  commands, except the filter `git lfs install` writes, verbatim, in user or system configuration.
- `dispatch --execution <absolute path>` hands an execution contract to the driver, and
  `dispatch --fix-round --task <id>` (repeatable) redispatches only the named tasks with a fix-round
  brief that keeps the task branch tip. `dispatch-integrator --isolated-legacy` runs the integrator
  in a registered worktree and accepts its work only after checking the result, one merge per task
  in plan order, the declared files and ownership.
- Completion obligations. `finish` reports `obligations`; `verifiedComplete` needs passing
  acceptance evidence for every required criterion, the driver's own verification and native
  verification.
- Security lint for agent instructions. `scripts/security-lint.mjs` scans `skills/` and `agents/`,
  and a commit's changed instruction files including `AGENTS.md`, in CI and inside the mandatory
  `fileset` check, with fixed diagnostics that never forward instruction text.
- Also new: `ci-status`, `feedback-draft`, `workflow-report` reviewer outcomes, private command
  output logs on gate results, `**Acceptance:**` and `ui:` task contracts, `digest --ledger`,
  `doctor --hooks`, `bind-session` with a main-session `Stop` guard, and `suspend`, `resume`,
  `abandon` and `run-status`.

### Changed

- `gate` exits 5 for a FAIL whose only failed entries are `derive` and/or `run-state`, so no check
  judged the work; a check that failed beside `run-state` keeps exit 1. The controller treats exit
  5 as infrastructure, never as a code failure.
- `message` exits 4 unless the resumed turn produced a new valid result. It used to exit 0 after a
  spawn failure or a clean exit with no result. A Cursor result in the stream file now counts.
- Reviewers check the tracked task specification and declared scope before their lens.
- The quiet test reporter names the file and line of each failure.

### Fixed

- Many recovery and journal fixes from the execution-recovery audit and the release runs. Among
  them: an unlocked journal read skips an appender's young in-flight temporary; a failed attempt is
  superseded once a later attempt of the same execution, task and step completes; the controller
  refuses a task the driver orphaned; the strict driver accepts `complete` exit 4 only when every
  non-passing check is a pending `agent` or `mcp` check; dead-lock reclaim in the artifact store is
  safe across processes and bounded; strict actions are refused after uncertain effects and in
  ended attempts; repair rounds are idempotent on resume.
- Git output is decoded as a stream, so UTF-8 split across chunks survives, and numeric task ids
  survive in fleet reports.
- The strict driver run directory and the isolated integrator session directory are canonicalized
  under linked paths, such as the macOS `/var` link.

### Known issues

- Strict execution and native verification are POSIX-only. On Windows `workflow-execute`,
  `workflow-resume`, `workflow-status`, `workflow-resolve`, `workflow-accept`, `workflow-prune`,
  `execution-record`, `execution-status` and `dispatch --execution` refuse with exit 2 and one line
  naming the reason. Legacy dispatch is unaffected.
- The controller writes `maxAttempts` 10 into every dispatch execution contract, whatever the
  request says. This is an open design call.
- `dispatch-integrator --isolated-legacy` gives the agent full same-user authority. Its limits are
  prompt instructions, and its checks run afterwards and see only refs, the checkouts and the
  result file.
- Issues 33, 42, 43, 44 and 45 remain open, as README's execution sections state.
- Flaky tests, each reported and not reproduced: the harness-codex test "ordinary pipeline timeout
  stops its own delayed child fixture" under load; a one-off native crash in
  `tests/plan-context.test.mjs`; the hub test "fm ls lists each PTY with its repo, pid, start and
  attached clients" under load; the hub watcher test at
  `hub/test/unit/fleetmates-adapter.test.mjs:291`; and `tests/inventory-gate.test.mjs` picking up
  `tm-report-*` temporary directories when tests share one TMPDIR.

## v2.3.1

### Fixed

- Windows. The suggested manifest no longer gives a `node --test` suite a report in sh syntax, which
  `cmd.exe` does not expand; reading a report refuses a link there too, where there is no
  `O_NOFOLLOW`, by checking the file before opening it and matching the opened handle to it. The
  new tests run under `cmd.exe`. v2.3.0 was tagged but never published: its Windows tests failed.
- The fsmonitor adversarial test gives git its hook by a relative path, so it holds under the
  hostile-TMPDIR sweep.

## v2.3.0

### Added

- Test inventory. A `command` check may declare a JUnit `report`; the gate then runs it on the run
  tip before the phase as well and adds `<name>:inventory`, which fails when a test that ran is gone
  or skipped (approved by `- Test (drops)` in the plan) or a new test is skipped where the gate runs
  (approved by the manifest's new `skips`, with a reason). Tests skipped before and after are
  reported, never failed, and `finish` names them. `complete` skips it; the suggested manifest for
  `node --test` carries the report, and vitest and mocha get their refusal of a focused test.
  cargo-nextest, which leaves ignored tests out of its JUnit, is covered by a `nextest-list.json`
  written beside the report.
- Protected paths. A task may change the gate manifest — or a path the manifest's new top-level
  `protected` array lists — only when its plan line carries the ` (protected)` modifier, e.g.
  ``- Modify (protected): `fleetmates.gate.json` ``. Otherwise `fileset` fails with a
  `protected` line, and a hand-resolved merge conflict on such a path fails `ownership` unless a
  task that merge integrates marks it (a base merge may resolve one on a file only the base changed).
- `fileset` and `ownership` are injected into every phase whose manifest omits them; `gate`
  reports them in an `injected` field and the other commands print a line.

### Changed

- `ownership` judges every commit on the run branch's first-parent chain by what it carries: an
  integration merge may carry only files the tasks it integrates declare, and a task integrates a
  parent only when it is on the task branch's own first-parent chain. Reachability from a later
  phase's branch no longer explains an earlier merge or a direct write, so a fast-forward
  integration now fails. In an octopus, each task-side parent must stay inside the declared set of
  the tasks that integrate it.
- The main worktree's cleanliness no longer trusts the repo's `fsmonitor`, `checkStat` or
  `trustctime` settings, and `ownership` fails when the manifest is marked skip-worktree or
  assume-unchanged. `gate`'s JSON output neutralises C1 controls and U+2028/U+2029.
- A plan whose `**Files:**` block holds a line shaped like a file line that is not one of the
  recognised forms is refused, naming the line; it used to drop that file silently. `init-run`
  exits 2; every command that reads the plan refuses too (`gate`, `complete`, `finish` and
  `prune-run` fail on `derive`; `doctor`, `liveness` and `plan-drift` exit 2), so an in-flight run
  whose anchored plan carries such a line needs the line fixed by a plan amendment on the base.
- `--enforcement-only` no longer refuses a manifest without enforcement checks: it always has the
  injected ones to report.

### Fixed

- `ownership` no longer explains a commit on the run branch's first-parent chain by its being
  reachable from a task branch, and an integration merge may carry only files the tasks it
  integrates declare (plus what a base parent changed). A later phase's branches fork from the run
  tip, so an evil integration merge, a direct write, a payload committed on a side branch and
  merged with an ordinary `--no-ff`, or a landed task branch re-merged after growing a commit
  outside its set, read as explained, at every later gate and in `finish`.

## v2.2.0

### Changed

- On the Claude harness, `mid` implementer tasks dispatch to opus instead of sonnet. Evidence:
  a 30-task replay (tools/replay/data) — opus passed 29/30 at mean US$1.52 and 5.4 min vs
  sonnet 29/30 at US$3.87 and 14.1 min. To restore sonnet, pass a different `--models` map
  on the dispatch side (config stores tiers, not models); see README "Why mid runs on opus".
- The integrator's fixed tier is now `cheap` (haiku), from a replay of 14 past integrations
  across 3 repositories: haiku 14/14 vs sonnet 14/14, 0 wrong-tree, mean US$0.049 vs
  US$0.171 (tools/replay/data/integrator-verdict.json). The sample held no conflicted
  integration, so conflict handling on haiku is unmeasured. A configured
  `agents.integrator.tier` still overrides it.
- `tm-integrator` now escalates every merge conflict, with both hunks and the owning task ids,
  instead of resolving trivial ones itself. The phase gate's `merge` check already fails on any
  conflict, so a conflict at integration means the tree changed after the gate.

### Fixed

- `tools/replay/replay.mjs` refuses a value-taking flag given without a value and matches run
  ids across hyphens (`foo` no longer resolves to `foo-bar`'s merge). It recognises another
  run's merge from a leading `merge(<run>):` subject, or from a trailing `(<run>)` naming a
  known run. A failed `preview.link` copy records the cell as `invalid` instead of `fail`, and a
  nested `preview.link` entry under a symlinked base-tree directory is refused. Copied link
  trees are read-only only while a replay session runs and are fingerprinted before and after
  it; any change fails the cell as `link-modified`. Gate commands run on a writable copy, as in
  the real gate.
- `tools/replay/integrator-replay.mjs` shell-quotes its resume command, verifies each merge's
  second parent is the dispatched task tip, honours `optional` command checks, and prints
  per-cell progress and session-error reasons.

### Added

- `tools/replay/` — the replay tool, the integrator census and the integrator replay,
  operator tools not shipped in the npm package.

## v2.1.0

### Added

- A headless driver and a Codex adapter, alongside the existing Claude Code Workflow path. New
  commands: `dispatch`, `dispatch-reviews`, `dispatch-integrator`, `message`, `sessions`.
- `harnesses.codex.*` config: `sandbox` (`clone` default, `files`, `full`), `network`,
  `timeoutMinutes`, `tierModels`.
- A Cursor adapter (`--harness cursor`): teammates run in a scrubbed, git-less checkout that the
  host commits, with `--sandbox enabled` and never `--force`.
- `harnesses.cursor.*` config: `sandbox` (`files` only), `network`, `timeoutMinutes`, `tierModels`.

### Fixed

- Codex `files` sandbox: the teammate's edits were never committed to its task branch. The host
  now commits the checkout through the same hardened path the Cursor adapter uses.
- `files` checkouts are written byte for byte from the tree instead of through `git checkout`, so
  `core.autocrlf`, `eol` attributes and smudge filters no longer make every file read as edited
  (measured on Windows CI).
- `files` mode prompts (Codex and Cursor) open with an override for the implementer persona's git
  steps, which cannot succeed in a checkout without a repository.
- Codex `files` mode refuses a change to a control path (`.cursor/*.json`, `.claude/settings*.json`,
  `.vscode/`) instead of dropping it silently.

## v2.0.1

No change to the plugin itself — the published files are identical to 2.0.0.

- The first release published by `release.yml` through npm trusted publishing, so it is the first
  `fleetmates` version on npm with a provenance attestation. 2.0.0 was published by hand.

## v2.0.0

**claude-teammates is now fleetmates**, published on npm as `fleetmates`.

### Breaking

- Plugin, marketplace and npm package are `fleetmates`; skills are namespaced `fleetmates:`, and
  `using-teammates` / `teammates-config` are `using-fleetmates` / `fleetmates-config`.
- On disk: `.fleetmates/`, `fleetmates.gate.json`, `fleetmates.local.json`, task branches
  `fleetmates/<run>/<task>`, claim refs `refs/fleetmates/…`, and the `fleetmates-map` header in map
  notes.
- The update-check opt-out is `FLEETMATES_UPDATE_CHECK`; `CLAUDE_TEAMMATES_UPDATE_CHECK` still works.

### Migration

- The first CLI command in a repository migrates every legacy name, or refuses with exit 2 while a
  teammate is live or when both spellings exist. A failure part-way exits 4 and prints how to
  reverse each completed step.
- SessionStart warns while `claude-teammates` is still installed beside `fleetmates`.

### Distribution

- The marketplace installs the plugin from npm, and the package ships without tests or docs.
- The update check reads the npm registry instead of `plugin.json` on GitHub.
- `release.yml` publishes a `v*` tag through npm trusted publishing, after the three-OS matrix.

## v1.3.0

Every open finding in `docs/followups/2026-08-27-purge-open-findings.md` is closed, and the
measurement that closed the largest of them is a script now. `npm test` 2211 | 2208 pass | 0 fail
| 3 skipped, green on all three platforms; `npm run test:hostile-tmpdir` PASS.

### Added

- **`brief --fix-round`.** The ordinary brief opens with `git checkout -B <branch> <base>`, which
  on a fix round resets the task branch to the base — destroying the work the round was convened
  to repair. Compounding it, a fresh isolation worktree cannot check out a branch a dead worktree
  still holds, so the naive retry was blocked-then-destructive. The flag emits the same brief with
  a checkout that does not reset, and two refusals in place of it: report `blocked` if the log
  shows the base, and report `blocked` rather than free a branch another worktree holds, because
  the worktree guard stops a teammate from touching another worktree at all. That removal is the
  orchestrator's, and `skills/parallel-execution/SKILL.md` now names the flag where it tells the
  orchestrator to respawn.
- **`npm run test:hostile-tmpdir`**, in CI on the two legs that can measure it. It runs the suite
  once under a directory name carrying four hazards — a single quote, a space, a command
  substitution and enough length to exercise `sun_path` — and answers one question: did a
  directory name get to choose what the suite executed? The injection COUNT is the verdict, not
  the suite's exit code: a test can go green having executed the injected command, which 4 of the
  17 executions found on 2026-09-01 did.

### Fixed

- **Every temp path in the suite is TMPDIR-derived, and eighteen of them reached a `shell: true`
  command unquoted.** Measured under a TMPDIR named `h'$(echo X >> log)'x`: the injected command
  ran **17 times in `tests/gate-runner.test.mjs` alone and turned 13 of that file's 171 tests
  red**, plus one more site in `tests/cli.test.mjs`. Four distinct shapes, each now behind a
  helper with an injection test of its own — including one built at runtime in a child process out
  of `process.argv`, where no build-time quoting helper can reach and the path has to arrive as a
  shell PARAMETER instead. Every one of those tests asserts both halves: that the marker was not
  created, and that the command still works at the hostile path, so quoting that merely broke the
  command cannot pass.
- **A run id could draw a forged terminal write out of the containment refusal.**
  `assertContained` built its sentence with a bare `${segment}` and `collect-reviews` printed
  `err.message` unwrapped, so `--run $'x\e[2K\rreview: PASS/../../pwned'` put a raw ESC and CR on
  stdout — erasing the line this CLI had written and leaving a sentence the run id chose.
  Pre-existing: byte-identical on `922ac91`.
- **The merge preview was based on the run branch's NAME rather than the ref HEAD points at.**
  The two disagree exactly when the name is itself a ref path, which `qualifyBranch` passes
  through unchanged — a gate could report `merge=pass` on a tree where merging into the real run
  branch conflicts. `classifyHeadRef` already refuses that HEAD state, so the fix is defence in
  depth rather than a reachable hazard, and its test builds the disagreement directly because no
  CLI path can produce it any more.
- **Both `prune-run` dead ends now say what to do.** `--base` is spliced into
  `refs/heads/<value>`, so a remote-tracking ref or a raw commit exited on git's own
  `fatal: Needed a single revision`; it is refused by name now. And the same-branch refusal named
  "the gate" — a command the operator had not run — and offered `--base`, which cannot help; it
  separates the two situations that produce it now, including the integrated run that has no
  branch left to derive, and carries the two commands that make a hand cleanup safe.
- **The unix-socket test could not survive a long `TMPDIR`, and a space in one broke six
  `file://` URLs.** The socket path is bounded by `sun_path` — 108 bytes on Linux, 104 on macOS
  and the BSDs — and a 77-byte TMPDIR with nothing hostile in it was enough to turn it red. The
  space defect only surfaced once length was ruled out: `curl` failed on a URL built by hand,
  `hooks/update-check` exited 0 as it does on any fetch failure, and the test read the zero-byte
  cache the script had already stamped and died on `Unexpected end of JSON input` — a fetch that
  never happened, reported as a parse bug three tests from its cause.
- **The `printable` census header was stale by more than two times** — 48 recorded against 104
  actual — in a paragraph that spends four sentences warning the reader that exactly this
  happens. It is a test now rather than a number, so it cannot rot again quietly. It is a
  tripwire, not a budget: a new wrapper is supposed to turn it red.

### Notes

Two capabilities were considered, written, measured and **rejected**. Both have their reasoning
recorded in the tree so they are not re-litigated.

Hoisting `idRefusal` out of `init-run` to run for every command turns six `SANITISED_SITES` rows
red and closes nothing: a run directory is a directory anyone with write access can create, so a
hostile id does not need `init-run` to exist, the CLI must escape whatever it is handed
regardless, and refusing at the door only removes the route those rows use to prove it does.

A `--run-branch` flag for `prune-run` was rejected for the opposite reason — `doctor` takes one
and is read-only, while `prune-run` runs `git branch -D` and removes worktrees, and handing that
path an operator-typed name reopens the class `classifyHeadRef` exists to close.

One measurement worth carrying: the `sun_path` limit READS as a quoting failure and is not.
Reproduce with a long, benign `TMPDIR` before calling anything in that area a quoting defect.

## v1.2.1

The macos and windows legs of the matrix, red since v1.2.0 on two tests whose subject behaved
correctly on both. `npm test` 2190 | 2187 pass | 0 fail | 3 skipped, green on all three
platforms.

### Fixed

- **Two tests asserted linux's errnos as though they were every platform's.**
  `collect-reviews refuses when the previous results file can be neither removed nor emptied`
  matched `unlink failed (EISDIR` and the same for the truncate fallback. Only linux answers
  that pair: `unlink` on a directory answers `EISDIR` on linux and `EPERM` on darwin and win32,
  and the fallback opens and answers `EISDIR` on linux and darwin while win32, having no
  `O_NOFOLLOW` to open safely with, refuses before trying. The CLI printed the right refusal and
  exited 4 on all three throughout. The assertions are per-platform now and still require both
  attempts and both failures, which is the diagnosis that pair carries.
- **The flag-word guard was asserted to be unreachable on the platform that reaches it.**
  `the fused open refuses to build a flag word from constants it does not have` closed on
  `typeof fusedHolderOpenFlags() === 'number'`. On win32 `O_NOFOLLOW` is absent, so the guard
  does exactly what it exists for and returns `null`. That leg asserts `null` there now, and is
  the first thing in the suite to observe the missing constant **on-platform** rather than
  disclaim it.

### Notes

Both defects rest on one premise: a comment saying no leg of this suite runs on win32. It was
not stale — it was **false when written**. The three-platform matrix landed on 2026-08-07 in
`1f76b15`, released in v0.1.1; the comments asserting its absence were written on 2026-08-27, in
`9a45812` and `04a74d0`, twenty days later. It appears three times in `scripts/cli.mjs`, one of
which calls the win32 by-path preview branch unreachable on this suite's platforms when it is
the branch win32 always takes. All three are corrected.

Not closed, and not diagnosed: `a gate that exits of its own accord sweeps the check group on
the way out` timed out at 30s on macos once and passed in two later runs of the same code. One
occurrence in three, root cause unknown, left alone rather than guessed at.

## v1.2.0

Two runs' worth of work, closing the purge/teardown gaps and then closing what reviewing them
found. 152 commits, every phase gated PASS, `npm test` 2190 | 2187 pass | 0 fail | 3 skipped.

### Breaking

- **`collect-reviews` writes its results to a file, and `> results.json` no longer round-trips.**
  The command now writes `.teammates/<runId>/reviews/results-<phase>.json` and prints that path
  last, so the `gate --results <path>` that follows names a file that exists. The trailing path
  line is inside the captured bytes, so a plain redirect produces something `gate --results`
  refuses with exit 2, while the file the same command wrote exits 0 with verdict PASS. Pass the
  written path. Run without a redirect and without the file, and the review check sat `pending`
  forever while the gate reported FAIL with an empty `failed: []`, naming nothing to fix — which
  is what this replaces.
- **`--phase` is refused on a plan carrying more than one phase.** Omitting it used to resolve
  silently to the `default` manifest key and review every task branch in the run under one stamp.
  The refusal counts integer phases only, so a plan mixing `1` with `"2"` or `2.5` still escapes
  the fence; that limitation is documented where the guard is taught.

### Closed hazards

- **The run branch is resolved symbolically.** `currentBranch()` is reimplemented over
  `git symbolic-ref --quiet HEAD`, so the name never passes through git's abbreviation rules. A
  teammate that planted `refs/heads/refs/heads/<run branch>` — three ordinary `update-ref` writes
  from its own worktree — owned `ctx.runSha`, and `prune-run --yes` then deleted an unmerged task
  branch **reporting it as contained, exit 0**, with both reflogs already gone. `derive` now
  refuses a detached HEAD, a HEAD outside `refs/heads/`, and a name that is itself a ref path.
- **The merge-preview owner marker is vetted on the descriptor it read.** The marker is opened
  once with `O_RDONLY|O_NONBLOCK|O_NOFOLLOW` and `fstat`ed, so `isFile()` is asked of an object
  rather than of a name. While the vetting was an `lstat` by path, a regular file approved by the
  lstat could be swapped for a fifo before the read resolved the name again — and a fifo there
  made the read block forever, uninterruptible by `process.exit()` because the libuv thread parks
  in `open(2)`.

### Added

- Per-check `timeoutMs` in the gate manifest, with a command check bounded by a process-group kill.
- `prune-run` deletes a pruned task branch once the run branch **provably** contains it, proved by
  sha so a same-named tag cannot redirect the proof.
- A preview holds a claim file per holder for the duration of a command check.
- Every teammate brief and both agent definitions now state the environment walls, the claim
  discipline — *every claim written into a comment, a skill sentence or a test comment must be
  backed by a command you actually ran* — and the scope rules.

### Notes

What these runs did **not** close is recorded with each finding's own reproduction in
`docs/followups/2026-08-27-purge-open-findings.md`, including four pre-existing defects no task
owned, a bind-mount boundary pinned rather than closed, and the review-methodology findings that
nine and five review rounds bought.

## v1.1.6

Two review passes over code that had shipped without any.

- **`usage` could be made to report transcripts from anywhere on disk as this project's spend.**
  `readdir` and `stat` both follow symlinks, so a session directory whose `subagents/` was a
  symlink out of the store was **auto-selected with no `--session` flag**, and the walk read and
  attributed files outside the store. The hand-written walk had closed the symlink hole for links
  found *inside* it and left the one at its own entry point, under a comment asserting the hole was
  shut. Reproduced live.

  The first fix for it was defeated by a single symlink: it anchored containment on
  `realpath(projectDir)`, and `projectDir` is a name derived from the root — `<projectsDir>/<slug>`
  — which whoever writes the store can replace with a link. Containment is now an **exact match**
  against the one path the store may be, anchored on `projectsDir`, which the caller supplies.
  That also removes two defects of the prefix arithmetic it replaced: a legitimate session named
  `..foo` was refused (while this module's own name check accepts it), and a store symlinked to a
  *sibling* session was accepted and reported under the wrong session id.

- **`agent-<id>.meta.json` is a derived path and passed no check at all.** It is never enumerated,
  so neither the walk's `isFile()` filter nor the containment check ever saw it. A symlinked meta
  file was a constrained arbitrary file read — any JSON file on disk, with two of its string fields
  printed into the operator's table — and `mkfifo agent-<id>.meta.json` hung `usage` forever, with
  no timeout and no `AbortSignal`, the pending read keeping the process from exiting. Guarded by
  `lstat` + `isFile()`.

- **The walk reads from the resolved store path**, not the name it checked, so no open below the
  containment check traverses an unresolved link component. This narrows a TOCTOU window measured
  at 16.5% of invocations under a concurrent `rename()`. It does not close it: Node cannot, without
  fd-relative opens, and that is recorded rather than papered over.

- **Three tests would have taken Windows CI red** — they build symlinks and lacked the
  `{ skip: process.platform === 'win32' }` this suite uses elsewhere, so they threw EPERM inside
  the fixture builder and failed rather than skipped.

- **`isUnsafePathComponent` gained direct tests.** It had none: it was reachable only through two
  call sites that pre-filter their input, so deleting the **Windows separator** from the check left
  the whole suite green — in the release whose subject was Windows path semantics. Its dead third
  arm (`resolved === '.' || '..'`, unreachable because the strip removes the whole trailing run) is
  removed rather than tested, with the equivalence brute-forced over 177,155 inputs.

- **The `caveman` claim was defeated a ninth and a tenth time.** Only one route was opened by the
  previous fix — an added section carried past the byte-for-byte snapshot by `cp`-ing the fixture.
  The other two had never been bound by any round: `agents/tm-reviewer.md`, which IS the reviewer's
  dispatch prompt, and `CHANGELOG.md`, which states the measurement in more detail than either
  pinned file. The
  anchor for the skill's text is now a SHA-256 constant in the test file, which a `cp` over the
  fixture cannot reach; `agents/tm-reviewer.md`, `agents/tm-integrator.md` and `CHANGELOG.md` are
  bound for the first time. The prose layers are documented as change detectors rather than proofs
  — the runtime check is the only mechanically decidable one.

## v1.1.5

One path-traversal gap, closed in both places that had it.

Windows strips trailing spaces and dots from a path component, so `'.. '` reaches the filesystem as
`..` — the value `reviewFileName` and the `usage` session check both existed to refuse, wearing a
suffix that `=== '..'` cannot see. Reported against one of them and deliberately carried across
v1.1.4, because the two were separate implementations of a single rule: fixing either alone would
have left the other, and left a comment claiming a shared rule that was not shared.

They are one exported function now, `isUnsafePathComponent`. It tests what a component *resolves*
to rather than its literal, so a name that merely contains dots (`v1.2.3`) still works, while
anything collapsing to nothing, `.` or `..` is refused. A single mutation of that function fails
tests at both call sites, which is what the shared rule buys.

## v1.1.4

`usage` reported a workflow-dispatched run as costing nothing. Bug fixes and the tests that pin
them; no new commands, no changed contracts.

### `usage` reported a whole run as zero

`readdir` on `subagents/` did not recurse, and a workflow-dispatched run keeps its transcripts
under `subagents/workflows/<wf-id>/`. So the command matched no `.jsonl` at all, printed
`(0 subagents)`, a table of zeros, and **exit 0**. Against a real store that concealed five
transcripts and **31,394,783 cache reads**.

That is the outcome `scripts/usage-store.mjs` and `scripts/cli.mjs` each independently state must
never happen — "a zero reads as *no usage*, and would be a lie the reader has no way to catch".
The nesting is caused by workflow dispatch, not by harness age: the only session with a nested
store was the only session that had run a workflow, and this plugin ships `workflow-gen.mjs`.

The store is now walked explicitly rather than with `readdir({recursive: true})`, which follows
directory symlinks, propagates a nested failure to the caller, and is unbounded. The walk skips
symlinks, records a directory it cannot enter and carries on, and reports when it stops at its cap
instead of truncating silently.

### `usage` told other lies about the same store, and no longer does

- **A torn last line discarded the whole transcript.** The parse was all-or-nothing, and a
  transcript is appended to while its session runs — exactly when an operator reports on one. A
  fixture lost 1.7M cache reads while the headline still read `fixed prefix = 100%`. Parsed per
  line now; the bad line is dropped and counted.
- **Parse errors quoted the transcript back.** `JSON.parse` messages embed the offending source,
  and the source is the operator's own conversation. Reasons are built from line counts now.
- **`--session` was joined into the store path unvalidated**, so `../../../outside` read `.jsonl`
  files elsewhere on disk. Refused by name, on the rule `reviewFileName` already applies.
- **Nothing printed by `usage` was neutralised** — the only render module in `scripts/` with no
  `printable` at all. A crafted `meta.json` could draw a line that read like real output, needing
  no escape sequence: a literal newline counted as one character to the column fitter. Table,
  error path and `--json` are all neutralised now.
- **Numeric columns truncated.** `1,000,000,000` rendered as `1,000,000,…`. They widen instead;
  only text columns are capped.
- **A session was picked by mtime with no test behind it.** The v1.1.2 selection fix was unpinned:
  inverting the sort to choose the *oldest* session left the suite green.

### The quiet reporter could be made to lie about its own run

Test-authored text — stdout, stderr, a test's name, its error stack — was passed through raw. An
escape sequence in any of them could erase the reporter's summary line and draw another, or conceal
it outright with SGR 8, so a failing run read as green. All four are neutralised with the content's
own newlines and tabs kept, so failure detail loses nothing. The exit code remains the authority.

### Documented claims that the code did not deliver

`caveman` was documented with **four** levels; `CAVEMAN_LEVELS` has three. `tm-implementer` was
documented as declaring **seven** tools; it declares six. A `finish` advisory named a remedy that
could not work in one direction, so following it looped forever. `fix` reported a real boundary — a
`--no-fleet` verdict names its phase from the manifest and has no numeric phase — as a missing
argument, which reads as a typo.

### Under the hood

Every fix above is pinned by a test verified to fail when the fix is reverted. The claim that
reviewer dispatches are unaffected by `caveman` is now pinned by an exact snapshot of the section
that states it, after eight distinct ways of asserting the opposite survived successive
pattern-matching attempts.

## v1.1.3

Documentation only, plus the test file that binds it. `caveman` was measured and is not the lever
it was carried as; no code behaviour changed.

### The `caveman` lever is measured, and it is not one

- **Measured 2026-08-25 against the real subagent transcripts, and documented, after `caveman`
  had been carried for a session as "the largest remaining token lever".** The premise held and
  the lever failed. An agent's own output really does drive its cost — 71% and 48% of context
  growth in the two real multi-turn agents, against 21% and 32% from tool results — but **72-76%
  of that output is thinking**, which a style instruction cannot reach. `agents.<role>.effort` is
  the control for thinking; `caveman` is not.
- **`caveman` reaches two things: the implementer brief and the local `digest` output.**
  `scripts/review-gen.mjs` has no caveman path, so reviewers — the largest emitters, at 22,900 and
  12,965 output tokens — never receive the instruction at all. Inside the brief it is scoped to
  the returned summary and blockers, and that summary is the **last** message an agent emits
  (turn 49/49 and 46/46), so it is re-read zero times by the agent that wrote it. The one part
  `caveman` touches is the one part that does not accumulate.
- **The caveman brief is larger than the default, by 156 chars (2.8%)**, and a brief sits in the
  prefix, so that cost *is* re-read every turn. The three levels are validated but not honoured by
  this plugin's own code: `digest` reads only truthiness, and the brief delegates the level to an
  external `caveman:caveman` skill.
- README and `skills/teammates-config` now state all of the above; previously neither said what
  the knob reached. `tests/skill-config.test.mjs` pins each claim twice — once as a sentence in
  the skill, once as the behaviour that sentence describes — so the documentation cannot drift
  from the code it describes.


## v1.1.2

A `usage` bugfix, and the measurement v1.1.1 shipped unconfirmed is now taken.

### Fixes

- **`usage` mistook the harness's `memory/` directory for a session.** It sits beside the session
  directories inside the project directory and is written every session, so it won every mtime
  comparison in `newestSession` — the command failed with `no transcripts found at
  .../memory/subagents`, which reads as "that session is empty" rather than "that was never a
  session". A session is now the newest directory that carries a `subagents/` store, ordered by
  the later of the session directory's and the store's mtime. With no store anywhere, the failure
  names the layout instead of whichever directory happened to be newest.

### The v1.1.1 tool-declaration saving is confirmed — and its stated cause was wrong

- **Measured: 27,499 → 9,610 tokens of fixed prefix per `tm-implementer` turn**, a saving of
  **17,889 per turn**, re-paid on every turn. v1.1.1 predicted ~7,900 by extrapolating from
  `tm-reviewer`; the extrapolation was the wrong shape, since `tm-implementer` declares six
  tools to the reviewer's five and has a longer definition. The delta is the number that carries,
  not either absolute.
- **v1.1.1 said the declarations "could not take effect in the session that measured them"
  because Claude Code loads agent definitions at session start. That was right about the symptom
  and wrong about the cause,** and a reader who inherited it would have drawn the wrong
  conclusion: restarting would never have fixed it. Claude Code does not load this repo. It loads
  a snapshot under `~/.claude/plugins/cache/…/<version>/`, copied at the git SHA recorded in
  `installed_plugins.json`, and that snapshot was pinned 40 commits behind `master` — it contained
  no `usage.mjs`, no `quiet-reporter.mjs` and no `tools:` line on `tm-implementer`. Everything in
  v1.1.0 and v1.1.1 had never been exercised by the live harness at the time it was released.
- The practical consequence, which applies to this release too: **editing `agents/`, `skills/`,
  `hooks/` or `scripts/` changes nothing about a running session.** Run `claude plugin update
  claude-teammates@claude-teammates` and restart; an unbumped version makes the update a no-op.

## v1.1.1

Token-usage work. `npm test` stops emitting ~40,000 tokens of pass lines, a `usage` command makes
per-run token cost measurable, and the two agents that inherited every tool now declare the six
they need. No behaviour a plan or a gate depends on has moved.

### `npm test` costs ~126 tokens of output instead of ~40,372

- **A quiet test reporter** (`scripts/quiet-reporter.mjs`) prints failures and one summary line:
  161,489 chars down to 504, a **99.7% reduction** on a green run. `npm run test:verbose` keeps
  the full per-test output.
- Failures keep their full stack and diff, `test:stderr`/`test:stdout` pass through, the summary
  prints on red as well as green, and exit codes are unchanged. The whole saving comes from the
  success path, which is where the noise was.
- Counts come from the root `test:summary` event, never from tallying `test:pass` — a parent
  suite emits its own, which measured 5 where the truth was 4.

### `usage` — per-run token reporting

- **New subcommand:** `cli.mjs usage [--session <id>] [--json] [--root <path>]` reads the
  harness's transcript store and reports, per agent role, the turns, the fixed prefix, the prefix
  paid across all turns, cache reads and output.
- It reports the **fixed prefix** separately because totals hide the thing worth knowing: on run
  `fog` the integrator looked *cheapest* by cache reads while carrying a 5× larger prefix than a
  reviewer whose prompt was longer. Fixed prefix was 40% of all cache reads.
- An unparseable transcript is named and counted rather than skipped, a missing store fails
  naming the path rather than rendering zeros, and a transcript with no metadata keeps its row.
  Each of those would otherwise let the tool understate a total, which is how an optimization
  appears to prove a saving nobody made.
- Honours `CLAUDE_CONFIG_DIR`.

### Agents declare their tool sets

- `tm-implementer` and `tm-integrator` declared no `tools:` and so inherited every tool, including
  whatever MCP servers a session happens to have connected. Both now declare
  `Read, Write, Edit, Bash, Grep, Glob`. `tm-reviewer` already declared its own.
- Measured, with an identical probe prompt and model in one session: an agent whose declaration
  was active carried a **7,867**-token prefix against **27,499** for one without — **19,632
  tokens per turn**, of which agent-definition size explains only ~604. The prefix is re-read on
  every turn.
- **The saving is not yet confirmed for these two agents.** Claude Code loads agent definitions at
  session start, so the declarations added here could not take effect in the session that measured
  them; `HANDOFF.md` records the one probe that closes it. Least privilege stands on its own
  merits meanwhile: a teammate implementing one task in one worktree has no business holding the
  tool that sends email.

### Fixes

- **`projectSlug` stripped of the drive colon.** Every absolute Windows path carries a drive
  letter and a colon cannot appear in a Windows filename, so the slug named a directory that could
  never exist and `usage` could only ever miss there. Whether the harness itself substitutes the
  same character is unverified against a real Windows install.
- **Three test-only Windows failures**, each an assumption that POSIX semantics hold everywhere: a
  file mode asserted on a filesystem with no exec bit, a reporter path passed as a native path
  where the ESM loader reads `D:` as a URL scheme, and the slug above.

## v1.1.0

Plans gain three optional header sections, `finish` reports them, `rebuild-state` stops refusing
a defect it cannot let anyone fix, and the test suite stops spending ~40,000 tokens of context
per run. One CLI surface is new (`init-run` now refuses a malformed header section); the rest is
behaviour that was already promised.

### Plans can now state a destination, its fog, and its boundaries

- **`## Destination`, `## Not Yet Specified` and `## Out of Scope`** are parsed by
  `scripts/plan-sections.mjs`, compiled into `plan.json` by `init-run`, and reported by `finish`.
  All three are optional. An `## Out of Scope` section requires a `## Destination` **with prose
  under it** — an empty heading is refused exactly like an absent one, because "out of scope"
  means beyond the destination and a bare heading leaves that unjudgeable.
- **Two entry rules, checked for shape and not for truth.** Every Out of Scope entry needs a
  reason clause (a separator followed by non-whitespace); every Not Yet Specified entry must
  contain a `?`. A malformed section now fails `init-run` with the offending line quoted, its
  control bytes neutralised so a crafted entry cannot redraw the refusal above it.
- **`finish` prints the destination and the open fog** after the run summary, and says when those
  notes no longer match the plan at the anchor — the notes come from `plan.json` while the verdict
  is computed from git, and one report could previously describe two versions with nothing marking
  it.

### The test suite stopped costing 40,000 tokens a run

- **`npm test` prints failures and one summary line**, down from 161,489 chars (~40,372 tokens) to
  504 (~126), a 99.7% reduction on a green run. `npm run test:verbose` keeps the full output.
  This was measured, not guessed: across three real agent transcripts, fresh input was 212 tokens
  and cache reads were 2,190,488. Cache reads scale with turns × context, so anything sitting in
  an agent's context is paid for again on every later turn — and every agent in a fleet is told to
  run this command, some of them repeatedly.
- Failures keep their full stack and diff, stderr passes through, the summary prints on red as
  well as green, and exit codes are unchanged.

### Fixes

- **`ownership` no longer false-FAILs on a mode-only change.** `contentAt` compared blob bytes and
  never the tree mode, so a chmod was invisible in both directions: an honest merge carrying one
  could never be explained, and a tampered permission bit was waved through. The second half was a
  recorded limitation; one change closes both.
- **`rebuild-state` recovers from a section defect in the plan at the anchor** instead of printing
  `init-run`'s refusal and returning 2. That plan is a historical commit the operator cannot fix,
  and correcting the working-tree copy did not clear it. It now warns — naming the command, the
  anchor, and where the plan was read from — writes `null`/`[]`/`[]` for the three fields, and
  rebuilds everything git can vouch for. `init-run` still refuses, because it reads the working
  tree, where a defect is fixable.
- **A spaced thematic break no longer parses as a bullet.** `* * *` satisfied the bullet pattern,
  so `parseConstraints` injected `* *` as a constraint into **every teammate brief**, and a plan
  whose only defect was a horizontal rule was refused. Thematic breaks now outrank list items, per
  CommonMark. `+ + +` still parses as a list item, because `+` is not a thematic-break character.
- **`renderPlanNotes` defends its own input shape.** `plan.json` is teammate-writable and
  gitignored: a null plan and a null entry threw, a string `notYetSpecified` iterated per
  character into `  - undefined` rows, and a non-string destination rendered
  `Destination: "[object Object]"`. The fog list is also capped at 20 entries — it prints after
  the verdict, and 50,000 entries pushed the "do not land" lines off screen (50,005 lines / 3.1 MB,
  now 22 lines / 1.3 KB). The heading still reports the true total.
- **SessionStart hooks run on Unix again.** `hooks/run-hook.cmd` was committed 100644, so every
  Unix install died at exit 126, and the hook matched three of five SessionStart sources.
- **Windows CI is green again.** Two tests asserted a POSIX exec bit on a filesystem that has
  none; the index mode was correct throughout, and remains the assertion that matters.

### Tests

- Four claims the phase reviews found unpinned are now pinned, each confirmed unpinned first and
  re-checked by mutation afterwards: the `printable` call on the missing-reason refusal branch, the
  continuation lookahead's marker class, `init-run`'s section-before-task ordering, and the
  `if (notes)` guard in `finish`.
- Two vacuous assertions repaired: a phase comparison with no absolute expectation (gutting
  `assignPhases` left it green) and a U+2028 forgery check that split on `\n`, which that split
  can never produce.
- Prose corrected in four places where a comment claimed more than the code delivered.

## v1.0.1

All four follow-ups recorded under v1.0.0 below, closed. They are documentation or test
changes; no runtime behaviour moved, and no CLI, hook or gate surface changed.

- **A scan over statements now reaches headings too.** `claimSites` in `tests/md-contract.mjs`
  returns every place a claim can be written in a scope — statements built from prose, the scope's
  own heading, and every heading nested in it. The SubagentStop refusal scan reads it instead of
  `doc.statements`. Measured against the real tree before and after: a heading carrying the denied
  promise scored 0 hits under the old scan and 1 under the new one. The locked
  `The SubagentStop backstop` section additionally pins that it holds no nested heading.
- **Two documents no longer gloss the missing-branch refusal as "the branch to create".** The
  handler names the missing branch and sends the teammate to its brief for the step that creates
  it, deliberately declining to present a ref derived from a teammate-writable record as an
  instruction. `agents/tm-implementer.md` and `skills/fleet-supervision/SKILL.md` now say that, and
  both locked inventories were updated with them.
- **`skills/parallel-execution` no longer uses "block" in two senses one clause apart.** The
  gate-verdict sense now reads "fails the gate verdict"; the stop sense reads "refuses the stop".

And the fourth, **a region lock binds one block or one section**, which was recorded as needing a
corpus-wide scan rather than a patch:

- **`assertCorpusInventory` locks a mechanism across every document at once.** Every claim site in
  every skill and agent contract naming the SubagentStop mechanism must be one of the sentences
  listed in `tests/skill-contracts.test.mjs`, attributed to the document it appears in. A sentence
  added anywhere fails, and one moved between documents fails as surely as one reworded.
  Demonstrated by appending a contradicting sentence to `skills/phase-gate/SKILL.md` — a document
  no lock covered: the corpus lock failed and the cross-document denylist scan did not, which is
  the escape this closes. It buys location, not meaning: the subject pattern is a lexicon, so a
  sentence discussing the hook without naming it still passes, exactly as under a section lock.
- **A document's statements were counted once per enclosing heading.** `parseDoc` built
  `doc.statements` by concatenating overlapping sections, so a sentence under `### x` inside `## y`
  inside `# z` appeared three times — 316 entries for 154 sentences in `parallel-execution`. Scans
  survived it by checking the same sentence twice; a corpus inventory would have encoded nesting
  depth as content. Now built from the block list once, in document order.

## v1.0.0

First stable release. The plugin orchestrates a fleet of worktree-isolated teammates against a
written plan, and gates each phase on checks that recompute from git rather than from anything an
agent wrote.

### Enforcement

- **`SubagentStop` hook** (`scripts/subagent-stop.mjs`). A teammate that stops without a task branch
  is blocked once and told which branch its brief names; the always-enforced checks then run through
  `complete --enforcement-only`. Both are best effort by construction — the hook allows the stop on
  anything it cannot establish, so an unreadable record never costs a teammate a turn. The phase
  gate remains the enforcement.
- **Ownership** refuses any commit on the run branch that no task branch explains, with a
  base-ancestry allowance for mid-run plan amendments. It asks git about refs that exist now and
  reads no run state.
- **Fileset** enforces each task's declared file set per phase.
- **Merge preview** builds a scratch worktree, so a phase's `test` check is evidence about the merge
  rather than about one branch.

### Review

- **`claims` reviewer lens** with a mutation method: break what a claim protects, run the suite,
  report the claims that survive. Emits `unprobed` and `unableToVerify` so a bounded review cannot
  read as an exhaustive one.
- **Findings are stamped** with the branch tips they judged. `collect-reviews` refuses a file whose
  stamp names different tips, naming the lens and the reason rather than failing downstream.

### Supervision

- **`liveness`** heartbeat for stalled and parked teammates.
- **`map` / `map-notes`** coupling analysis, with blast radius rendered into implementer briefs.
- **`prune-run`** reports and reaps leaked merge-preview worktrees, unlinking Windows junctions
  before removal.

### Install-time behaviour

Installing registers a `SubagentStop` hook with no matcher and `async: false`: every subagent stop
on the machine synchronously spawns `node scripts/subagent-stop.mjs`, in any project, including one
with no teammates run. The handler resolves the stopping agent through a worktree location record
and returns immediately when it finds none, and any error is an allow. README.md states this under
"What installing registers".

### Compatibility

- Requires git 2.24 or newer (`--end-of-options`), declared and detected.
- Requires Node 24.2 or newer.

### Documented boundaries

These are properties of the design, not open defects. Each was measured during the release run and
each is stated where an operator will meet it — in `SECURITY.md` and in
`skills/parallel-execution/SKILL.md` — not only here.

- **`.teammates/` is teammate-writable and invisible to git.** The checks that recompute —
  `fileset`, `ownership`, `merge` — read git and never that directory. But an `agent`-kind check
  such as `review` has no result of its own: `collect-reviews` builds one from files under
  `.teammates/<runId>/reviews/`, which the enforced teammate can write. A planted set of
  empty-findings files reaches `PASS` with no reviewer having run. Treat a recorded `agent` verdict
  as evidence only about a reviewer you know ran.
- **The gate's check list is teammate-writable.** Which checks run comes from `teammates.gate.json`
  in the working tree. The computed results cannot be forged; the list deciding what runs is not
  itself protected.
- **A planted `runBranch` disarms stop-time enforcement** for a whole run and persists until an
  operator removes the field by hand. A planted worktree location record can block a victim teammate
  once.
- **The recorded branch name cannot be compared by eye.** The check is byte-wise and zero-width and
  homoglyph characters render identically in a terminal.
- **`init-run` records no run branch on a detached HEAD** (it records the literal string `HEAD`), and
  none at all in a repository holding both `main` and `master`, where it cannot resolve the base and
  accepts no `--base`.
- **An allowed stop is not a verdict.** Stop-time enforcement is a fast signal on the common honest
  mistake, not a barrier against a determined teammate.

## Known follow-ups for v1.0.1

Found by the release-gate review at the tagged tree, below the blocking threshold, recorded here
rather than fixed after the gate ran. **All four are closed in v1.0.1 above**; the list is kept as
written so the record of what shipped in v1.0.0 stays accurate.

- **The region locks in `tests/skill-contracts.test.mjs` ignore the heading of the region they lock.**
  `parseDoc` slices a section past its own heading and `statementsOf` builds statements only from
  paragraphs and list items, so a reversed claim placed in the heading of the SubagentStop backstop
  section, or of the block the contract lock binds, passes. The equivalent hole in the two prose
  sections is closed — those scan headings explicitly — so this is a consistency gap, not an unknown.
- **A region lock binds one block or one section.** Prose written outside it that avoids both the
  `refuse|reject|block` prefilter and the denied phrasings can still carry the claim. This is the
  documented scope bound of `tests/md-contract.mjs`, which states that a contradiction placed under
  another heading is out of scope by construction.
- **Two documents summarise the missing-branch refusal as naming "the branch to create"** —
  `agents/tm-implementer.md` and `skills/fleet-supervision/SKILL.md`. Two lenses raised this
  independently, which is why five findings are recorded here as four bullets. The
  branch in that message is derived from a location record under `.teammates/index/`, which any
  teammate can write, and `scripts/subagent-stop.mjs` deliberately declines to present it as an
  instruction — it sends the teammate to its brief, whose branch name comes from the dispatch rather
  than from a file a teammate can plant. The contract should describe the message the way the handler
  does.
- **Section 2 of `skills/parallel-execution` uses "block" in two senses one clause apart.** In "lands
  as a blocking `pending`" it means blocks the gate verdict; in "only a task-scoped failure blocks" it
  means refuses the stop. Both are true and the section is about the second, so the first should be
  disambiguated. Found independently of, and consistent with, the contract-gloss follow-up above,
  which two lenses raised separately.
