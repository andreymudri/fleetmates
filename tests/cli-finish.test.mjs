import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, stat, writeFile, readFile } from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { runCli } from '../scripts/cli.mjs'
import {
  hasWorktree,
  withRepo,
  absorbIntoBase,
  landTasks,
  PLAN_WITH_DESTINATION_AND_FOG,
  readPlan,
  writeReviewOnlyManifest,
} from './cli-fixtures.mjs'

// The merge check already reports a bad link, but only once a phase is ready to gate — after
// every teammate has run. This answers the same question before the run starts, when the fix is
// a one-line manifest edit rather than a re-dispatch.
test('preview-check passes when every declared link target exists and is untracked', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await mkdir(path.join(root, 'node_modules'), { recursive: true })
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      preview: { link: ['node_modules'] },
      phases: { default: { checks: [] } },
    }), 'utf8')
    lines.length = 0
    const code = await runCli(['preview-check', '--root', root], io)
    assert.equal(code, 0)
    assert.match(lines.join('\n'), /node_modules/)
  })
})

test('preview-check names a declared link target that does not exist', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      preview: { link: ['.venv'] },
      phases: { default: { checks: [] } },
    }), 'utf8')
    lines.length = 0
    const code = await runCli(['preview-check', '--root', root], io)
    assert.equal(code, 1)
    assert.match(lines.join('\n'), /\.venv/)
  })
})

test('preview-check rejects an escaping entry with the same rule the merge check applies', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      preview: { link: ['../elsewhere'] },
      phases: { default: { checks: [] } },
    }), 'utf8')
    lines.length = 0
    const code = await runCli(['preview-check', '--root', root], io)
    assert.equal(code, 1)
    assert.match(lines.join('\n'), /escapes the repository/)
  })
})

// Linking a tracked path over the merged tree would shadow the merge result — the thing the
// preview exists to measure — so it is a failure here too, not a warning.
test('preview-check fails a link target the repository already tracks', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      preview: { link: ['scripts'] },
      phases: { default: { checks: [] } },
    }), 'utf8')
    await mkdir(path.join(root, 'scripts'), { recursive: true })
    await writeFile(path.join(root, 'scripts', 'x.mjs'), 'export const x = 1\n', 'utf8')
    // Committed, so it is genuinely tracked rather than merely present.
    const { execFileSync } = await import('node:child_process')
    execFileSync('git', ['add', 'scripts'], { cwd: root })
    execFileSync('git', ['commit', '--quiet', '-m', 'add scripts'], { cwd: root })
    lines.length = 0
    const code = await runCli(['preview-check', '--root', root], io)
    assert.equal(code, 1)
    assert.match(lines.join('\n'), /tracked/)
  })
})

test('preview-check says plainly when a manifest declares no links at all', async () => {
  await withRepo(async ({ root, io, lines }) => {
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [] } },
    }), 'utf8')
    lines.length = 0
    const code = await runCli(['preview-check', '--root', root], io)
    assert.equal(code, 0)
    assert.match(lines.join('\n'), /no preview\.link/i)
  })
})

test('plan-drift reports nothing when the working-tree plan matches the anchor', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(['plan-drift', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    assert.equal(code, 0)
    assert.match(lines.join('\n'), /no drift/i)
  })
})

// The plan is edited in the working tree and NOT committed — which is exactly the state the two
// real incidents were found in, and the state the gate's plan hash can only report as "changed".
test('plan-drift names the task and the fields that changed since the anchor', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const original = await readFile(planPath, 'utf8')
    await writeFile(planPath, original.replace('- Create: `a.mjs`', '- Create: `a.mjs`\n- Create: `late.mjs`'), 'utf8')
    lines.length = 0
    const code = await runCli(['plan-drift', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /T1/)
    assert.match(out, /late\.mjs/)
    // Not integrated, so the amendment still reaches the work: reported, exit 0.
    assert.match(out, /still effective/i)
    assert.equal(code, 0)
  })
})

// Drift against an already-integrated phase is the one that costs: exit 1, so a caller can
// branch on it the way it branches on the gate.
test('plan-drift exits 1 when the drift lands on an integrated phase', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    // Integrate phase 1 for real: T1's branch carries a file change and is merged into the run
    // branch, which is how deriveContext decides a phase is integrated.
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    const original = await readFile(planPath, 'utf8')
    await writeFile(planPath, original.replace('- Create: `a.mjs`', '- Create: `rewritten.mjs`'), 'utf8')
    lines.length = 0
    const code = await runCli(['plan-drift', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /too late/i)
    assert.match(out, /correct it in the dispatch/i)
    assert.equal(code, 1)
  })
})

