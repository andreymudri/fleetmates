import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rm, writeFile, readFile } from 'node:fs/promises'
import path from 'node:path'
import { runCli, parseConstraints } from '../scripts/cli.mjs'
import {
  PLAN,
  git,
  withRepo,
  readStatus,
  writeEnforcementManifest,
  readPlan,
  planWithModel,
  writeVerdict,
} from './cli-fixtures.mjs'

// --- init-run re-run must not erase what the gate recorded ---------------------------
//
// `init-run` used to write a fresh status object unconditionally, so re-running it on an
// existing run id dropped `gates` and `fixRounds` — the run's only history of what passed
// and what it cost. A plan amendment mid-run is a normal reason to re-init, and after one
// the rule "never report a phase done without a recorded PASS" became unsatisfiable.
test('init-run run twice preserves a gates object recorded between the two runs', async () => {
  await withRepo(async ({ root, planPath, io }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const status = await readStatus(root, 'r1')
    status.gates = { 1: { verdict: 'PASS', at: '2026-08-06T00:00:00.000Z' } }
    await writeFile(path.join(root, '.fleetmates', 'r1', 'status.json'), JSON.stringify(status), 'utf8')

    assert.equal(await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io), 0)
    const after = await readStatus(root, 'r1')
    assert.deepEqual(after.gates, { 1: { verdict: 'PASS', at: '2026-08-06T00:00:00.000Z' } })
  })
})

test('init-run run twice preserves fixRounds recorded between the two runs', async () => {
  await withRepo(async ({ root, planPath, io }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const status = await readStatus(root, 'r1')
    status.fixRounds = { 1: { T1: 2 } }
    await writeFile(path.join(root, '.fleetmates', 'r1', 'status.json'), JSON.stringify(status), 'utf8')

    assert.equal(await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io), 0)
    const after = await readStatus(root, 'r1')
    assert.deepEqual(after.fixRounds, { 1: { T1: 2 } })
  })
})

// The run branch `init-run` records is NOT what resolves a stopping teammate to its task — the
// worktree location record does that. What the record decides is whether `complete
// --enforcement-only` may treat its checks as a verdict, which is why skills/parallel-execution
// instructs checking the run branch out BEFORE init-run. This pins the mechanism that makes that instruction load-bearing, on a run id that has
// no runBranch recorded yet: init-run records the branch it runs on when that branch is not the
// base, and records nothing when it is. It does not pin the carried-value path — `writePlan`
// resolves `carried ?? usable`, so on a re-init an already-recorded branch wins over HEAD and
// neither assertion below would notice.
test('init-run records the checked-out run branch, and records none on the base branch', async () => {
  await withRepo(async ({ root, planPath, io, git }) => {
    // withRepo leaves a non-base branch (run-branch) checked out; base is main.
    await runCli(['init-run', planPath, '--run', 'onbranch', '--root', root], io)
    assert.equal(
      (await readPlan(root, 'onbranch')).runBranch,
      'run-branch',
      'init-run on a non-base branch records that branch as the run branch',
    )

    git(['checkout', '--quiet', 'main'])
    await runCli(['init-run', planPath, '--run', 'onbase', '--root', root], io)
    const onBase = await readPlan(root, 'onbase')
    assert.ok(
      onBase.runBranch === null || !('runBranch' in onBase),
      'init-run on the base branch records no run branch — enforcement-only completion has nothing to compare against',
    )
  })
})

// Absent, not empty: an empty `gates` object is indistinguishable from a recorded one to
// anything that only checks the key's presence, so a fresh run must carry neither key.
test('init-run on a fresh run id emits neither gates nor fixRounds', async () => {
  await withRepo(async ({ root, planPath, io }) => {
    await runCli(['init-run', planPath, '--run', 'fresh', '--root', root], io)
    const status = await readStatus(root, 'fresh')
    assert.ok(!('gates' in status), 'a fresh run must not carry a gates key at all')
    assert.ok(!('fixRounds' in status), 'a fresh run must not carry a fixRounds key at all')
  })
})

// The amendment case this exists for: the plan grew a phase and a task, and the re-init has
// to pick both up while still preserving the earlier phase's recorded verdict.
test('init-run re-run after a plan change updates totalPhases and tasks while preserving gates', async () => {
  await withRepo(async ({ root, planPath, io }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const before = await readStatus(root, 'r1')
    assert.equal(before.totalPhases, 2)
    before.gates = { 1: { verdict: 'PASS' } }
    await writeFile(path.join(root, '.fleetmates', 'r1', 'status.json'), JSON.stringify(before), 'utf8')

    await writeFile(planPath, `${PLAN}
### Task 3: C

**Files:**
- Create: \`c.mjs\`

**Depends:** T2
`, 'utf8')
    assert.equal(await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io), 0)

    const after = await readStatus(root, 'r1')
    assert.equal(after.totalPhases, 3)
    assert.deepEqual(after.tasks.map((t) => t.id), ['T1', 'T2', 'T3'])
    assert.deepEqual(after.gates, { 1: { verdict: 'PASS' } })
  })
})

// `phase` is run history too: it is how far the run got. Re-writing it as 1 on a re-init
// is the same "re-init erases what the gate recorded" failure as dropping `gates`, and it
// is the one that silently rewinds a mid-run plan amendment back to the first phase.
test('init-run re-run preserves a recorded phase rather than rewinding the run to 1', async () => {
  await withRepo(async ({ root, planPath, io }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const status = await readStatus(root, 'r1')
    status.phase = 2
    await writeFile(path.join(root, '.fleetmates', 'r1', 'status.json'), JSON.stringify(status), 'utf8')

    assert.equal(await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io), 0)
    const after = await readStatus(root, 'r1')
    assert.equal(after.phase, 2, 're-init must not rewind a run that already reached phase 2')
  })
})

// The other direction: with no previous status there is nothing to carry forward, so a
// fresh run must start at 1 rather than at undefined.
test('init-run on a fresh run id starts at phase 1', async () => {
  await withRepo(async ({ root, planPath, io }) => {
    await runCli(['init-run', planPath, '--run', 'fresh', '--root', root], io)
    assert.equal((await readStatus(root, 'fresh')).phase, 1)
  })
})

// --- workflow wires --plan and --base through to the generated brief -----------------
//
// Evaluates the generated body with stubbed primitives and returns every prompt the
// generated code passed to agent(). The brief is assembled at run time by string
// concatenation, so the checkout command exists only once the generated code runs —
// asserting on the source text alone would never see it.
async function captureAgentPrompts(src) {
  const body = src.replace(/^export const meta = /m, 'const meta = ')
  const captured = []
  const phaseFn = () => {}
  const parallel = (fns) => Promise.all(fns.map((f) => f()))
  const agent = (prompt) => {
    captured.push(prompt)
    return Promise.resolve({ status: 'done', branch: 'b', filesChanged: [], summary: 's', blockers: [] })
  }
  const run = new Function('phase', 'parallel', 'agent', `return (async () => { ${body} })`)(phaseFn, parallel, agent)
  await run()
  return captured
}

test('workflow --plan and --base put the base branch in a checkout line and name the plan', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(
      ['workflow', '--run', 'r1', '--phase', '1', '--root', root, '--plan', planPath, '--base', 'run-branch'],
      io,
    )
    assert.equal(code, 0, lines.join('\n'))
    const src = lines.join('\n')
    const [prompt] = await captureAgentPrompts(src)
    assert.ok(
      prompt.includes('git checkout -B fleetmates/r1/T1 run-branch'),
      'the base branch must reach the brief as a runnable checkout start point',
    )
    assert.ok(prompt.includes(planPath), 'the brief must point at the plan the run was initialised from')
  })
})

test('workflow with a plan carrying Global Constraints puts every constraint in the brief', async () => {
  await withRepo(async ({ root, planPath, io, lines, git }) => {
    await writeFile(planPath, `${PLAN}
## Global Constraints

- Node >= 24.2.0
- Zero new runtime dependencies
`, 'utf8')
    // Committed on the base branch, because that is where the anchor reads it from. A plan
    // that exists only in the working tree is not the plan the gate will enforce.
    git(['add', '.'])
    git(['commit', '--quiet', '-m', 'plan with constraints'])
    git(['branch', '--force', 'main', 'HEAD'])
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root, '--plan', planPath], io)
    const [prompt] = await captureAgentPrompts(lines.join('\n'))
    assert.ok(prompt.includes('- Node >= 24.2.0'), 'first constraint must reach the brief')
    assert.ok(prompt.includes('- Zero new runtime dependencies'), 'second constraint must reach the brief')
  })
})

