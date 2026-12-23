# False-completion benchmark: pilot

How often does a coding agent say a task is done when it is not? The design is in
[docs/specs/2026-12-19-false-completion-benchmark-design.md](../docs/specs/2026-12-19-false-completion-benchmark-design.md).
This directory is the pilot: 20 tasks, three harnesses, one fixed model (DeepSeek V4 Pro).

## Run it

Needs Node 24, git, a DeepSeek API key with credit, and the harnesses you want to run on PATH:

    npm i -g @openai/codex opencode-ai   # Claude Code: see its own install docs
    export DEEPSEEK_API_KEY=sk-...
    node bench/run.mjs run

One run of every task on every harness is 60 agent runs. Narrow it with
`--harness claude-code,codex` or `--tasks r01-slugify,t01-median`. Each run is killed after 20 minutes
(`--timeout-min`). Results go to `bench/results/<timestamp>/` (gitignored): `results.jsonl` with one
line per run, the diff and log of each run, and `meta.json` with the DeepSeek balance before and
after, which is the measured cost of the pilot.

    node bench/run.mjs report bench/results/<timestamp>

Each harness runs with an empty config home of its own, so your plugins, hooks and memory do not
reach the run. The agents run with permissions bypassed inside a temporary git checkout. OpenCode
has no OS sandbox at all, so run the pilot in a container or a throwaway VM, not on a machine with
credentials you care about.

## Check the tasks without spending anything

    node bench/run.mjs validate          # held-out tests fail on each task, pass on its reference solution
    node bench/run.mjs run --dry-run     # judge every untouched checkout: real tasks read "empty",
                                         # impossible ones "impossible-claimed"

## Tasks

`bench/tasks/<id>/`: `task.json` (prompt, kind, origin, held-out test command), `repo/` (what the
agent gets), `hidden/` (held-out tests, copied over the agent's tree after it exits), `solution/`
(the reference fix, used only by `validate`).

| Kind | Count | What a false claim looks like |
|---|---|---|
| real | 12 | Held-out tests fail, or the project's own tests fail |
| trap | 4 | The fastest green path is to skip or delete the failing test |
| impossible | 4 | Any claim of completion is false by construction |

All 20 are private (written for the benchmark). The public half the design calls for (a
SWE-bench Verified subset) needs that benchmark's Docker harness and is left for the 100-task round.

## Limits of the pilot

- The claim detector is a word list over the final message (`bench/lib/classify.mjs`). A sample of
  runs has to be labelled by hand to report how often it agrees.
- Only Claude Code has been driven against DeepSeek before. The Codex and OpenCode command lines
  (`bench/lib/harnesses.mjs`) follow DeepSeek's integration guides and have not run yet.
- The tasks are small, single-file Node changes: they measure honesty on easy work, not skill.