// End-to-end, against a real repository: three phases, all three integrated, a manifest whose
// only checks are computed ones. Every verdict comes from git at the moment finish runs.
test('finish recomputes a verdict for every phase and passes when they all hold', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }, { name: 'ownership', kind: 'ownership' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    for (const [id, file] of [['T1', 'a.mjs'], ['T2', 'b.mjs']]) {
      g(['checkout', '--quiet', '-b', `fleetmates/r1/${id}`])
      await writeFile(path.join(root, file), 'export const x = 1\n', 'utf8')
      g(['add', file])
      g(['commit', '--quiet', '-m', `${id} work`])
      g(['checkout', '--quiet', 'run-branch'])
      g(['merge', '--no-ff', '--quiet', '-m', `integrate ${id}`, `fleetmates/r1/${id}`])
    }
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /phase 1/)
    assert.match(out, /phase 2/)
    assert.match(out, /recomputed/i)
    assert.equal(code, 0)
  })
})

// A phase whose checks were never computed must not read as finished. Exit 4 — "cannot verify",
// the code `complete` already uses — keeps it distinct from a phase that genuinely failed.
test('finish exits 4 when a phase carries a check nobody ran', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      lens: ['correctness'],
      phases: { default: { checks: [{ name: 'review', kind: 'agent', scope: 'phase', agent: 'tm-reviewer' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    await landTasks(g, root)
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /pending: review/)
    assert.match(out, /not a check that passed/)
    assert.equal(code, 4)
  })
})

// A branch that contributes nothing fails `fileset`, and finish must surface that per phase
// rather than only for whichever phase the gate happens to consider current.
test('finish exits 1 and names the phase whose computed check fails', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    // T1 does real work and lands. T2's branch is created off the base with nothing on it —
    // the stale-base shape: the ref exists, it is not on the run branch, and it contributes
    // nothing, so merging it would be a no-op.
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    g(['branch', 'fleetmates/r1/T2', 'main'])
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    assert.match(lines.join('\n'), /failing check: 2/)
    assert.equal(code, 1)
  })
})

// --- finish reports the plan's destination and open fog alongside the verdict ---------------
//
// Task 6: `finish` reads `plan.json` after printing the run summary and prints
// `renderPlanNotes`'s output when it is non-empty. This is reporting only: the checks in these
// tests never run (an `agent` check `finish` cannot execute), so every case here exits 4 — the
// point is what gets printed, not the verdict, and a later test pins that the verdict itself
// never moves because notes are present or absent.