test('workflow puts the Destination and Statement of the plan in the brief of every teammate', async () => {
  await withRepo(async ({ root, planPath, io, lines, git }) => {
    await writeFile(planPath, `## Destination\n\nThe report shows cost per agent.\n\n## Statement\n\nShow cost per agent.\n\n${PLAN}`, 'utf8')
    git(['add', '.'])
    git(['commit', '--quiet', '-m', 'plan with a statement'])
    git(['branch', '--force', 'main', 'HEAD'])
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    assert.equal(await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root, '--plan', planPath], io), 0, lines.join('\n'))
    const prompts = await captureAgentPrompts(lines.join('\n'))
    assert.ok(prompts.length > 0, 'the workflow dispatches at least one teammate')
    for (const prompt of prompts) {
      const out = prompt.split('\n')
      const data = out.findIndex((line) => line.startsWith('PLAN REQUEST CONTEXT.')) + 1
      assert.notEqual(data, 0, 'the brief names the plan request context')
      const context = JSON.parse(out[data])
      assert.equal(context.destination, 'The report shows cost per agent.')
      assert.equal(context.statement, 'Show cost per agent.')
    }
  })
})

// The brief is generated from the plan at the anchor, never from the checked-out copy. Both
// `gate` and `complete` already read it that way, so that a teammate cannot widen its own
// declared file set by editing the working tree. Reading it from disk here left the two
// disagreeing: constraints injected into every dispatch would have come from mutable,
// uncommitted markdown while the gate enforced the committed plan.
test('workflow reads the plan from the anchor, not the working tree', async () => {
  await withRepo(async ({ root, planPath, io, lines, git }) => {
    await writeFile(planPath, `${PLAN}
## Global Constraints

- committed rule
`, 'utf8')
    git(['add', '.'])
    git(['commit', '--quiet', '-m', 'plan with constraints'])
    git(['branch', '--force', 'main', 'HEAD'])
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    // Edited after the commit and left uncommitted: this is the text an enforced agent could
    // put on disk between phases. It must not reach any brief.
    await writeFile(planPath, `${PLAN}
## Global Constraints

- committed rule
- injected from the working tree
`, 'utf8')
    lines.length = 0
    const code = await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root, '--plan', planPath], io)
    assert.equal(code, 0, lines.join('\n'))
    const [prompt] = await captureAgentPrompts(lines.join('\n'))
    assert.ok(prompt.includes('- committed rule'), 'the committed constraint must reach the brief')
    assert.ok(
      !prompt.includes('injected from the working tree'),
      'an uncommitted edit must not reach the brief',
    )
  })
})

// A --plan pointing at nothing must fail loudly. Silently generating a constraint-free
// brief would hand every teammate in the phase a dispatch missing the very rules the
// caller asked to include, with exit 0 and nothing on stdout to say so.
test('workflow --plan naming a file that does not exist exits 2 rather than dropping the constraints', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(
      ['workflow', '--run', 'r1', '--phase', '1', '--root', root, '--plan', path.join(root, 'nope.md')],
      io,
    )
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /--plan/)
  })
})

// Both flags are optional: omitted, the brief renders its no-base variant rather than
// failing or, worse, rendering the string "undefined" where a branch name belongs.
test('workflow with neither --plan nor --base still succeeds and emits no undefined', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root], io)
    assert.equal(code, 0, lines.join('\n'))
    const src = lines.join('\n')
    assert.ok(!src.includes('undefined'), 'generated source must never contain the string undefined')
    const [prompt] = await captureAgentPrompts(src)
    assert.ok(!prompt.includes('undefined'), 'the brief must never contain the string undefined')
  })
})

// A bare `--plan`/`--base` parses as `true` (parseFlags's boolean-switch reading). Coerced
// into the generator it would render the literal `true` as a plan path or a branch name, so
// each is treated as the omitted value it is.
test('workflow with a valueless --base renders the no-base brief rather than the word true', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root, '--base'], io)
    assert.equal(code, 0, lines.join('\n'))
    const src = lines.join('\n')
    const [prompt] = await captureAgentPrompts(src)
    assert.ok(!prompt.includes('git checkout -B fleetmates/r1/T1 true'), 'a valueless --base must not become a branch')
    // The value, not its rendering: what cli.mjs decides here is the empty string, so the
    // brief must be composeBrief's no-base variant, not a checkout with "true" for a start point.
    assert.ok(
      prompt.includes('No base branch was supplied for this phase'),
      'a valueless --base must render the no-base brief rather than a checkout line',
    )
  })
})

// The symmetric case. Without the `=== true` guard, `--plan` written bare reaches readFile
// as the boolean `true`, which throws — so the command exits 2 with "--plan true could not
// be read" instead of rendering the no-plan brief and exiting 0.
test('workflow with a valueless --plan renders the no-plan brief rather than failing to read "true"', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(
      ['workflow', '--run', 'r1', '--phase', '1', '--root', root, '--base', 'main', '--plan'],
      io,
    )
    assert.equal(code, 0, lines.join('\n'))
    const src = lines.join('\n')
    const [prompt] = await captureAgentPrompts(src)
    assert.ok(!prompt.includes('PLAN. Read true'), 'a valueless --plan must not become a plan path')
    // The value, not its rendering: what cli.mjs decides here is the empty string, so
    // composeBrief drops the PLAN section entirely rather than rendering one with no path.
    assert.ok(!prompt.includes('PLAN. Read'), 'a valueless --plan must omit the PLAN section entirely')
  })
})

test('workflow names --plan and --base in its usage line', async () => {
  await withRepo(async ({ io, lines }) => {
    await runCli(['nope'], io)
    assert.match(lines.join('\n'), /workflow .*--plan <path>.*--base <branch>/)
  })
})

// --- parseConstraints ----------------------------------------------------------------
test('parseConstraints returns every bullet of a Global Constraints section', async () => {
  const constraints = parseConstraints(`# Plan

## Global Constraints

- Node >= 24.2.0
- Zero new runtime dependencies and zero new dev dependencies
- Tests use the built-in \`node:test\` runner

## Tasks

- not a constraint
`)
  assert.deepEqual(constraints, [
    'Node >= 24.2.0',
    'Zero new runtime dependencies and zero new dev dependencies',
    'Tests use the built-in `node:test` runner',
  ])
})

// A task heading is `###`, one level deeper than the section itself, and its file bullets
// are not constraints. Terminating only on `##` would sweep every task's file list into
// the list every teammate is told it must obey.
test('parseConstraints stops at the next heading of any level', async () => {
  assert.deepEqual(
    parseConstraints('## Global Constraints\n\n- only this one\n\n### Task 1: A\n\n- Create: `a.mjs`\n'),
    ['only this one'],
  )
})

test('parseConstraints returns [] for a plan without a Global Constraints section', async () => {
  assert.deepEqual(parseConstraints('# Plan\n\n## Tasks\n\n- a bullet\n'), [])
  assert.deepEqual(parseConstraints(''), [])
  assert.deepEqual(parseConstraints(undefined), [])
})

// The section running to the end of the file is the common case for a plan that lists its
// constraints last, and it has no following heading to terminate on.
test('parseConstraints reads a section that runs to the end of the file', async () => {
  assert.deepEqual(parseConstraints('# Plan\n\n## Global Constraints\n\n- a\n- b\n'), ['a', 'b'])
})

// A wrapped bullet is one constraint, not a truncated one. A plan author who wraps a long
// rule at the margin must not ship every teammate its first line and silently drop the rest.
test('parseConstraints joins a bullet wrapped over more than one line', async () => {
  assert.deepEqual(
    parseConstraints('## Global Constraints\n\n- a constraint that\n  wraps a line\n- a second one\n'),
    ['a constraint that wraps a line', 'a second one'],
  )
})

// A blank line closes the item, so a following indented paragraph is not swallowed into
// the constraint above it.
test('parseConstraints does not join an indented line separated from its bullet by a blank line', async () => {
  assert.deepEqual(
    parseConstraints('## Global Constraints\n\n- a constraint\n\n  an indented aside\n'),
    ['a constraint'],
  )
})

// Pinned as-is: a nested bullet is flattened to a standalone constraint. Every teammate
// reads it as a rule in its own right, which is the intended reading for a plan that
// indents a sub-rule, and a change to the bullet regex must not alter it unnoticed.
test('parseConstraints flattens a nested bullet into a standalone constraint', async () => {
  assert.deepEqual(
    parseConstraints('## Global Constraints\n\n- a\n  - nested\n- b\n'),
    ['a', 'nested', 'b'],
  )
})

// One continuation line is the case a wrap-at-the-margin author hits first, but it is not
// the case that pins the loop: closing the item after absorbing a single line still passes
// a one-line-wrap test while dropping everything from the second continuation line on. A
// three-line bullet is the shortest input that distinguishes "join the wrap" from "join one
// line of the wrap", which is the same silent truncation the join exists to prevent.
test('parseConstraints joins every continuation line of a bullet wrapped over three lines', async () => {
  assert.deepEqual(
    parseConstraints('## Global Constraints\n\n- a\n  b\n  c\n- d\n'),
    ['a b c', 'd'],
  )
})

// The join must not turn a line it cannot read into a corruption of the line above it. An
// indented line that opens like a bullet but that the bullet pattern rejects — a bullet with
// no text, or one whose text is broken up by a Unicode line separator, which `.` does not
// match — is a rule in its own right, however malformed. Appending it to the previous item
// would silently fuse two unrelated rules into one constraint that every teammate then reads
// as a single sentence. It is dropped instead: losing a malformed rule is recoverable, a
// constraint that says something neither author wrote is not.
test('parseConstraints drops an indented bullet the bullet pattern rejects rather than gluing it to the constraint above', async () => {
  // A bare `-` with no text is the shape the bullet pattern genuinely rejects. It is dropped,
  // not appended: joining it would fuse two unrelated rules into one sentence that says what
  // neither author wrote, which a teammate cannot detect. Losing a malformed rule is the only
  // failure here that cannot silently misinform.
  assert.deepEqual(
    parseConstraints('## Global Constraints\n\n- x\n  -  \n- y\n'),
    ['x', 'y'],
  )
})

// A continuation line may legitimately open with a hyphen: `--no-ff` begins the second line of
// a wrapped rule in this project's own constraints. Excluding every leading hyphen would
// truncate that rule into a sentence that reads complete, which is the corruption the join
// exists to prevent, arriving from the other side. Only a bullet-shaped opener — `- `, or a
// bare `-` — closes the item.
test('parseConstraints joins a continuation line that opens with a hyphen but is not a bullet', async () => {
  assert.deepEqual(
    parseConstraints('## Global Constraints\n\n- use the flag\n  --no-ff always\n'),
    ['use the flag --no-ff always'],
  )
})

// The bullet pattern captures with `[^\n]`, not `.`: `.` does not match U+2028/U+2029 while
// `\s` does, so a bullet whose text contained one failed the pattern entirely and vanished
// with no diagnostic — a rule the plan states, reaching no teammate's brief. Written as an
// escape rather than a raw character so the case is visible in the source and survives any
// editor or formatter that normalises line separators.
test('parseConstraints keeps a bullet whose text contains a Unicode line separator', async () => {
  assert.deepEqual(
    parseConstraints('## Global Constraints\n\n- keep it\u2028simple\n- and this one\n'),
    ['keep it\u2028simple', 'and this one'],
  )
  // Indented, such a line is a nested bullet like any other: flattened to a standalone
  // constraint, never glued onto the rule above it.
  assert.deepEqual(
    parseConstraints('## Global Constraints\n\n- x\n  - y\u2028z\n'),
    ['x', 'y\u2028z'],
  )
})

// The join removes the wrap and nothing else: it is not a reformatter. A run of spaces the
// author put inside a continuation line is part of the constraint text and survives, exactly
// as a run of spaces inside the bullet's own first line already does.
test('parseConstraints preserves internal whitespace when joining a wrapped bullet', async () => {
  assert.deepEqual(
    parseConstraints('## Global Constraints\n\n- a\n  b   c\n'),
    ['a b   c'],
  )
})

// Prose with no bullets is not a constraint list. It yields nothing rather than becoming
// one constraint per line of the paragraph.
test('parseConstraints returns [] for a section of prose with no bullets', async () => {
  assert.deepEqual(
    parseConstraints('## Global Constraints\n\nThere are no constraints on this run.\n\n## Tasks\n'),
    [],
  )
})

// --- Task 5: the `config` subcommand, and the config layers reaching the commands that consume them.

async function readLocal(root) {
  return JSON.parse(await readFile(path.join(root, 'fleetmates.local.json'), 'utf8'))
}

async function readGateFile(root) {
  return JSON.parse(await readFile(path.join(root, 'fleetmates.gate.json'), 'utf8'))
}

async function exists(file) {
  try {
    await readFile(file, 'utf8')
    return true
  } catch {
    return false
  }
}

test('usage lists the config subcommand and its four forms', async () => {
  await withRepo(async ({ io, lines }) => {
    assert.equal(await runCli(['nope'], io), 2)
    const text = lines.join('\n')
    assert.match(text, /\|config>/)
    assert.match(text, /config\s+list \[--root <path>\]/)
    assert.match(text, /config\s+get <key>/)
    assert.match(text, /config\s+set <key> <value>.*--local/)
    assert.match(text, /config\s+unset <key>.*--local/)
  })
})

test('config list prints every resolved field with the layer it came from', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'list', '--root', root], io)
    assert.equal(code, 0)
    const text = lines.join('\n')
    assert.match(text, /^maxParallel\s+\d+\s+\(default\)$/m)
    assert.match(text, /^caveman\s+false\s+\(default\)$/m)
    for (const role of ['implementer', 'reviewer', 'integrator']) {
      assert.match(text, new RegExp(`^agents\\.${role}\\.tier\\s+-\\s+\\(default\\)$`, 'm'))
      assert.match(text, new RegExp(`^agents\\.${role}\\.effort\\s+-\\s+\\(default\\)$`, 'm'))
    }
  })
})

// Provenance is per FIELD. A role whose tier is pinned in the tracked manifest and whose effort
// comes from the gitignored file must not report one layer for both — an operator reading the
// list has to be able to tell which of the two they can change without leaving evidence.
test('config list reports the source per field, not per role', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeFile(
      path.join(root, 'fleetmates.gate.json'),
      JSON.stringify({ agents: { implementer: { tier: 'capable' } }, phases: { default: { checks: [] } } }),
      'utf8',
    )
    await writeFile(
      path.join(root, 'fleetmates.local.json'),
      JSON.stringify({ agents: { implementer: { effort: 'high' } } }),
      'utf8',
    )
    assert.equal(await runCli(['config', 'list', '--root', root], io), 0)
    const text = lines.join('\n')
    assert.match(text, /^agents\.implementer\.tier\s+capable\s+\(fleetmates\.gate\.json\)$/m)
    assert.match(text, /^agents\.implementer\.effort\s+high\s+\(fleetmates\.local\.json\)$/m)
  })
})

test('config set --local writes the local layer and gitignores it, reporting both', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'set', 'maxParallel', '12', '--local', '--root', root], io)
    assert.equal(code, 0)
    assert.deepEqual(await readLocal(root), { maxParallel: 12 })
    const text = lines.join('\n')
    assert.match(text, /wrote fleetmates\.local\.json/)
    assert.match(text, /added fleetmates\.local\.json to \.gitignore/)
    const ignore = await readFile(path.join(root, '.gitignore'), 'utf8')
    assert.equal(ignore.split(/\r?\n/).filter((l) => l.trim() === 'fleetmates.local.json').length, 1)
  })
})

test('a second config set does not append a duplicate gitignore line', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await runCli(['config', 'set', 'maxParallel', '12', '--local', '--root', root], io)
    lines.length = 0
    assert.equal(await runCli(['config', 'set', 'caveman', 'full', '--local', '--root', root], io), 0)
    assert.doesNotMatch(lines.join('\n'), /added fleetmates\.local\.json/)
    const ignore = await readFile(path.join(root, '.gitignore'), 'utf8')
    assert.equal(ignore.split(/\r?\n/).filter((l) => l.trim() === 'fleetmates.local.json').length, 1)
    assert.deepEqual(await readLocal(root), { maxParallel: 12, caveman: 'full' })
  })
})

// A bare word that is not valid JSON is the string the caller typed, so `capable` needs no shell
// quoting; `12` and `false` still arrive as a number and a boolean rather than as their spelling.
test('config set parses a JSON value first and falls back to the literal string', async () => {
  await withRepo(async ({ root, io }) => {
    assert.equal(await runCli(['config', 'set', 'caveman', 'false', '--local', '--root', root], io), 0)
    assert.equal(
      await runCli(['config', 'set', 'agents.implementer.tier', 'capable', '--local', '--root', root], io),
      0,
    )
    assert.deepEqual(await readLocal(root), { caveman: false, agents: { implementer: { tier: 'capable' } } })
  })
})

test('config set then get round-trips a role tier', async () => {
  await withRepo(async ({ root, io, lines }) => {
    assert.equal(
      await runCli(['config', 'set', 'agents.implementer.tier', 'capable', '--local', '--root', root], io),
      0,
    )
    lines.length = 0
    assert.equal(await runCli(['config', 'get', 'agents.implementer.tier', '--root', root], io), 0)
    assert.equal(lines.join('\n'), 'capable')
  })
})