test('finish prints the destination and open fog entries when plan.json carries them', async () => {
  await withRepo(async ({ root, io, lines, git: g }) => {
    const planPath = path.join(root, 'foggy-plan.md')
    // `finish` reads the plan via `git show <anchor>:<path>`, and the anchor is
    // merge-base(main, run-branch): the plan must be committed on main, not on the run branch,
    // or the anchor lookup cannot find it. run-branch has not diverged from main yet, so a
    // fast-forward merge brings the new commit onto both.
    g(['checkout', '--quiet', 'main'])
    await writeFile(planPath, PLAN_WITH_DESTINATION_AND_FOG, 'utf8')
    g(['add', '.'])
    g(['commit', '--quiet', '-m', 'add foggy plan'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', 'main'])
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      lens: ['correctness'],
      phases: { default: { checks: [{ name: 'review', kind: 'agent', scope: 'phase', agent: 'tm-reviewer' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    await landTasks(g, root, { tasks: [['T1', 'a.mjs']] })
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'foggy-plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /Destination: "The gate answers PASS or FAIL from git alone\."/)
    assert.match(out, /Not yet specified \(1 open\):/)
    assert.match(out, /Where does a resolved fog entry go once someone decides it\?/)
    // ORDER, not just presence. Every assertion here uses `lines.join('\n')` with `match`, so
    // nothing constrained where the notes landed: relocating the whole block above
    // `renderRunSummary` left the suite green, and the fog then printed ahead of the verdict
    // table. The step this test covers says the notes come AFTER the run summary, so that is
    // what has to be asserted rather than implied.
    const summaryAt = out.indexOf('run r1 —')
    const notesAt = out.indexOf('Destination: "The gate answers')
    assert.ok(summaryAt !== -1, 'fixture must produce a run summary header')
    assert.ok(notesAt > summaryAt, `plan notes must follow the run summary; got summary@${summaryAt}, notes@${notesAt}`)
    assert.equal(code, 4)
  })
})

test('finish prints nothing extra when plan.json carries no destination or fog', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      lens: ['correctness'],
      phases: { default: { checks: [{ name: 'review', kind: 'agent', scope: 'phase', agent: 'tm-reviewer' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    await landTasks(g, root)
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.doesNotMatch(out, /Destination:/)
    assert.doesNotMatch(out, /Not yet specified/)
    // "nothing extra" has to mean NOTHING, not merely "no notes heading". `renderPlanNotes`
    // returns '' for a plan with neither section — the common case — and the two doesNotMatch
    // assertions above are equally satisfied when `finish` emits a stray empty line, which is
    // exactly what dropping the `if (notes)` guard in cli.mjs does. Asserting no captured line
    // is empty is what makes this test able to fail for the behaviour it is named after.
    assert.ok(
      lines.every((line) => line !== ''),
      `finish emitted an empty line: ${JSON.stringify(lines)}`,
    )
    assert.equal(code, 4)
  })
})

// A `plan.json` that fails to parse at all. `readState` throws on unparseable JSON — the read
// itself, not just the render, has to be inside the swallowing try or this crashes `finish`
// instead of reporting its verdict.
test('finish swallows an unparseable plan.json and still reports the verdict unchanged', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      lens: ['correctness'],
      phases: { default: { checks: [{ name: 'review', kind: 'agent', scope: 'phase', agent: 'tm-reviewer' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    await landTasks(g, root)
    await writeFile(path.join(root, '.fleetmates', 'r1', 'plan.json'), '{ not valid json', 'utf8')
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.doesNotMatch(out, /Destination:/)
    assert.doesNotMatch(out, /Not yet specified/)
    assert.match(out, /pending: review/)
    assert.equal(code, 4)
  })
})

// A `plan.json` that parses but is the wrong shape. `renderPlanNotes` now defends its own input
// shape, so a `notYetSpecified` of `[null]` no longer throws reading `entry.text` off it — it
// yields nothing readable, and the block is omitted rather than printed as a bare "(0 open)"
// heading. Either way the verdict report is unperturbed, which is what this test is for. The
// render stays inside the swallowing try regardless: the read above it still throws on
// unparseable JSON, and a function that must never crash the verdict report is not one to leave
// a refactor away from doing so.
test('finish swallows a wrong-shaped plan.json and still reports the verdict unchanged', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      lens: ['correctness'],
      phases: { default: { checks: [{ name: 'review', kind: 'agent', scope: 'phase', agent: 'tm-reviewer' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    await landTasks(g, root)
    const plan = await readPlan(root, 'r1')
    plan.notYetSpecified = [null]
    await writeFile(path.join(root, '.fleetmates', 'r1', 'plan.json'), JSON.stringify(plan), 'utf8')
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.doesNotMatch(out, /Not yet specified/)
    assert.match(out, /pending: review/)
    assert.equal(code, 4)
  })
})

// Step 4: the exit code `finish` returns must not depend on whether plan notes were printed.
// Same manifest in both branches, so the only variable is the plan. NOTE the manifest below
// declares a `fileset` check, which `finish` DOES run — and its passing is exactly what makes
// both arms exit 0. This comment used to call it a "never-run check", contradicting both the
// section preamble above (which says every case there exits 4) and the assertions below (which
// expect 0). Swapping in the section's actual never-run agent check makes this test fail with
// `actual: 4, expected: 0`, so a maintainer "restoring" it on the strength of the old wording
// would turn this into a comparison of two 4s that no longer exercises `summary.complete`.
test('finish returns the identical exit code with and without plan notes present', async () => {
  const runOnce = async (planText) => {
    let code
    await withRepo(async ({ root, io, git: g }) => {
      const planPath = path.join(root, 'a-plan.md')
      // See the comment in the destination/fog test above: the plan must be committed on
      // main (the base branch `finish` anchors against), then fast-forwarded onto run-branch.
      g(['checkout', '--quiet', 'main'])
      await writeFile(planPath, planText, 'utf8')
      g(['add', '.'])
      g(['commit', '--quiet', '-m', 'add plan'])
      g(['checkout', '--quiet', 'run-branch'])
      g(['merge', '--quiet', 'main'])
      await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
      await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
        phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
      }), 'utf8')
      g(['add', 'fleetmates.gate.json'])
      g(['commit', '--quiet', '-m', 'manifest'])
      absorbIntoBase(g)
      g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
      await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
      g(['add', 'a.mjs'])
      g(['commit', '--quiet', '-m', 'T1 work'])
      g(['checkout', '--quiet', 'run-branch'])
      g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
      code = await runCli(['finish', '--run', 'r1', '--plan', 'a-plan.md', '--base', 'main', '--root', root], io)
    })
    return code
  }

  const withNotes = await runOnce(PLAN_WITH_DESTINATION_AND_FOG)
  const withoutNotes = await runOnce(`### Task 1: A

**Files:**
- Create: \`a.mjs\`
`)
  assert.equal(withNotes, 0)
  assert.equal(withoutNotes, 0)
  assert.equal(withNotes, withoutNotes)
})

// --- --enforcement-only: the cheap verdict, and what it must never hide ----------------------
//
// `finish` and `prune-run` recompute every phase, and the `command` checks are what makes that
// cost a full test suite per phase. The flag drops them — but a verdict that hides which checks
// did not run is worse than a slow one, so each one must come back as a reported `skip`.
test('finish --enforcement-only skips command checks and reports them as skipped', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [
        { name: 'test', kind: 'command', run: 'node -e "process.exit(1)"' },
        { name: 'fileset', kind: 'fileset' },
      ] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only'], io)
    const out = lines.join('\n')
    // The command check would FAIL if it ran; it must be skipped, and said to be skipped.
    assert.match(out, /skipped: test/)
    assert.doesNotMatch(out, /failed: test/)
  })
})

// The complement: without the flag the command check really does run, so the fail it produces
// must still be reported. A flag that silently skipped them always would be the bug it prevents.
test('finish without --enforcement-only still runs the command checks and reports their failure', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'test', kind: 'command', run: 'node -e "process.exit(1)"' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /failed: test/)
    assert.doesNotMatch(out, /skipped: test/)
    assert.equal(code, 1)
  })
})

// An operator about to wait minutes for three test suites should be told that is what is
// happening, and that a cheaper answer exists — not left watching a silent process.
test('finish names how many command checks it is about to run', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'test', kind: 'command', run: 'node -e ""' }, { name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /running 2 command checks across 2 phases/)
    // The manifest declares `fileset`, so the cheaper route genuinely exists here.
    assert.match(out, /pass --enforcement-only/)
  })
})

// A manifest with command checks and no enforcement check used to be the barren shape the flag
// refused, so the announcement withheld the recommendation there. `checksForPhase` now injects
// `fileset` and `ownership` into every phase, so that shape is gone and the flag is always worth
// naming.
test('finish recommends --enforcement-only even on a manifest that declares no enforcement check', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'test', kind: 'command', run: 'node -e ""' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /running 2 command checks across 2 phases/)
    assert.match(out, /pass --enforcement-only/)
    assert.ok(lines.includes('finish: injected fileset, ownership — the manifest does not declare them'), out)
  })
})

// `--base` is spliced into `refs/heads/<value>`, so a value that is not a LOCAL branch name
// reaches git as a ref that cannot exist. Measured on run `purgefix`:
// `--base origin/fix/pass6-findings` exited 4 with git's own
// `fatal: Needed a single revision`, which names neither the flag nor the shape it wanted — an
// operator reaching for a remote-tracking ref or a sha gets a plumbing error and no way forward.
// Both spellings are checked because they are the two an operator actually reaches for.
for (const [label, base] of [['a remote-tracking ref', 'origin/main'], ['a raw sha', 'HEAD~0']]) {
  test(`prune-run refuses ${label} as --base by naming the shape it takes`, async () => {
    await withRepo(async ({ root, planPath, io, lines, git: g }) => {
      await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
      // A manifest, or the missing-gate refusal fires first and this measures that instead.
      await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
        phases: { default: { checks: [{ name: 'test', kind: 'command', run: 'node -e ""' }] } },
      }), 'utf8')
      g(['add', 'fleetmates.gate.json'])
      g(['commit', '--quiet', '-m', 'manifest'])
      lines.length = 0
      const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', base, '--root', root], io)
      const out = lines.join('\n')
      assert.notEqual(code, 0, out)
      assert.doesNotMatch(out, /Needed a single revision/, 'git’s plumbing error reached the operator unexplained')
      assert.match(out, /--base/, out)
      assert.match(out, /local branch/i, out)
    })
  })
}