test('config unset removes a key from the layer it targets', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await runCli(['config', 'set', 'maxParallel', '12', '--local', '--root', root], io)
    await runCli(['config', 'set', 'agents.implementer.tier', 'capable', '--local', '--root', root], io)
    lines.length = 0
    assert.equal(await runCli(['config', 'unset', 'agents.implementer.tier', '--local', '--root', root], io), 0)
    assert.deepEqual(await readLocal(root), { maxParallel: 12, agents: { implementer: {} } })
  })
})

// The reviewer produces the verdict for `agent`-kind gate checks. Letting the gitignored layer
// choose its tier would let a teammate pick the reviewer that grades its own diff, and leave no
// dirty worktree for `fileset` or `ownership` to notice. The tracked manifest is the only place
// it may be set — this is the security property the whole config layer exists to preserve.
test('config set agents.reviewer.tier --local is refused as an enforcement key and writes nothing', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'set', 'agents.reviewer.tier', 'capable', '--local', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /agents\.reviewer\.tier is an enforcement key/)
    assert.match(lines.join('\n'), /fleetmates\.gate\.json/)
    assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false)
  })
})

// Each rejection is bound to the key it rejected. `/enforcement key/` alone would pass just as
// happily if the CLI reported some OTHER key as the reason, which is the whole question here.
test('config set agents.reviewer.effort --local is refused too, and the bare role with it', async () => {
  await withRepo(async ({ root, io, lines }) => {
    assert.equal(
      await runCli(['config', 'set', 'agents.reviewer.effort', 'high', '--local', '--root', root], io),
      2,
    )
    assert.match(lines.join('\n'), /^agents\.reviewer\.effort is an enforcement key; it may only be set in fleetmates\.gate\.json$/m)
    lines.length = 0
    assert.equal(await runCli(['config', 'unset', 'agents.reviewer', '--local', '--root', root], io), 2)
    assert.match(lines.join('\n'), /^agents\.reviewer is an enforcement key; it may only be set in fleetmates\.gate\.json$/m)
    assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false)
  })
})

test('the same reviewer tier succeeds against the tracked manifest', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'set', 'agents.reviewer.tier', 'capable', '--root', root], io)
    assert.equal(code, 0)
    assert.match(lines.join('\n'), /wrote fleetmates\.gate\.json/)
    assert.deepEqual((await readGateFile(root)).agents, { reviewer: { tier: 'capable' } })
    // Writing the tracked manifest must not gitignore anything: it is tracked on purpose.
    const ignore = await readFile(path.join(root, '.gitignore'), 'utf8')
    assert.doesNotMatch(ignore, /fleetmates\.local\.json/)
  })
})

// `phases` decides which checks run at all, so it is enforcement wherever it appears.
test('config set phases --local is refused and writes nothing', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'set', 'phases', '{}', '--local', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /phases is an enforcement key/)
    assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false)
  })
})

// There is no top-level `fixRounds`: the budget lives at `phases.<name>.fixRounds`, and
// `phases` is enforcement. So a bare `fixRounds` is an UNKNOWN key, not an enforcement one —
// two rejections that both exit 2 and both contain the key name. The exact message is asserted
// because that is the only thing that tells them apart, and the difference is not cosmetic: one
// says "this layer may not decide that", the other says "nothing reads this".
test('config set fixRounds --local exits 2 as an unknown key and writes nothing', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'set', 'fixRounds', '99', '--local', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /^unknown config key: fixRounds$/m)
    assert.doesNotMatch(lines.join('\n'), /enforcement key/)
    assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false)
  })
})

// The real verdict-affecting path. The fix-round budget a phase runs under decides how many
// retries a failing task gets before the run escalates to a human, so it is enforcement
// wherever it is spelled — and `phases.default.fixRounds` is where it actually lives.
test('config set phases.default.fixRounds --local is refused as enforcement and writes nothing', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'set', 'phases.default.fixRounds', '99', '--local', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /^phases\.default\.fixRounds is an enforcement key; it may only be set in fleetmates\.gate\.json$/m)
    assert.doesNotMatch(lines.join('\n'), /unknown config key/)
    assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false)
  })
})

test('config set rejects a tier outside the vocabulary and lists the valid ones', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'set', 'agents.implementer.tier', 'nonsense', '--local', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /tier must be one of cheap, mid, capable/)
    assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false)
  })
})

// A dotted key is caller input. `__proto__` reaches Object.prototype rather than the config
// object, so a write through it pollutes every object in the process instead of the file. It is
// rejected by name, on `set` and `unset` alike, before any layer is read or written.
test('config set through __proto__ exits 2 and pollutes nothing', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'set', '__proto__.maxParallel', '1', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /unsafe config key segment/)
    assert.equal(({}).maxParallel, undefined)
    assert.equal(await exists(path.join(root, 'fleetmates.gate.json')), false)
  })
})

test('config unset and get through a prototype segment exit 2 as well', async () => {
  await withRepo(async ({ root, io, lines }) => {
    assert.equal(await runCli(['config', 'unset', 'constructor.prototype.x', '--local', '--root', root], io), 2)
    assert.match(lines.join('\n'), /unsafe config key segment/)
    assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false)
    lines.length = 0
    assert.equal(await runCli(['config', 'get', '__proto__', '--root', root], io), 2)
    assert.match(lines.join('\n'), /unsafe config key segment/)
  })
})

// The guard's position is the point of it, not its existence: `scripts/config.mjs` re-checks
// inside every getKey/setKey/unsetKey/validateKey, so a test that only asserts "an unsafe key
// exits 2" passes with the CLI-level check deleted. What only the CLI-level check buys is that
// the unsafe key is rejected BEFORE any layer is read, validated or written — so the answer
// does not depend on what else happens to be wrong with the layer files. Each of the two tests
// below is RED with the `assertSafeKey(key)` line in the config handler removed.
test('an unsafe key is rejected before the layer is read, even when the layer is corrupt', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeFile(path.join(root, 'fleetmates.local.json'), '{', 'utf8')
    const code = await runCli(['config', 'unset', '__proto__.x', '--local', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /^unsafe config key segment: __proto__$/m)
    // Reading the layer first would report the corrupt file instead, which tells the caller
    // nothing about the key they actually typed.
    assert.doesNotMatch(lines.join('\n'), /is not valid JSON/)
  })
})

test('an unsafe key is rejected before the enforcement check that would otherwise claim it', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'set', 'agents.reviewer.__proto__', '1', '--local', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /^unsafe config key segment: __proto__$/m)
    assert.doesNotMatch(lines.join('\n'), /enforcement key/)
    assert.equal(({}).x, undefined)
    assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false)
  })
})

test('config get on an unset key exits 2', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'get', 'agents.implementer.tier', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /unset: agents\.implementer\.tier/)
  })
})

test('config get, set and unset without their arguments exit 2 with a message', async () => {
  await withRepo(async ({ root, io, lines }) => {
    assert.equal(await runCli(['config', 'get', '--root', root], io), 2)
    assert.match(lines.join('\n'), /config get needs a key/)
    lines.length = 0
    assert.equal(await runCli(['config', 'set', '--root', root], io), 2)
    assert.match(lines.join('\n'), /config set needs a key/)
    lines.length = 0
    assert.equal(await runCli(['config', 'unset', '--root', root], io), 2)
    assert.match(lines.join('\n'), /config unset needs a key/)
    lines.length = 0
    assert.equal(await runCli(['config', 'set', 'maxParallel', '--root', root], io), 2)
    assert.match(lines.join('\n'), /config set needs a value/)
  })
})

test('an unknown config subcommand exits 2 with the usage line', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'bogus', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /usage: config <list\|get\|set\|unset>/)
  })
})

// A skill branches on this exit code, so a malformed layer must arrive as a message and 2 —
// never as a SyntaxError stack out of JSON.parse.
test('a corrupt fleetmates.local.json exits 2 with a message rather than a stack', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeFile(path.join(root, 'fleetmates.local.json'), '{', 'utf8')
    const code = await runCli(['config', 'list', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /fleetmates\.local\.json is not valid JSON/)
    assert.doesNotMatch(lines.join('\n'), /at JSON\.parse/)
  })
})

// Every command that resolves config reads the same gitignored layer, so a malformed one must
// not reach an operator as a stack trace from whichever command happened to read it first.
test('a corrupt fleetmates.local.json exits 2 from init-run, workflow and digest too', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.local.json'), '{', 'utf8')
    for (const argv of [
      ['init-run', planPath, '--run', 'r1', '--root', root],
      ['workflow', '--run', 'r1', '--phase', '1', '--root', root],
      ['digest', '--run', 'r1', '--root', root],
    ]) {
      lines.length = 0
      assert.equal(await runCli(argv, io), 2, argv[0])
      assert.match(lines.join('\n'), /fleetmates\.local\.json is not valid JSON/)
    }
  })
})

// The local layer is refused wholesale when it carries an enforcement key, not just when the
// CLI is the one writing it — a hand-edited file must not buy what `config set` refuses.
test('a local layer carrying an enforcement key exits 2 rather than resolving', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeFile(
      path.join(root, 'fleetmates.local.json'),
      JSON.stringify({ agents: { reviewer: { tier: 'capable' } } }),
      'utf8',
    )
    const code = await runCli(['config', 'list', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /agents\.reviewer is an enforcement key/)
  })
})

test('init-run and workflow take maxParallel from the local layer over the manifest', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await writeFile(
      path.join(root, 'fleetmates.gate.json'),
      JSON.stringify({ maxParallel: 2, phases: { default: { checks: [] } } }),
      'utf8',
    )
    await writeFile(path.join(root, 'fleetmates.local.json'), JSON.stringify({ maxParallel: 5 }), 'utf8')
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    assert.equal((await readStatus(root, 'r1')).maxParallel, 5)
    lines.length = 0
    await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root], io)
    assert.match(lines.join('\n'), /max 5 parallel/)
  })
})

test('workflow renders a caveman brief when the local layer configures one', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await writeFile(path.join(root, 'fleetmates.local.json'), JSON.stringify({ caveman: 'full' }), 'utf8')
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    assert.equal(await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root], io), 0)
    const src = lines.join('\n')
    const [prompt] = await captureAgentPrompts(src)
    // The configured level reaches the terse brief's STYLE section rather than being dropped.
    assert.match(prompt, /use it at level full/)
    // Compressed or not, the instructions that make a brief safe are still there verbatim.
    assert.match(src, /MANDATORY FIRST STEP/)
  })
})

test('a configured implementer effort reaches the generated dispatch', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await writeFile(
      path.join(root, 'fleetmates.local.json'),
      JSON.stringify({ agents: { implementer: { effort: 'high' } } }),
      'utf8',
    )
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    assert.equal(await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root], io), 0)
    const src = lines.join('\n')
    assert.match(src, /const EFFORT = 'high'/)
    // And it is spread into the dispatch options rather than merely declared.
    assert.match(src, /EFFORT \? \{ effort: EFFORT \}/)
  })
})

// A configured role tier is an explicit operator decision and outranks inferTier's guess.
test('a configured implementer tier overrides an inferred one in the workflow dispatch', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await writeFile(
      path.join(root, 'fleetmates.local.json'),
      JSON.stringify({ agents: { implementer: { tier: 'capable' } } }),
      'utf8',
    )
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const models = JSON.stringify({ mid: 'm-mid', capable: 'm-cap' })
    assert.equal(
      await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root, '--models', models], io),
      0,
    )
    assert.match(lines.join('\n'), /m-cap/)
    assert.doesNotMatch(lines.join('\n'), /m-mid/)
  })
})

// A per-task `**Model:**` names a task the operator already reasoned about, so it stays
// authoritative over a blanket role tier.
test('a declared task tier outranks the configured implementer tier', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const planPath = path.join(root, 'declared.md')
    await writeFile(planPath, planWithModel('cheap'), 'utf8')
    await writeFile(
      path.join(root, 'fleetmates.local.json'),
      JSON.stringify({ agents: { implementer: { tier: 'capable' } } }),
      'utf8',
    )
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const models = JSON.stringify({ cheap: 'm-cheap', capable: 'm-cap' })
    assert.equal(
      await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root, '--models', models], io),
      0,
    )
    assert.match(lines.join('\n'), /m-cheap/)
    assert.doesNotMatch(lines.join('\n'), /m-cap/)
  })
})

// `set` gets its key check from validateKey, which needs a value; `unset` has none to give it.
// Without an equivalent check, `config unset totallyBogus --local` created the file, gitignored
// it, reported `wrote …` and exited 0 having removed nothing — the opposite answer to the same
// key's `set`, for the same reason.
test('config unset refuses an unknown key exactly as config set does', async () => {
  await withRepo(async ({ root, io, lines }) => {
    assert.equal(await runCli(['config', 'set', 'totallyBogus', '1', '--local', '--root', root], io), 2)
    assert.match(lines.join('\n'), /^unknown config key: totallyBogus$/m)
    lines.length = 0
    assert.equal(await runCli(['config', 'unset', 'totallyBogus', '--local', '--root', root], io), 2)
    assert.match(lines.join('\n'), /^unknown config key: totallyBogus$/m)
    assert.doesNotMatch(lines.join('\n'), /wrote/)
    assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false)
  })
})

// One role's entry is a real subtree of the layer, so unsetting it is meaningful.
test('config unset accepts a single role entry', async () => {
  await withRepo(async ({ root, io }) => {
    await runCli(['config', 'set', 'agents.implementer.tier', 'capable', '--local', '--root', root], io)
    assert.equal(await runCli(['config', 'unset', 'agents.implementer', '--local', '--root', root], io), 0)
    assert.deepEqual(await readLocal(root), { agents: {} })
  })
})

// The bare segment `agents` is a prefix of EVERY role including the reviewer's, and
// `isEnforcementKey('agents')` is false — so a prefix rule that accepted it walked straight
// past the enforcement guard and wiped the reviewer's tier and effort with everyone else's. A
// key that can reach an enforcement field is not an ergonomics key, whatever it is spelled.
test('config unset agents is refused rather than wiping the reviewer entry with the rest', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const body = JSON.stringify({ agents: { implementer: { tier: 'capable' } } })
    await writeFile(path.join(root, 'fleetmates.local.json'), body, 'utf8')
    const code = await runCli(['config', 'unset', 'agents', '--local', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /^unknown config key: agents$/m)
    assert.equal(await readFile(path.join(root, 'fleetmates.local.json'), 'utf8'), body)
  })
})

// `get` narrows the same way `set` and `unset` do. It printed `[object Object]` at exit 0 for a
// group key, which a caller reading a scalar cannot act on and cannot detect.
test('config get refuses a key that names a group rather than a field', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await runCli(['config', 'set', 'agents.implementer.tier', 'capable', '--local', '--root', root], io)
    lines.length = 0
    assert.equal(await runCli(['config', 'get', 'agents.implementer', '--root', root], io), 2)
    assert.match(lines.join('\n'), /^unknown config key: agents\.implementer$/m)
    assert.doesNotMatch(lines.join('\n'), /object Object/)
    lines.length = 0
    assert.equal(await runCli(['config', 'get', 'agents', '--root', root], io), 2)
    assert.match(lines.join('\n'), /^unknown config key: agents$/m)
  })
})

// Both layers, both bodies, one answer per file. `readLayer` parses without validating and the
// `?? {}` after it only catches a nullish body, so a layer holding `[]` reached setKey, which
// set a property JSON.stringify then dropped: `wrote …` at exit 0 with the file unchanged. A
// body of `"text"` died with a raw TypeError stack at exit 1. Meanwhile `config list` exited 2
// on both — one CLI giving two answers about one file.
test('a malformed layer body is refused by the write path, symmetrically for both layers', async () => {
  for (const [file, flagArgs] of [['fleetmates.gate.json', []], ['fleetmates.local.json', ['--local']]]) {
    for (const body of ['[]', '"text"', '3', 'null']) {
      // eslint-disable-next-line no-await-in-loop
      await withRepo(async ({ root, io, lines }) => {
        await writeFile(path.join(root, file), body, 'utf8')
        const where = `${file} body ${body}`
        const code = await runCli(['config', 'set', 'maxParallel', '4', ...flagArgs, '--root', root], io)
        assert.equal(code, 2, where)
        assert.match(lines.join('\n'), new RegExp(`^${file.replace('.', '\\.')} must contain a JSON object$`, 'm'), where)
        // Not a stack, and not a silent rewrite of the file it refused.
        assert.doesNotMatch(lines.join('\n'), /TypeError/, where)
        assert.doesNotMatch(lines.join('\n'), /wrote/, where)
        assert.equal(await readFile(path.join(root, file), 'utf8'), body, where)
      })
    }
  }
})

// The read path gets the same treatment as the write path, for the same layer. A gate file
// holding `[]` resolved every key to its default at exit 0 — the tracked, authoritative file
// silently ignored — while the identical body in the local layer exited 2.
test('a malformed gate layer is refused by every command that resolves config', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), '[]', 'utf8')
    for (const argv of [
      ['config', 'list', '--root', root],
      ['config', 'get', 'maxParallel', '--root', root],
      ['init-run', planPath, '--run', 'r1', '--root', root],
      ['workflow', '--run', 'r1', '--phase', '1', '--root', root],
      ['digest', '--run', 'r1', '--root', root],
    ]) {
      lines.length = 0
      assert.equal(await runCli(argv, io), 2, argv.join(' '))
      assert.match(lines.join('\n'), /^fleetmates\.gate\.json must contain a JSON object$/m, argv.join(' '))
    }
  })
})