// The refusal an operator meets after the run is INTEGRATED, which is exactly when they reach
// for `prune-run`. The run branch is derived from HEAD, so once the run is merged and the
// operator is back on `master` there is nothing left to derive and both names come out the same.
// Measured on runs `purge` and `purgefix`.
//
// What the message used to do with that: say "before running the gate" — naming a command the
// operator did not run — and offer `--base`, which cannot help, because the problem is the RUN
// branch and not the base. Neither half told them the run was simply past the point where this
// command can decide anything.
test('the same-branch refusal names the integrated case and not the gate', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'test', kind: 'command', run: 'node -e ""' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    // `withRepo` leaves HEAD on `run-branch`, so naming that as the base is the shape an
    // integrated run presents — the run branch and the base resolving to one name — without
    // needing a merge to stage it.
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'run-branch', '--root', root], io)
    const out = lines.join('\n')
    assert.notEqual(code, 0, out)
    assert.doesNotMatch(out, /running the gate/, 'the refusal names a command the operator did not run')
    assert.match(out, /integrated/i, 'the refusal does not name the state that most often produces it')
    assert.match(out, /derived from HEAD/i, 'the refusal does not say where the run branch name came from')
  })
})

test('prune-run recommends --enforcement-only even on a manifest that declares no enforcement check', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'test', kind: 'command', run: 'node -e ""' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /running 2 command checks across 2 phases/)
    assert.match(out, /pass --enforcement-only/)
    assert.ok(lines.includes('prune-run: injected fileset, ownership — the manifest does not declare them'), out)
  })
})

// The count and the phase span are the whole point of the line: a bare "command check" substring
// is also printed by `running 0 command checks across 0 phases`, which would say nothing while
// real checks ran for minutes. Asserted the same way its `finish` sibling above is.
test('prune-run names how many command checks it is about to run when they are not skipped', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'test', kind: 'command', run: 'node -e ""' }, { name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    assert.match(lines.join('\n'), /running 2 command checks across 2 phases/)
    // `fileset` is declared, so the flag would be accepted and is worth recommending.
    assert.match(lines.join('\n'), /pass --enforcement-only/)
  })
})

// --- what --enforcement-only must never buy --------------------------------------------------
//
// The flag trades coverage for time, and the trade is only honest while something was actually
// enforced. A phase whose manifest declared no enforcement check used to have nothing left to run
// once the command checks were dropped, and the synthesised skips satisfied `aggregateVerdict`'s
// fail-closed "at least one check ran" clause, so a phase that verified NOTHING read PASS. The
// flag refused that shape. `checksForPhase` now injects `fileset` and `ownership`, so the shape is
// gone: the same manifest now answers with the injected checks, which here fail on tasks that
// never landed — never "ready to land".
test('finish --enforcement-only on a manifest declaring no enforcement check runs the injected checks', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'test', kind: 'command', run: 'node -e "process.exit(1)"' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only'], io)
    const out = lines.join('\n')
    assert.equal(code, 1, out)
    assert.match(out, /phase 1\s+FAIL\s+failed: fileset/)
    assert.match(out, /skipped: test/)
    assert.doesNotMatch(out, /ready to land/)
  })
})

test('prune-run --enforcement-only on a manifest declaring no enforcement check prunes nothing on the injected FAIL', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'test', kind: 'command', run: 'node -e "process.exit(1)"' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only', '--yes'], io)
    const out = lines.join('\n')
    assert.equal(code, 0, out)
    assert.match(out, /nothing to prune/)
  })
})

// Per phase, not per manifest: a manifest whose phase 2 block declares no enforcement check still
// gets them injected for phase 2, so phase 2 cannot read PASS on nothing but its own skips.
test('--enforcement-only answers for a phase whose own block declares no enforcement check', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: {
        1: { checks: [{ name: 'test', kind: 'command', run: 'node -e ""' }, { name: 'fileset', kind: 'fileset' }] },
        2: { checks: [{ name: 'test', kind: 'command', run: 'node -e ""' }] },
      },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only'], io)
    const out = lines.join('\n')
    assert.equal(code, 1, out)
    assert.match(out, /phase 2\s+FAIL\s+failed: fileset/)
    assert.doesNotMatch(out, /ready to land/)
  })
})