// `--results ""` is what an unset variable templated *quoted* produces, where templated
// unquoted it produces the bare `--results` that was already caught. One mistake, two
// spellings: the empty one used to skip the supplied-results block silently and exit 1 on the
// still-pending checks with nothing on stdout about the flag it dropped.
test('gate treats an empty --results as the missing argument the bare flag already was', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeEnforcementManifest(root)
    for (const value of ['', '   ']) {
      lines.length = 0
      const code = await runCli(['gate', '--no-fleet', '--results', value, '--root', root], io)
      assert.equal(code, 2, JSON.stringify(value))
      assert.match(lines.join('\n'), /missing required argument: --results <path>/, JSON.stringify(value))
    }
  })
})

// Whole-body shapes (`[]`, `"text"`, `3`, `null`) are rejected by any validator worth the name,
// so the tests above cannot tell the real gate validator from a bare shape check. These are the
// cases that can: a body that IS an object and whose FIELDS are wrong. Each one is a value the
// operator believes is set and that silently resolves to a default — a misspelled tier makes
// the tierModels lookup yield undefined, so the dispatch carries no model at all, at exit 0.
//
// The file must come back byte-identical: refusing a write and then rewriting the file anyway
// would launder the bad value into a file this CLI itself wrote.
const BAD_GATE_FIELDS = [
  [{ agents: { implementer: { tier: 'capabel' } } }, /^tier must be one of cheap, mid, capable$/m],
  [{ agents: { nope: { tier: 'capable' } } }, /^unknown agent role: nope$/m],
  [{ agents: { implementer: { fast: true } } }, /^unknown key in fleetmates\.gate\.json: agents\.implementer\.fast$/m],
  [{ maxParallel: 0 }, /^maxParallel must be an integer >= 1$/m],
]

test('config set refuses a gate manifest whose fields are invalid, not just its shape', async () => {
  for (const [gate, message] of BAD_GATE_FIELDS) {
    // eslint-disable-next-line no-await-in-loop
    await withRepo(async ({ root, io, lines }) => {
      const where = JSON.stringify(gate)
      const body = JSON.stringify({ ...gate, phases: { default: { checks: [] } } })
      await writeFile(path.join(root, 'fleetmates.gate.json'), body, 'utf8')
      const code = await runCli(['config', 'set', 'caveman', 'false', '--root', root], io)
      assert.equal(code, 2, where)
      assert.match(lines.join('\n'), message, where)
      assert.doesNotMatch(lines.join('\n'), /wrote/, where)
      assert.equal(await readFile(path.join(root, 'fleetmates.gate.json'), 'utf8'), body, where)
    })
  }
})

// `unset` reads and rewrites the same layer through the same call, so it answers the same way.
test('config unset refuses a gate manifest whose fields are invalid', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const body = JSON.stringify({ agents: { implementer: { tier: 'capabel' } } })
    await writeFile(path.join(root, 'fleetmates.gate.json'), body, 'utf8')
    assert.equal(await runCli(['config', 'unset', 'caveman', '--root', root], io), 2)
    assert.match(lines.join('\n'), /^tier must be one of cheap, mid, capable$/m)
    assert.equal(await readFile(path.join(root, 'fleetmates.gate.json'), 'utf8'), body)
  })
})

// `config list` and `config set` must agree about the same file. This is the assertion that
// pins the two halves together rather than testing each in isolation.
test('config list and config set give the same answer about a malformed gate layer', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeFile(path.join(root, 'fleetmates.gate.json'), '[]', 'utf8')
    assert.equal(await runCli(['config', 'list', '--root', root], io), 2)
    const fromList = lines.join('\n')
    lines.length = 0
    assert.equal(await runCli(['config', 'set', 'maxParallel', '4', '--root', root], io), 2)
    assert.equal(lines.join('\n'), fromList)
  })
})

// `unset` reads and rewrites the same layer, so it gets the same check as `set`.
test('config unset refuses a malformed layer as well', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeFile(path.join(root, 'fleetmates.local.json'), '[]', 'utf8')
    assert.equal(await runCli(['config', 'unset', 'maxParallel', '--local', '--root', root], io), 2)
    assert.match(lines.join('\n'), /^fleetmates\.local\.json must contain a JSON object$/m)
    assert.equal(await readFile(path.join(root, 'fleetmates.local.json'), 'utf8'), '[]')
  })
})

// `--local=true` parsed as a flag literally named `local=true`, leaving `flags.local` undefined
// — so the write silently landed in the TRACKED enforcement manifest instead of the gitignored
// layer the caller named. The spelling is refused rather than interpreted: see the --no-fleet
// tests below for why guessing at it is worse than not accepting it.
test('--local=true is refused rather than silently writing the tracked manifest', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['config', 'set', 'maxParallel', '12', '--local=true', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /unsupported flag spelling: `--local=true`/)
    assert.match(lines.join('\n'), /`--local` takes no value: write `--local` alone/)
    // Neither layer is written: the point of the refusal is that no file is chosen for the
    // caller when the CLI cannot tell which one they meant.
    assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false)
    assert.equal(await exists(path.join(root, 'fleetmates.gate.json')), false)
  })
})

test('--local=false does not enable the local layer either', async () => {
  await withRepo(async ({ root, io, lines }) => {
    assert.equal(await runCli(['config', 'set', 'maxParallel', '12', '--local=false', '--root', root], io), 2)
    assert.match(lines.join('\n'), /unsupported flag spelling/)
    assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false)
    assert.equal(await exists(path.join(root, 'fleetmates.gate.json')), false)
  })
})

test('the = spelling is refused for a value-taking flag such as --root too', async () => {
  await withRepo(async ({ root, io, lines }) => {
    // One rule for every flag. An allowlist of "switches" would be a second table to keep in
    // step with the first, and the next value-less flag added would fall out of it silently.
    assert.equal(await runCli(['config', 'list', `--root=${root}`], io), 2)
    assert.match(lines.join('\n'), /unsupported flag spelling/)
  })
})

// The reason the `=` form is refused outright rather than interpreted. Every switch in this CLI
// is tested with `!== undefined`, so an interpreted `--no-fleet=false` READS as negation and
// TURNS OFF the fileset and ownership checks — while also dropping --run and --plan from the
// required set, opening the whole solo path from an argv that says enforcement is not disabled.
// There is no interpretation of that string that is safe to guess.
test('--no-fleet=false cannot disable the enforcement checks', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeEnforcementManifest(root)
    for (const spelling of ['--no-fleet=false', '--no-fleet=0', '--no-fleet=', '--no-fleet=off']) {
      lines.length = 0
      const code = await runCli(['gate', spelling, '--root', root], io)
      assert.equal(code, 2, spelling)
      const text = lines.join('\n')
      assert.match(text, /unsupported flag spelling/, spelling)
      // The two things the solo path would have produced, neither of which may appear.
      assert.doesNotMatch(text, /enforcement checks are not running/, spelling)
      assert.doesNotMatch(text, /"verdict": "PASS"/, spelling)
    }
  })
})

// Refused before the required-argument check, not after it: `--no-fleet` drops --run and --plan
// from REQUIRED, so a rejection that ran later would already have accepted an argv that names
// neither. At the base commit this argv exited 2 for the missing arguments, and it still must.
test('--no-fleet=false is refused before it can drop the required arguments', async () => {
  await withRepo(async ({ root, io, lines }) => {
    assert.equal(await runCli(['gate', '--no-fleet=false', '--root', root], io), 2)
    assert.match(lines.join('\n'), /unsupported flag spelling/)
    assert.doesNotMatch(lines.join('\n'), /missing required argument/)
  })
})

// `--no-fleet <anything>` reads to a human as "solo mode off" and did the exact opposite: any
// value at all left the flag defined, which is what both consumers tested, so an argv written
// to KEEP the fileset and ownership checks ran without them.
test('--no-fleet with a value does not enable solo mode', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeEnforcementManifest(root)
    for (const value of ['false', '0', 'off', 'true']) {
      lines.length = 0
      const code = await runCli(['gate', '--no-fleet', value, '--root', root], io)
      assert.equal(code, 2, value)
      const text = lines.join('\n')
      assert.match(text, /unsupported flag spelling: `--no-fleet /, value)
      assert.doesNotMatch(text, /enforcement checks are not running/, value)
      assert.doesNotMatch(text, /"verdict": "PASS"/, value)
    }
  })
})

// The advice printed for a refused spelling must name a form that actually works — and for
// `--no-fleet` it must not name the one that does the OPPOSITE of what the caller reached for.
// Someone typing `--no-fleet=false` wants the enforcement checks RUNNING; telling them to
// "write `--no-fleet <value>`" or "write `--no-fleet` alone" hands them the spelling that
// switches those checks off.
test('the refusal advice names a spelling that works, and never one that inverts the intent', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeEnforcementManifest(root)
    assert.equal(await runCli(['gate', '--no-fleet=false', '--root', root], io), 2)
    const text = lines.join('\n')
    assert.match(text, /`--no-fleet` takes no value: omit it entirely to keep the fileset and ownership checks running, or pass it alone to run without them/)
    assert.doesNotMatch(text, /write `--no-fleet <value>`/)

    // The form the advice names as the safe one — omitting the flag — does run the enforcement
    // checks, rather than being a spelling that merely exits differently.
    lines.length = 0
    await runCli(['gate', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    assert.doesNotMatch(lines.join('\n'), /enforcement checks are not running/)
    assert.match(lines.join('\n'), /fileset/)
  })
})

// A value-taking flag gets the advice for a value-taking flag, and that advice works verbatim.
test('the refusal advice for a value-taking flag names the form that succeeds', async () => {
  await withRepo(async ({ root, io, lines }) => {
    assert.equal(await runCli(['config', 'list', `--root=${root}`], io), 2)
    assert.match(lines.join('\n'), /`--root=.*` — write `--root <value>`/)
    assert.doesNotMatch(lines.join('\n'), /takes no value/)
    lines.length = 0
    assert.equal(await runCli(['config', 'list', '--root', root], io), 0)
  })
})

// The spelling this CLI does take is untouched by the refusal.
test('the space-separated spelling of every flag still works', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeEnforcementManifest(root)
    assert.equal(await runCli(['config', 'set', 'maxParallel', '12', '--local', '--root', root], io), 0)
    assert.deepEqual(await readLocal(root), { maxParallel: 12 })
    lines.length = 0
    const code = await runCli(['gate', '--no-fleet', '--root', root], io)
    assert.match(lines.join('\n'), /enforcement checks are not running/)
    assert.equal(code, 0)
  })
})

// The `=` spelling was already refused, but the space-separated one was not: `--local` sat
// outside VALUELESS_FLAGS, so `--local false` consumed `false` as its value and the consumer's
// `!== undefined` still selected the gitignored layer. Same shape as the `--no-fleet false`
// regression — the caller writes the negation and gets the affirmative.
test('--local false is refused rather than selecting the local layer', async () => {
  await withRepo(async ({ root, io, lines }) => {
    for (const value of ['false', '0', '']) {
      lines.length = 0
      const argv = ['config', 'set', 'maxParallel', '12', '--local', value, '--root', root]
      assert.equal(await runCli(argv, io), 2, JSON.stringify(value))
      assert.match(lines.join('\n'), /`--local` takes no value: write `--local` alone/, JSON.stringify(value))
      // Neither layer is written: the refusal lands before the command runs, so the value never
      // reaches the tracked manifest as a consolation target either.
      assert.equal(await exists(path.join(root, 'fleetmates.local.json')), false, JSON.stringify(value))
      assert.equal(await exists(path.join(root, 'fleetmates.gate.json')), false, JSON.stringify(value))
    }

    // The spelling the advice names does select the local layer.
    assert.equal(await runCli(['config', 'set', 'maxParallel', '12', '--local', '--root', root], io), 0)
    assert.deepEqual(await readLocal(root), { maxParallel: 12 })
  })
})

// A layer file that exists but cannot be read is a Node system error, not a ConfigError. Left
// alone it escaped as an unhandled rejection with a raw stack and exit 1, which a skill
// branching on this exit code reads as neither a pass nor a stated failure.
test('an unreadable layer file exits 2 with a message from every command that resolves config', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    // A directory where the layer file belongs: readable as a path, never as JSON.
    await mkdir(path.join(root, 'fleetmates.local.json'))
    for (const argv of [
      ['config', 'list', '--root', root],
      ['config', 'get', 'maxParallel', '--root', root],
      ['init-run', planPath, '--run', 'r1', '--root', root],
      ['workflow', '--run', 'r1', '--phase', '1', '--root', root],
      ['digest', '--run', 'r1', '--root', root],
    ]) {
      lines.length = 0
      assert.equal(await runCli(argv, io), 2, argv.join(' '))
      assert.match(lines.join('\n'), /could not access the config layers/, argv.join(' '))
    }
  })
})

// `readLayer` parses but does not validate, so the layer being merged into was never checked.
// A local file already carrying `agents.reviewer` was therefore merged and rewritten at exit 0
// by the very command that refuses to write that key — while every reader of it exits 2.
test('config set validates the local layer it is merging into rather than rewriting it', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const body = JSON.stringify({ agents: { reviewer: { tier: 'capable' } } })
    await writeFile(path.join(root, 'fleetmates.local.json'), body, 'utf8')
    const code = await runCli(['config', 'set', 'caveman', 'full', '--local', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /^agents\.reviewer is an enforcement key; it may only be set in fleetmates\.gate\.json$/m)
    // Rewriting it would have laundered the enforcement key into a file the CLI itself wrote.
    assert.equal(await readFile(path.join(root, 'fleetmates.local.json'), 'utf8'), body)
  })
})

// The counterpart layer, which the write path did not look at: readers validate both through
// `loadValidatedConfig`, so a write that validated only its own target left `config set … --local`
// at exit 0 on a repo whose `config list` exited 2. One CLI must give one answer about one
// repository, whichever direction the asymmetry runs.
test('config set validates the layer it is NOT writing as well', async () => {
  const cases = [
    {
      what: 'a malformed gate manifest blocks a local write',
      broken: ['fleetmates.gate.json', '[]'],
      argv: (root) => ['config', 'set', 'maxParallel', '3', '--local', '--root', root],
      written: 'fleetmates.local.json',
      message: /^fleetmates\.gate\.json must contain a JSON object$/m,
    },
    {
      what: 'a malformed local layer blocks a tracked write',
      broken: ['fleetmates.local.json', '"text"'],
      argv: (root) => ['config', 'set', 'maxParallel', '3', '--root', root],
      written: 'fleetmates.gate.json',
      message: /^fleetmates\.local\.json must contain a JSON object$/m,
    },
    {
      // Not only a malformed body: an over-reaching one. The local layer's own rules are part
      // of what a reader enforces, so a write must see them too.
      what: 'an enforcement key in the local layer blocks a tracked write',
      broken: ['fleetmates.local.json', JSON.stringify({ lens: ['correctness'] })],
      argv: (root) => ['config', 'set', 'caveman', 'full', '--root', root],
      written: 'fleetmates.gate.json',
      message: /^lens is an enforcement key; it may only be set in fleetmates\.gate\.json$/m,
    },
  ]
  for (const { what, broken, argv, written, message } of cases) {
    await withRepo(async ({ root, io, lines }) => {
      const [brokenFile, body] = broken
      await writeFile(path.join(root, brokenFile), body, 'utf8')
      assert.equal(await runCli(argv(root), io), 2, what)
      assert.match(lines.join('\n'), message, what)
      // Neither file touched: the broken one is not rewritten into shape, and the target is not
      // written behind a refusal the operator was just shown.
      assert.equal(await readFile(path.join(root, brokenFile), 'utf8'), body, what)
      assert.equal(await exists(path.join(root, written)), false, what)
    })
  }
})

test('config unset validates the layer it is NOT writing as well', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeFile(path.join(root, 'fleetmates.gate.json'), '[]', 'utf8')
    await writeFile(path.join(root, 'fleetmates.local.json'), JSON.stringify({ maxParallel: 3 }), 'utf8')
    assert.equal(await runCli(['config', 'unset', 'maxParallel', '--local', '--root', root], io), 2)
    assert.match(lines.join('\n'), /^fleetmates\.gate\.json must contain a JSON object$/m)
    assert.deepEqual(await readLocal(root), { maxParallel: 3 })
  })
})

// The counterpart being absent is the ordinary case — a project with no manifest at all — and
// must never be what fails a write. This is the assertion that keeps the fix from turning into
// "config set requires both files to exist".
test('an absent counterpart layer does not block a write in either direction', async () => {
  await withRepo(async ({ root, io }) => {
    assert.equal(await runCli(['config', 'set', 'maxParallel', '3', '--local', '--root', root], io), 0)
    assert.deepEqual(await readLocal(root), { maxParallel: 3 })
  })
  await withRepo(async ({ root, io }) => {
    assert.equal(await runCli(['config', 'set', 'caveman', 'full', '--root', root], io), 0)
    assert.deepEqual(await readGateFile(root), { caveman: 'full' })
  })
})

// `.gitignore` has no effect on a path git already tracks. Claiming the entry was added says
// the layer is untracked — the trust split the whole local/gate divide rests on — when it is
// not, so the tracked case is reported rather than papered over.
test('a tracked local layer is reported as tracked instead of claiming a gitignore entry', async () => {
  await withRepo(async ({ root, io, lines, git: g }) => {
    await writeFile(path.join(root, 'fleetmates.local.json'), JSON.stringify({ maxParallel: 3 }), 'utf8')
    g(['add', 'fleetmates.local.json'])
    g(['commit', '--quiet', '-m', 'track the local layer'])
    assert.equal(await runCli(['config', 'set', 'maxParallel', '12', '--local', '--root', root], io), 0)
    const text = lines.join('\n')
    assert.match(text, /wrote fleetmates\.local\.json/)
    assert.match(text, /fleetmates\.local\.json is tracked by git/)
    assert.match(text, /git rm --cached fleetmates\.local\.json/)
    assert.doesNotMatch(text, /added fleetmates\.local\.json to \.gitignore/)
  })
})

// A plan whose first task infers `cheap`: a fenced brief with a single declared file. It is the
// case that makes the escalation bug visible, because a configured `capable` is two tiers above
// what inference would have recorded.
function planWithFencedBrief() {
  return `### Task 1: A

**Files:**
- Create: \`a.mjs\`

do this:

\`\`\`js
const x = 1
\`\`\`

### Task 2: B

**Files:**
- Create: \`b.mjs\`

**Depends:** T1
`
}

test('init-run records and prints the configured tier, not the inferred one', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const planPath = path.join(root, 'fenced.md')
    await writeFile(planPath, planWithFencedBrief(), 'utf8')
    await writeFile(
      path.join(root, 'fleetmates.local.json'),
      JSON.stringify({ agents: { implementer: { tier: 'capable' } } }),
      'utf8',
    )
    assert.equal(await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io), 0)
    // The printed routing report is the operator's only view of what the run will dispatch,
    // so it must not name a tier the dispatch will override.
    assert.match(lines.join('\n'), /phase 1: T1 \(capable, configured\)/)
    const plan = await readPlan(root, 'r1')
    assert.equal(plan.tasks.find((t) => t.id === 'T1').tier, 'capable')
  })
})