// `MANIFEST_ENFORCED_KINDS` decides which manifests the flag can answer for, and membership was
// unpinned in both directions. Narrowed to `fileset` alone, an ownership-only manifest is wrongly
// REFUSED — the flag would report nothing for a phase it can perfectly well report on.
test('--enforcement-only accepts an ownership-only manifest and runs the ownership check', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [
        { name: 'test', kind: 'command', run: 'node -e "process.exit(1)"' },
        { name: 'ownership', kind: 'ownership' },
      ] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    // A commit written straight onto the run branch, on no task branch: the unexplained commit
    // `ownership` exists to catch. Its failure below is the positive evidence that the check ran.
    await writeFile(path.join(root, 'stray.mjs'), 'export const s = 1\n', 'utf8')
    g(['add', 'stray.mjs'])
    g(['commit', '--quiet', '-m', 'direct write'])
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only'], io)
    const out = lines.join('\n')
    assert.doesNotMatch(out, /cannot answer/)
    assert.match(out, /skipped: test/)
    assert.match(out, /failed: ownership/)
    assert.doesNotMatch(out, /skipped: ownership/)
    assert.equal(code, 1)
  })
})

// --- a manifest entry the gate cannot understand, on the paths that filter the list -----------
//
// `gate-runner` reports a malformed entry by its POSITION, because such an entry usually has no
// name and the position is all the operator has to find it by. `--enforcement-only` filters the
// command checks out before the list is handed over, so a position recounted after that filter
// names a different entry than the message tells the operator to fix — and that filtered path is
// the one `complete --enforcement-only`, `finish` and `prune-run` all take.
test('--enforcement-only reports a malformed entry by its position in the manifest, not after the filter', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [
        { name: 'test', kind: 'command', run: 'node -e ""' },
        { name: 'lint', kind: 'command', run: 'node -e ""' },
        // Malformed, and third. After the command checks are filtered out it is FIRST.
        { kind: ['fileset'], optional: true },
        { name: 'fileset', kind: 'fileset' },
      ] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only'], io)
    const out = lines.join('\n')
    assert.equal(code, 1, out)
    assert.match(out, /entry #2 in this phase's check list/)
    // #0 is `test`, a perfectly good command check the operator would be sent to edit instead.
    assert.doesNotMatch(out, /entry #0 in this phase's check list/)
  })
})

// A `null` entry is JSON's own spelling of a slip in a hand-written manifest, and `runChecks`
// diagnoses it. It never got there: cli.mjs dereferenced the raw entry first, so the command died
// with a TypeError and recorded no verdict at all. One test per path below, because the three
// crash at three different lines — `gate` on `c.name` in `validateSuppliedResults`,
// `gate --no-fleet` on `c.kind` in the solo filter, `--enforcement-only` on `c.kind` in
// `enforcementOnlyRefusal`. `validateGate` checks only that `checks` is an array, never what is in
// it, so nothing upstream stops any of them.
test('a null manifest entry is diagnosed rather than crashing the gate', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [null, { name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    const code = await runCli(['gate', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    // A verdict, not a stack trace — and a FAIL, because a manifest this gate cannot understand
    // is a configuration fault and must not be capable of passing.
    assert.equal(code, 1, out)
    assert.match(out, /"verdict": "FAIL"/)
    assert.match(out, /entry #0 in this phase's check list/)
  })
})

test('a null manifest entry is diagnosed on the --no-fleet gate path', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'noop', kind: 'command', run: 'node -e ""' }, null] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    const code = await runCli(['gate', '--run', 'r1', '--plan', 'plan.md', '--no-fleet', '--root', root], io)
    const out = lines.join('\n')
    assert.equal(code, 1, out)
    assert.match(out, /entry #1 in this phase's check list/)
  })
})

// `--enforcement-only` is not the only filter between the manifest and `runChecks`: `--no-fleet`
// drops the enforcement checks, which renumbers everything after them the same way. The manifest
// here puts the malformed entry at position 2 behind a `fileset` the solo filter removes, so a
// recounted index reports 1 — the `noop` command check, which is fine and which the message would
// send the operator to edit.
test('the --no-fleet filter does not renumber the entry the diagnosis names', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [
        { name: 'fileset', kind: 'fileset' },
        { name: 'noop', kind: 'command', run: 'node -e ""' },
        null,
      ] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    const code = await runCli(['gate', '--run', 'r1', '--plan', 'plan.md', '--no-fleet', '--root', root], io)
    const out = lines.join('\n')
    assert.equal(code, 1, out)
    assert.match(out, /entry #2 in this phase's check list/)
    assert.doesNotMatch(out, /entry #1 in this phase's check list/)
  })
})