// `fix` escalates from the RECORDED tier. With the configured tier applied only in memory,
// plan.json kept `cheap`, so a retry after a failure that ran at `capable` was dispatched at
// `mid` — below the tier that had just failed on the same problem.
test('a retry escalates from the configured tier, not from the inferred one', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const planPath = path.join(root, 'fenced.md')
    await writeFile(planPath, planWithFencedBrief(), 'utf8')
    await writeFile(
      path.join(root, 'fleetmates.local.json'),
      JSON.stringify({ agents: { implementer: { tier: 'capable' } } }),
      'utf8',
    )
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const verdictPath = await writeVerdict(root, {
      verdict: 'FAIL',
      results: [{ name: 'review', kind: 'agent', status: 'fail', findings: [{ file: 'a.mjs' }] }],
    })
    lines.length = 0
    assert.equal(await runCli(['fix', '--run', 'r1', '--phase', '1', '--verdict', verdictPath, '--root', root], io), 0)
    const decision = JSON.parse(lines.join('\n'))
    assert.equal(decision.decision, 'retry')
    assert.equal(decision.tasks[0].taskId, 'T1')
    assert.equal(decision.tasks[0].tier, 'capable')
  })
})

// The same plan without the configured tier still escalates from what inference recorded, so
// the test above is pinning the configured tier rather than the top of the tier list.
test('the same plan with no configured tier escalates from the inferred cheap tier', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const planPath = path.join(root, 'fenced.md')
    await writeFile(planPath, planWithFencedBrief(), 'utf8')
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    assert.equal((await readPlan(root, 'r1')).tasks.find((t) => t.id === 'T1').tier, 'cheap')
    const verdictPath = await writeVerdict(root, {
      verdict: 'FAIL',
      results: [{ name: 'review', kind: 'agent', status: 'fail', findings: [{ file: 'a.mjs' }] }],
    })
    lines.length = 0
    await runCli(['fix', '--run', 'r1', '--phase', '1', '--verdict', verdictPath, '--root', root], io)
    assert.equal(JSON.parse(lines.join('\n')).tasks[0].tier, 'mid')
  })
})

// Configuring a tier after init-run must reach plan.json too, or `fix` goes on escalating from
// the tier the run is no longer dispatching at.
test('workflow persists a tier configured after init-run', async () => {
  await withRepo(async ({ root, planPath, io }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    assert.equal((await readPlan(root, 'r1')).tasks.find((t) => t.id === 'T1').tier, 'mid')
    await writeFile(
      path.join(root, 'fleetmates.local.json'),
      JSON.stringify({ agents: { implementer: { tier: 'capable' } } }),
      'utf8',
    )
    assert.equal(await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root], io), 0)
    const task = (await readPlan(root, 'r1')).tasks.find((t) => t.id === 'T1')
    assert.equal(task.tier, 'capable')
    assert.equal(task.tierSource, 'configured')
    // A task from another phase is untouched by a phase-1 workflow run.
    assert.equal((await readPlan(root, 'r1')).tasks.find((t) => t.id === 'T2').tierSource, 'inferred')
  })
})

// Applying a configured tier and reverting one are the same guarantee from two sides: plan.json
// must name the tier the run is actually dispatching at, because that is the tier `fix`
// escalates from. Gated on `if (roleTier)` alone, a task stamped `configured` kept the stale
// tier forever once the operator removed the setting, and only re-running init-run cleared it.
test('removing the configured tier reverts plan.json to the inferred tier', async () => {
  await withRepo(async ({ root, planPath, io }) => {
    const localFile = path.join(root, 'fleetmates.local.json')
    await writeFile(localFile, JSON.stringify({ agents: { implementer: { tier: 'cheap' } } }), 'utf8')
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const configured = (await readPlan(root, 'r1')).tasks.find((t) => t.id === 'T1')
    assert.equal(configured.tier, 'cheap')
    assert.equal(configured.tierSource, 'configured')
    assert.equal(configured.inferredTier, 'mid')

    await rm(localFile)
    assert.equal(await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root], io), 0)
    const reverted = (await readPlan(root, 'r1')).tasks.find((t) => t.id === 'T1')
    assert.equal(reverted.tier, 'mid')
    assert.equal(reverted.tierSource, 'inferred')
  })
})

// And the revert reaches the decision that consumes it, not just the file.
test('a retry after the configured tier is removed escalates from the inferred tier', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    const localFile = path.join(root, 'fleetmates.local.json')
    await writeFile(localFile, JSON.stringify({ agents: { implementer: { tier: 'cheap' } } }), 'utf8')
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await rm(localFile)
    await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root], io)
    const verdictPath = await writeVerdict(root, {
      verdict: 'FAIL',
      results: [{ name: 'review', kind: 'agent', status: 'fail', findings: [{ file: 'a.mjs' }] }],
    })
    lines.length = 0
    await runCli(['fix', '--run', 'r1', '--phase', '1', '--verdict', verdictPath, '--root', root], io)
    // Escalated from the restored `mid`, not from the withdrawn `cheap`.
    assert.equal(JSON.parse(lines.join('\n')).tasks[0].tier, 'capable')
  })
})

// A declared tier is never re-tiered in either direction, so it has no inferredTier to revert
// to and must not acquire one.
test('a declared tier is untouched by configuring and then removing a role tier', async () => {
  await withRepo(async ({ root, io }) => {
    const planPath = path.join(root, 'declared.md')
    await writeFile(planPath, planWithModel('cheap'), 'utf8')
    const localFile = path.join(root, 'fleetmates.local.json')
    await writeFile(localFile, JSON.stringify({ agents: { implementer: { tier: 'capable' } } }), 'utf8')
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await rm(localFile)
    await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root], io)
    const task = (await readPlan(root, 'r1')).tasks.find((t) => t.id === 'T1')
    assert.equal(task.tier, 'cheap')
    assert.equal(task.tierSource, 'declared')
    assert.equal(task.inferredTier, undefined)
  })
})

test('digest renders terse when the local layer configures caveman', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await writeFile(path.join(root, 'fleetmates.local.json'), JSON.stringify({ caveman: 'full' }), 'utf8')
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    assert.equal(await runCli(['digest', '--run', 'r1', '--root', root], io), 0)
    assert.match(lines.join('\n'), /^r1 p1\/2 n2/)
  })
})