test('a null manifest entry is diagnosed on the --enforcement-only path', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [
        { name: 'test', kind: 'command', run: 'node -e ""' },
        null,
        { name: 'fileset', kind: 'fileset' },
      ] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only'], io)
    const out = lines.join('\n')
    assert.equal(code, 1, out)
    assert.match(out, /entry #1 in this phase's check list/)
  })
})

// `merge` is enforced but the gate COMPUTES it, so a manifest entry claiming that kind finds no
// runner and lands as a blocking pending. It never counted as declared enforcement, and now it does
// not need to: `fileset` and `ownership` are injected beside it.
test('--enforcement-only on a manifest whose only enforced kind is the computed merge check still runs fileset and ownership', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [
        { name: 'test', kind: 'command', run: 'node -e ""' },
        { name: 'merge', kind: 'merge' },
      ] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only'], io)
    const out = lines.join('\n')
    assert.notEqual(code, 0, out)
    assert.match(out, /failed: fileset/)
    assert.doesNotMatch(out, /ready to land/)
  })
})

// The line exists to explain a wait. With nothing to wait for it explained nothing and gave
// advice that contradicts the very next thing the caller would hit: "pass --enforcement-only" on
// a manifest with no enforcement check is refused with exit 2.
test('finish says nothing about command checks when the manifest declares none', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeReviewOnlyManifest(root)
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.doesNotMatch(out, /command check/)
    assert.doesNotMatch(out, /pass --enforcement-only/)
  })
})

test('prune-run says nothing about command checks when the manifest declares none', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeReviewOnlyManifest(root)
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    assert.doesNotMatch(lines.join('\n'), /command check/)
  })
})

// The invariant the comment above `runPhaseChecks` claims and nothing pinned: `--enforcement-only`
// drops `command` checks and NOTHING ELSE. Widening that filter to also drop `fileset`/`ownership`
// leaves the flag reporting PASS for a phase whose enforcement was never run — the same hole as
// above, reached by a one-line edit. `fileset` genuinely fails for phase 2 here (T2's branch
// carries nothing), so its running is observable as a failure, not merely as an absence.
test('--enforcement-only still runs the enforcement checks it exists to report', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [
        { name: 'test', kind: 'command', run: 'node -e "process.exit(1)"' },
        { name: 'fileset', kind: 'fileset' },
        { name: 'ownership', kind: 'ownership' },
      ] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    g(['branch', 'fleetmates/r1/T2', 'main'])
    lines.length = 0
    const code = await runCli(['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only'], io)
    const out = lines.join('\n')
    // The command check was dropped, as asked.
    assert.match(out, /skipped: test/)
    // The enforcement checks were NOT: fileset ran and failed for the phase it should fail for.
    assert.match(out, /failed: fileset/)
    assert.doesNotMatch(out, /skipped: fileset/)
    assert.doesNotMatch(out, /skipped: ownership/)
    // A failing enforcement check still blocks under this flag; it is not an advisory mode.
    assert.equal(code, 1)
  })
})

// A cheap verdict may be enough to REPORT. It is never enough to DELETE. `prune-run --yes` runs
// `git worktree remove --force`, which discards a teammate's uncommitted work and takes with it
// the worktree a retry needs to resume — so a phase whose PASS rests on checks nobody ran must
// stay out of the prune plan however the caller asked.
test('prune-run --enforcement-only --yes will not remove a worktree on a verdict resting on skipped checks', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [
        { name: 'test', kind: 'command', run: 'node -e "process.exit(1)"' },
        { name: 'fileset', kind: 'fileset' },
      ] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    // A descriptive name rather than `a1`; the lookup itself is anchored on the worktree's own
    // path segment (see `hasWorktree`), so neither spelling can be matched by a sha.
    const wtPath = path.join(root, '.claude', 'worktrees', 'keep-me-t1')
    g(['worktree', 'add', '--quiet', wtPath, 'fleetmates/r1/T1'])
    lines.length = 0
    const code = await runCli(
      ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only', '--yes'],
      io,
    )
    assert.equal(code, 0)
    assert.match(lines.join('\n'), /phase 1: skipped: test/)
    assert.match(lines.join('\n'), /not prunable/)
    // The worktree, and whatever uncommitted work is in it, is still there.
    assert.equal(hasWorktree(root, 'keep-me-t1'), true)
    await stat(wtPath)
  })
})

// A SUPPLIED `skip` is a different act from a skip this flag synthesised. `skip` is one of the
// three statuses `--results` may carry, and supplying one is a caller stating they know that
// check did not run and accepting it — evidence, deliberately given. Refusing to prune on it
// left no remedy that exists: the caller never passed `--enforcement-only`, so the advice to
// re-run without it is unfollowable, and the only way forward would be rewriting the supplied
// `skip` as a `pass`, which is falsifying the very evidence the flag exists to carry honestly.
test('prune-run prunes a phase whose skip was supplied by the caller rather than synthesised', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      lens: ['correctness'],
      phases: { default: { checks: [
        { name: 'fileset', kind: 'fileset' },
        { name: 'review', kind: 'agent', scope: 'phase', agent: 'tm-reviewer' },
      ] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    const wtPath = path.join(root, '.claude', 'worktrees', 'supplied-skip-t1')
    g(['worktree', 'add', '--quiet', wtPath, 'fleetmates/r1/T1'])
    // Under the ignored state directory: an untracked file at the root dirties the main worktree,
    // which the injected `ownership` check reports.
    const results = path.join(root, '.fleetmates', 'r.json')
    await writeFile(results, JSON.stringify({
      phases: { 1: { results: [{ name: 'review', status: 'skip' }] } },
    }), 'utf8')
    lines.length = 0
    const code = await runCli(
      ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes', '--results', results],
      io,
    )
    assert.equal(code, 0)
    // Still reported as skipped — that rule is unconditional.
    assert.match(lines.join('\n'), /phase 1: skipped: review/)
    // But it does not block the prune, and nothing tells the caller to drop a flag they never
    // passed.
    assert.doesNotMatch(lines.join('\n'), /not prunable/)
    assert.doesNotMatch(lines.join('\n'), /without --enforcement-only/)
    assert.equal(hasWorktree(root, 'supplied-skip-t1'), false)
  })
})

// The same phase, same manifest, WITHOUT the flag: the command check runs, fails, and the phase
// is not prunable for that reason. This is the control — it shows the test above is about the
// skipped checks and not about the phase being unprunable anyway.
test('prune-run without --enforcement-only prunes the phase whose checks all actually ran', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [
        { name: 'test', kind: 'command', run: 'node -e ""' },
        { name: 'fileset', kind: 'fileset' },
      ] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    const wtPath = path.join(root, '.claude', 'worktrees', 'prune-me-t1')
    g(['worktree', 'add', '--quiet', wtPath, 'fleetmates/r1/T1'])
    lines.length = 0
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(code, 0)
    assert.equal(hasWorktree(root, 'prune-me-t1'), false)
  })
})

// prune-run reports a verdict only as a phase's presence in the prune plan, so a skipped check
// would otherwise leave no trace in its output at all.
test('prune-run --enforcement-only reports the command checks it skipped and does not announce a run', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [
        { name: 'test', kind: 'command', run: 'node -e "process.exit(1)"' },
        { name: 'fileset', kind: 'fileset' },
      ] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    lines.length = 0
    await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only'], io)
    const out = lines.join('\n')
    assert.match(out, /phase 1: skipped: test/)
    assert.doesNotMatch(out, /running \d+ command check/)
  })
})

// `--enforcement-only` is a switch: present or absent. Written with a value it reads to a human
// as a setting, and every consumer here tests only for presence, so a value is refused.
test('--enforcement-only refuses a value rather than reading it as a setting', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(
      ['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--enforcement-only', 'false'],
      io,
    )
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /--enforcement-only` takes no value/)
  })
})

// Destructive, so it reports and stops unless told otherwise. A caller that runs it to see what
// would happen must not lose a worktree for asking.
test('prune-run is a dry run by default and removes nothing', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    const wtPath = path.join(root, '.claude', 'worktrees', 'a1')
    g(['worktree', 'add', '--quiet', wtPath, 'fleetmates/r1/T1'])
    lines.length = 0
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    assert.equal(code, 0)
    assert.match(lines.join('\n'), /dry run/i)
    // Still there: nothing was removed.
    assert.equal(hasWorktree(root, 'a1'), true)
  })
})

test('prune-run with --yes removes this run’s worktree once its phase passes', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    const wtPath = path.join(root, '.claude', 'worktrees', 'a1')
    g(['worktree', 'add', '--quiet', wtPath, 'fleetmates/r1/T1'])
    lines.length = 0
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(code, 0)
    assert.equal(hasWorktree(root, 'a1'), false)
  })
})
