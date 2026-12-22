import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runCli, runBranchDisagreement } from '../scripts/cli.mjs'
import {
  git,
  hasWorktree,
  hasBranch,
  withRepo,
  readStatus,
  writeEnforcementManifest,
  PLAN_WITH_SECTIONS,
  stagePrunableRun,
  commitManifestOnBase,
  readPlan,
  runTip,
} from './cli-fixtures.mjs'

// A command check that runs WHILE `prune-run` is deciding. This is the only way to stage a
// mid-run mutation of the refs the deletion rests on, and it is not a contrived one: `prune-run`
// derives its context once, then runs every phase's checks — arbitrary shell commands, bounded at
// fifteen minutes each by default and announced by this very command as the slow part — and only
// then removes anything. Anything a check does to the repository lands in that gap.
//
// THE COMMAND RUNS TWICE, once per phase, and the two invocations are not alike. Only the FIRST
// matters: phase 1 has T1's branch, so its checks run inside a MERGE PREVIEW worktree, and its
// exit status is what decides whether phase 1 passes and T1's worktree is prunable. Phase 2 has
// no `fleetmates/r1/T2` branch, so there is nothing to preview and its checks run at the
// repository root — and phase 2 has no passing gate either way, so the second invocation's exit
// status changes nothing. It is not always 0: `git tag run-branch …` a second time is
// `fatal: tag 'run-branch' already exists` and exit 128 (measured), while `git update-ref` to the
// same value simply succeeds again. Neither is a failure of the fixture.
//
// The line is a bare `git …` rather than a script file because of that first invocation, and it
// is not cosmetic. A check running inside the preview has its cwd there, not at the repository
// root, so a `node scratch.mjs` written next to the manifest is simply not there — the first
// attempt at this fixture failed phase 1 with "Cannot find module" and pruned nothing, which
// reads exactly like correct behaviour. A linked worktree shares one ref store with the main one,
// so `git update-ref` or `git tag` run from the preview lands on the same refs this command is
// about to read, with no path to quote and nothing platform-specific in it.
//
// The manifest is written and NOT committed: the sha the command needs only exists after
// `stagePrunableRun` has built the history, and a commit here would move the very tip the caller
// just measured. Only an `ownership` check would notice the dirty file, and this manifest
// declares none.
async function stageMidRunCheck({ root, git: g }, run) {
  await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
    phases: {
      default: {
        checks: [
          { name: 'fileset', kind: 'fileset' },
          // Declared ahead of `midrun` rather than left to injection, which appends it last: the
          // command moves the checked-out run branch, which leaves the main worktree dirty for
          // any ownership check that runs after it. What this helper pins is the prune proof.
          { name: 'ownership', kind: 'ownership' },
          { name: 'midrun', kind: 'command', run },
        ],
      },
    },
  }), 'utf8')
  commitManifestOnBase(g)
}

// `ctx.runSha` is captured by `derive` before any check runs. Proving containment against that
// snapshot is proving something about a branch that may no longer be where it was — and the
// consequence is a `-D`. Staged with a check that moves the run branch BACKWARD, past the merge
// that carried T1: `git update-ref` is used rather than `git branch -f`, which git refuses for a
// checked-out branch.
test('prune-run --yes proves containment against the run branch as it stands, not as it stood when the run was derived', async () => {
  await withRepo(async (ctx) => {
    const { root, io, lines, git: g } = ctx
    await stagePrunableRun(ctx)
    // The first parent of the integration merge: the run branch immediately before T1 landed.
    const preMerge = g(['rev-parse', 'run-branch~1']).trim()
    const tip = g(['rev-parse', 'refs/heads/fleetmates/r1/T1']).trim()
    await stageMidRunCheck(ctx, `git update-ref refs/heads/run-branch ${preMerge}`)
    lines.length = 0
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(code, 0)
    assert.equal(g(['rev-parse', 'refs/heads/run-branch']).trim(), preMerge, 'the check really did move the run branch')
    // The worktree still goes; it is the branch that must survive, because the run branch as it
    // now stands reaches none of its commits.
    assert.equal(hasWorktree(root, 'a1'), false)
    assert.equal(hasBranch(root, 'fleetmates/r1/T1'), true)
    // BOTH shas on the reason line, pinned to the values they claim rather than to their shape.
    //
    // The mutation this half actually catches is the NARROW one: leave the proof reading the
    // fresh sha and print `ctx.runSha` on this line alone. That is behaviourally invisible — the
    // branch still survives, the exit code is still 0 — and the line then names the pre-move
    // integration merge, which a `\([0-9a-f]{40}\)` pattern accepts without complaint. The
    // wholesale revert of the proof to `ctx.runSha` does NOT reach here: `isAncestor` is then
    // true, the branch is deleted, this line never prints at all, and the test has already failed
    // three assertions earlier on `hasBranch`. Both mutations were run; only the narrow one is
    // evidence about this regex, and the comment names that one.
    assert.match(
      lines.join('\n'),
      new RegExp(`left fleetmates/r1/T1 in place: refs/heads/fleetmates/r1/T1 \\(${tip}\\) is not an ancestor of run-branch \\(${preMerge}\\)`),
    )
    assert.doesNotMatch(lines.join('\n'), /deleted fleetmates\/r1\/T1/)
  })
})

// The same gap, used for the other half of the pair: not moving the run branch but SHADOWING it.
// A tag planted after `derive` has read the branch name makes a bare `run-branch` resolve to the
// attacker's commit, so an ancestry question asked on the name — rather than on the sha
// `refs/heads/run-branch` holds — is answered by the tag.
test('prune-run --yes is not fooled by a tag on the run branch planted while the run is in flight', async () => {
  await withRepo(async (ctx) => {
    const { root, io, lines, git: g } = ctx
    await stagePrunableRun(ctx, { merged: false })
    // The tag points at T1's own unmerged tip, which trivially contains itself.
    const tip = g(['rev-parse', 'refs/heads/fleetmates/r1/T1']).trim()
    await stageMidRunCheck(ctx, `git tag run-branch ${tip}`)
    lines.length = 0
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(code, 0)
    assert.equal(g(['rev-parse', 'refs/tags/run-branch']).trim(), tip, 'the check really did plant the tag')
    // The worktree really was pruned, so the deletion arm really was reached — without this the
    // assertions below would also hold on a run that pruned nothing at all.
    assert.equal(hasWorktree(root, 'a1'), false)
    assert.equal(hasBranch(root, 'fleetmates/r1/T1'), true)
    assert.match(lines.join('\n'), /left fleetmates\/r1\/T1 in place/)
    assert.doesNotMatch(lines.join('\n'), /deleted fleetmates\/r1\/T1/)
  })
})

// HEAD POINTED OUTSIDE refs/heads/, which git allows. `git symbolic-ref HEAD <ref>` refuses only
// targets outside `refs/` entirely — `refs/tags/x` and `refs/mine/anything` are accepted, exit 0.
// The strip that turns the ref into a name is anchored at `refs/heads/`, so on these it is a
// no-op and the "branch name" becomes the whole ref string; `deriveContext` then resolves
// `refs/heads/refs/tags/x`, which any teammate can create.
//
// This is staged with the run branch CARRYING A ROGUE COMMIT and the planted ref parked at the
// tip as it stood before that commit, because the damage is an enforcement flip rather than a
// crash: measured on the revision before this guard, ownership went from FAIL (naming the rogue
// commit) to PASS, with HEAD at the real rogue tip, the tree clean and nothing detached.
for (const target of ['refs/tags/x', 'refs/mine/run-branch']) {
  test(`gate refuses when HEAD points at ${target} instead of a branch`, async () => {
    await withRepo(async (ctx) => {
      const { root, io, lines, git: g } = ctx
      await writeEnforcementManifest(root)
      g(['add', '.'])
      g(['commit', '--quiet', '-m', 'manifest'])
      g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
      await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
      g(['add', 'a.mjs'])
      g(['commit', '--quiet', '-m', 'T1 work'])
      g(['checkout', '--quiet', 'run-branch'])
      g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
      const clean = g(['rev-parse', 'HEAD']).trim()
      // A rogue commit written straight onto the run branch — exactly what ownership exists to
      // catch, and what the plant is designed to hide.
      await writeFile(path.join(root, 'rogue.mjs'), 'export const rogue = 1\n', 'utf8')
      g(['add', 'rogue.mjs'])
      g(['commit', '--quiet', '-m', 'rogue direct commit'])
      const rogue = g(['rev-parse', 'HEAD']).trim()
      // THE PLANT. HEAD keeps the real sha, so nothing looks wrong from the working tree.
      g(['update-ref', target, rogue])
      g(['symbolic-ref', 'HEAD', target])
      g(['update-ref', `refs/heads/${target}`, clean])
      assert.equal(g(['symbolic-ref', '--quiet', 'HEAD']).trim(), target, 'the plant really did repoint HEAD')
      assert.equal(g(['rev-parse', 'HEAD']).trim(), rogue, 'HEAD still sits at the real run tip')
      assert.equal(g(['status', '--porcelain']).trim(), '', 'the working tree is clean, so nothing else flags this')
      lines.length = 0
      const code = await runCli(['gate', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
      // REFUSED, and refused by name. A non-zero exit alone is not enough here: before this guard
      // the plant exited 0, and the way it could regress is by failing for some unrelated reason
      // while the ref is still trusted.
      assert.notEqual(code, 0)
      assert.match(lines.join('\n'), new RegExp(`HEAD points at ${target.replace(/\//g, '\\/')}, which is not a branch`))
      assert.match(lines.join('\n'), /a run branch must be a ref under refs\/heads\//)
      // And the planted ref was never adopted as the run branch.
      assert.doesNotMatch(lines.join('\n'), /"verdict":\s*"PASS"/)
    })
  })
}

// BOTH ARMS OF THE ROUND-TRIP CHECK, pinned directly. Before this the sha-disagreement arm had no
// coverage at all: with the run branch resolved symbolically the two shas can only differ if the
// ref moves between two subprocesses, which no in-process fixture can stage, so mutating the
// comparison to `namedSha === null` left the entire suite green while deleting the only thing
// standing between a moved run branch and `git branch -D`.
test('runBranchDisagreement passes only when the ref holds the commit HEAD is on', () => {
  const headSha = 'a'.repeat(40)
  assert.equal(
    runBranchDisagreement({ resolvedRef: 'refs/heads/run-branch', headSha, namedSha: headSha }),
    null,
  )
})

// The arm no fixture can reach: the ref resolved, to a DIFFERENT commit. This is the honest race
// — an integrator merging between `headSha` and `resolveRef` — and the message must name both
// shas, because an operator's next move is to compare them.
test('runBranchDisagreement reports the ref and both shas when the ref moved', () => {
  const headSha = 'a'.repeat(40)
  const namedSha = 'b'.repeat(40)
  const message = runBranchDisagreement({ resolvedRef: 'refs/heads/run-branch', headSha, namedSha })
  assert.match(message, new RegExp(`HEAD is ${headSha}`))
  assert.match(message, new RegExp(`refs/heads/run-branch — the ref this run resolves the run branch through — is ${namedSha}`))
  // It must NOT claim the ref is absent: that is the other arm, and it has a different remedy.
  assert.doesNotMatch(message, /not a ref at all/)
})

// The arm the detached-HEAD fixture reaches end to end, kept here too so the wording is pinned
// without a repository.
test('runBranchDisagreement says the ref is absent rather than printing null as a sha', () => {
  const headSha = 'a'.repeat(40)
  const message = runBranchDisagreement({ resolvedRef: 'refs/heads/run-branch', headSha, namedSha: null })
  assert.match(message, /is not a ref at all/)
  assert.doesNotMatch(message, /is null/)
})

// Detachment is refused BY NAME AND FIRST, not left to fall out of an unresolvable name. That
// distinction is the whole finding: `currentBranch` used to answer the literal string `HEAD` here,
// and the refusal depended on `refs/heads/HEAD` happening not to exist. It is a ref `git
// update-ref` creates without complaint, so the safety was contingent on the attacker not having
// made it — see the plant fixture below, which stages exactly that.
//
// The regex pins the SPECIFIC refusal, and that is deliberate. `derive` reaches this state
// through an explicit `runBranchRef === null` test, and a mutation that removes that test does
// not restore the old message: it produces a different failure further down, or none at all. So
// the discrimination has to be the wording, not merely a non-zero exit. Do not relax it to
// `/cannot decide what is prunable/` — the run prints that line for every underivable context,
// including ones where nothing was wrong with HEAD.
test('prune-run refuses to act on a detached HEAD rather than deriving from an unresolvable name', async () => {
  await withRepo(async (ctx) => {
    const { root, io, lines, git: g } = ctx
    await stagePrunableRun(ctx, { merged: false })
    g(['checkout', '--quiet', '--detach', 'HEAD'])
    assert.equal(g(['rev-parse', '--abbrev-ref', 'HEAD']).trim(), 'HEAD', 'the repository really is detached')
    lines.length = 0
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(hasBranch(root, 'fleetmates/r1/T1'), true)
    assert.equal(hasWorktree(root, 'a1'), true)
    assert.equal(code, 4)
    assert.match(lines.join('\n'), /cannot decide what is prunable: HEAD is detached, so it is on no branch \(HEAD is [0-9a-f]{40}\)/)
  })
})

// The regression test for the closure. The three refs below are the whole plant that used to
// redirect the run branch: they are ordinary, an unprivileged teammate can create all three in its
// own worktree, and they still defeat `git rev-parse --abbrev-ref HEAD` — which is why the
// assertion that the plant is REAL comes first. What changed is the resolution the CLI uses:
// `currentBranch` reads `git symbolic-ref --quiet HEAD`, which abbreviates nothing, so the name
// comes off the ref HEAD literally points at and the planted ref is never consulted. The run
// therefore proceeds against the real run branch instead of failing closed against a planted one.
test('the three-ref plant no longer redirects the run branch: prune-run resolves the real one', async () => {
  await withRepo(async (ctx) => {
    const { root, io, lines, git: g } = ctx
    await stagePrunableRun(ctx, { merged: false })
    const tip = g(['rev-parse', 'refs/heads/fleetmates/r1/T1']).trim()
    // 1. a tag named like the run branch: --abbrev-ref now answers `heads/run-branch`.
    g(['tag', 'run-branch', 'main'])
    // 2. a branch literally named `heads/run-branch`: it now answers `refs/heads/run-branch`.
    g(['branch', 'heads/run-branch', 'main'])
    // 3. the ref that name lands on once `refs/heads/` is prefixed, holding a commit of the
    //    planter's choosing — here T1's own unmerged tip, which would make T1 look contained.
    g(['update-ref', 'refs/heads/refs/heads/run-branch', tip])
    // The plant is real and still defeats the OLD resolution. Without this the test could pass
    // against a repository where the three ref writes silently did nothing.
    assert.equal(g(['rev-parse', '--abbrev-ref', 'HEAD']).trim(), 'refs/heads/run-branch', 'the plant really did redirect the abbreviated name')
    lines.length = 0
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(code, 0)
    // Proceeds against the REAL run branch. Had the planted ref been read, T1's tip would have
    // been contained in it trivially and the branch would have been deleted; against the real run
    // branch, `merged: false` leaves T1 uncontained and it survives.
    assert.equal(hasBranch(root, 'fleetmates/r1/T1'), true)
    assert.match(lines.join('\n'), /left fleetmates\/r1\/T1 in place/)
    assert.doesNotMatch(lines.join('\n'), /deleted fleetmates\/r1\/T1/)
    // The worktree really was pruned, so the deletion arm really was reached — without this the
    // assertions above would also hold on a run that pruned nothing at all.
    assert.equal(hasWorktree(root, 'a1'), false)
    // The planted ref still holds exactly what it was given, so the run demonstrably neither read
    // it nor wrote through it.
    assert.equal(g(['rev-parse', 'refs/heads/refs/heads/run-branch']).trim(), tip, 'the planted ref was left untouched')
  })
})

// THE FOURTH REF, and the one that actually bit. `refs/heads/HEAD` completes the plant above: with
// the main worktree detached, the run branch's "name" was the string `HEAD`, so `refs/heads/` +
// that name landed on this ref — which `git update-ref` creates without complaint even though
// `git branch HEAD` refuses the name outright.
//
// The plant is STATIC: no code runs during the run, and no check has to be subverted. M is a real
// merge of the run tip and the task tip, sitting on no branch, so `fileset` credits the task
// through the merge's own secondary parent and `ownership` sees a clean tree. Detaching the main
// worktree does not even need access to it — `git update-ref --no-deref main-worktree/HEAD <sha>`
// from a LINKED worktree does it, exit 0, files untouched (measured).
//
// Executed against the revision that returned the `HEAD` sentinel, this deleted an UNMERGED task
// branch and exited 0, leaving its tip reachable from the planted ref alone. The two ancestry
// assertions at the end are what make that concrete rather than a claim about exit codes.
test('the refs/heads/HEAD plant does not make a detached HEAD look like a run branch', async () => {
  await withRepo(async (ctx) => {
    const { root, io, lines, git: g } = ctx
    await stagePrunableRun(ctx, { merged: false })
    const taskTip = g(['rev-parse', 'refs/heads/fleetmates/r1/T1']).trim()
    const runTip = g(['rev-parse', 'refs/heads/run-branch']).trim()
    // M = merge(runTip, taskTip), built on the run branch and then abandoned there, so it is a
    // commit no branch points at — exactly what a planter can construct without write access to
    // any branch this run cares about.
    g(['merge', '--no-ff', '--quiet', '-m', 'M', 'fleetmates/r1/T1'])
    const M = g(['rev-parse', 'HEAD']).trim()
    g(['update-ref', 'refs/heads/run-branch', runTip])
    g(['checkout', '--quiet', '--detach', M])
    g(['update-ref', 'refs/heads/HEAD', M])
    // The plant is real: the ref exists and holds M, and HEAD is genuinely detached.
    assert.equal(g(['rev-parse', 'refs/heads/HEAD']).trim(), M, 'the planted ref really was created')
    // Asserted through `symbolic-ref` rather than `--abbrev-ref`: once `refs/heads/HEAD` exists
    // the abbreviated form answers an EMPTY string, because the plant has made `HEAD` ambiguous.
    // That is worth knowing on its own — the old resolution did not even survive its own plant.
    assert.throws(() => g(['symbolic-ref', '--quiet', 'HEAD']), 'the repository really is detached')
    lines.length = 0
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    // REFUSES. Nothing is deleted and nothing is removed.
    assert.equal(code, 4)
    assert.equal(hasBranch(root, 'fleetmates/r1/T1'), true)
    assert.equal(hasWorktree(root, 'a1'), true)
    assert.match(lines.join('\n'), /HEAD is detached, so it is on no branch \(HEAD is [0-9a-f]{40}\)/)
    assert.doesNotMatch(lines.join('\n'), /deleted fleetmates\/r1\/T1/)
    // The state that made the deletion catastrophic, pinned so the fixture cannot quietly become
    // a test about a branch that was safe to delete all along: the task tip is reachable from the
    // planted ref and from NO branch of this run.
    const contains = (ref) => {
      try { g(['merge-base', '--is-ancestor', taskTip, ref]); return true } catch { return false }
    }
    assert.equal(contains('refs/heads/HEAD'), true, 'the plant does reach the task tip')
    assert.equal(contains('refs/heads/run-branch'), false, 'the real run branch does not')
  })
})

test('prune-run --yes deletes a pruned task branch that is merged into the run branch', async () => {
  await withRepo(async (ctx) => {
    const { root, io, lines, git: g } = ctx
    await stagePrunableRun(ctx)
    // Captured before the run, because after it the branch is gone and there is nothing left to
    // ask. In this fixture the two are DIFFERENT commits — T1's tip, and the integration merge
    // that carried it — which is what makes the assertion below able to tell them apart.
    const tip = g(['rev-parse', 'refs/heads/fleetmates/r1/T1']).trim()
    const runTip = g(['rev-parse', 'refs/heads/run-branch']).trim()
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(code, 0)
    assert.equal(hasWorktree(root, 'a1'), false)
    // BOTH shas, pinned to the values they claim rather than to their shape. After `-D` the
    // branch reflog is gone, `deleteBranch` swallows git's own "Deleted branch … (was <abbrev>)",
    // and the worktree that held the other reflog was force-removed a moment earlier — so this
    // line is the only surviving handle for `git branch <name> <sha>`. A `\([0-9a-f]{40}\)`
    // pattern accepts any two shas in any order: swap the interpolations and the line names the
    // integration merge as the deleted commit, an operator following it recreates the branch at
    // the wrong commit, and T1's tip is never recovered. Shape is not enough for a line whose
    // whole purpose is to carry two specific values.
    assert.match(
      lines.join('\n'),
      new RegExp(`deleted fleetmates/r1/T1 \\(${tip}\\), which run-branch \\(${runTip}\\) contains`),
    )
    assert.equal(hasBranch(root, 'fleetmates/r1/T1'), false)
  })
})

test('prune-run --yes leaves an unmerged task branch in place and says why', async () => {
  await withRepo(async (ctx) => {
    const { root, io, lines } = ctx
    await stagePrunableRun(ctx, { merged: false })
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    // A refusal to delete is not a failure: nothing went wrong, and the worktree still goes.
    // It is the BRANCH that holds the commit no other ref can reach.
    assert.equal(code, 0)
    assert.equal(hasWorktree(root, 'a1'), false)
    // The reason names the ref that was actually examined, refs/heads/…, and both shas — not a
    // bare branch name, which is precisely the spelling a tag can stand in for.
    assert.match(lines.join('\n'), /left fleetmates\/r1\/T1 in place: refs\/heads\/fleetmates\/r1\/T1 \([0-9a-f]{40}\) is not an ancestor of run-branch \([0-9a-f]{40}\)/)
    assert.equal(hasBranch(root, 'fleetmates/r1/T1'), true)
  })
})

test('prune-run without --yes deletes no branch', async () => {
  await withRepo(async (ctx) => {
    const { root, io, lines } = ctx
    await stagePrunableRun(ctx)
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    assert.equal(code, 0)
    assert.equal(hasBranch(root, 'fleetmates/r1/T1'), true)
    assert.doesNotMatch(lines.join('\n'), /deleted teammates/)
    // And the dry run says BOTH halves of what `--yes` would do. A sentence that mentions only
    // the worktrees is how a caller consents to a branch deletion without being told of it.
    assert.match(lines.join('\n'), /delete each one's branch where it is already an ancestor of the run branch/)
  })
})

// The other half of the pairing, and the reason the removal loop's catch ends in `continue`: a
// branch is scratch only because its worktree is GONE, so a worktree that survived the removal
// must take its branch with it. Without the `continue` this is not merely untidy — `git branch
// -D` refuses a branch a registered worktree holds, so the fall-through turns one honest
// "could not remove" into a second, derived "could not delete" for a deletion that was never
// going to happen and that nobody asked for.
test('prune-run --yes does not touch the branch of a worktree it could not remove', async () => {
  await withRepo(async (ctx) => {
    const { root, io, lines } = ctx
    // TWO prunable worktrees, and the FIRST one is the one that fails. With only one, `continue`
    // and `break` are indistinguishable — the loop had nothing left to do either way — and the
    // difference between them is the whole point: `break` would abandon T2's worktree AND its
    // branch on T1's failure, and the operator would see one failure line and nothing at all
    // about T2.
    await stagePrunableRun(ctx, { second: true })
    // Locking is how the failure is staged: `git worktree remove --force` still refuses a locked
    // worktree and asks for `-f -f` (verified against git 2.55.0), so the removal fails through
    // git's own refusal rather than by breaking the filesystem underneath the test. Portable —
    // `git worktree lock` is not a POSIX-only trick.
    ctx.git(['worktree', 'lock', path.join(root, '.claude', 'worktrees', 'a1')])
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(code, 1)
    assert.equal(hasWorktree(root, 'a1'), true)
    assert.match(lines.join('\n'), /could not remove/)
    // Exactly one failure is reported, and T1's branch is neither deleted nor complained about.
    assert.doesNotMatch(lines.join('\n'), /could not delete fleetmates\/r1\/T1/)
    assert.doesNotMatch(lines.join('\n'), /deleted fleetmates\/r1\/T1/)
    assert.equal(hasBranch(root, 'fleetmates/r1/T1'), true)
    // And the loop carried on: T2 is neither skipped nor silently dropped.
    assert.equal(hasWorktree(root, 'a2'), false)
    assert.match(lines.join('\n'), /deleted fleetmates\/r1\/T2/)
    assert.equal(hasBranch(root, 'fleetmates/r1/T2'), false)
  })
})

// A prune that could not finish must not report success. `prune-run --yes && <next step>` is the
// shape an orchestrator writes, so an exit 0 on a branch this command failed to delete tells that
// orchestrator the run was torn down when a ref is still standing.
test('prune-run --yes reports a branch it could not delete and exits non-zero', async () => {
  await withRepo(async (ctx) => {
    const { root, io, lines } = ctx
    await stagePrunableRun(ctx)
    // A STALE lock file is what makes `git branch -D` fail, without breaking anything the test
    // then has to repair: git refuses to write a ref whose `.lock` already exists.
    const refFile = path.join(root, '.git', 'refs', 'heads', 'fleetmates', 'r1', 'T1')
    // Asserted, not assumed. This fixture depends on the "files" ref backend, where a branch is
    // a loose file and `<file>.lock` is the path git must create to rewrite it. A reftable
    // repository has no such path, the plant would be a silent no-op, and the test would decay
    // into asserting that a successful prune exits 0 — so fail here, loudly, instead.
    try {
      await stat(refFile)
    } catch {
      assert.fail(`this test needs the files ref backend: no loose ref at ${refFile}`)
    }
    await writeFile(`${refFile}.lock`, '', 'utf8')
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(code, 1)
    assert.match(lines.join('\n'), /could not delete fleetmates\/r1\/T1: /)
    assert.equal(hasBranch(root, 'fleetmates/r1/T1'), true)
  })
})

// The proof and the deletion have to name the SAME ref. Git resolves a bare name through
// refs/tags/ before refs/heads/, warning on stderr only and exiting 0, while `git branch -D`
// resolves refs/heads only — so an ancestry proof taken on the bare name can be a fact about a
// tag while the thing deleted is the branch. `scripts/git.mjs`'s `qualifyBranch` states the
// invariant every ref-consuming call site here obeys; `tests/adversarial.test.mjs` plants the
// same shadow against `gate`. Planted here against the destructive path, where the loss is
// silent: the worktree is force-removed first, so its reflog goes with it, and `-D` takes the
// branch reflog, leaving the commit reachable only by `git fsck --unreachable` until gc.
test('prune-run --yes will not delete an unmerged branch a same-named tag shadows', async () => {
  await withRepo(async (ctx) => {
    const { root, io, lines } = ctx
    await stagePrunableRun(ctx, { merged: false })
    // An ordinary tag, at a commit the run branch really does contain. Nothing privileged: a
    // teammate can create this inside its own worktree.
    ctx.git(['tag', 'fleetmates/r1/T1', 'run-branch'])
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(code, 0)
    assert.equal(hasBranch(root, 'fleetmates/r1/T1'), true)
    assert.match(lines.join('\n'), /left fleetmates\/r1\/T1 in place/)
    assert.doesNotMatch(lines.join('\n'), /deleted fleetmates\/r1\/T1/)
  })
})

// The rule the two skills disagreed about, now mechanical: no passing gate, no prune, and the
// message says why rather than leaving the caller to guess.
test('prune-run refuses a worktree whose phase has no passing gate', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    // T1's branch exists but carries nothing, so phase 1 cannot pass its gate.
    g(['branch', 'fleetmates/r1/T1', 'main'])
    const wtPath = path.join(root, '.claude', 'worktrees', 'a1')
    g(['worktree', 'add', '--quiet', wtPath, 'fleetmates/r1/T1'])
    lines.length = 0
    const code = await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(code, 0)
    assert.match(lines.join('\n'), /no passing gate/i)
    assert.equal(hasWorktree(root, 'a1'), true)
  })
})

test('rebuild-state reconstructs plan and status from git after the run directory is deleted', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    // The state is gitignored, so this is what a clean checkout leaves behind.
    await rm(path.join(root, '.fleetmates'), { recursive: true, force: true })
    lines.length = 0
    const code = await runCli(['rebuild-state', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    assert.equal(code, 0)
    const status = await readStatus(root, 'r1')
    assert.deepEqual(status.tasks, [
      { id: 'T1', title: 'A', state: 'done' },
      { id: 'T2', title: 'B', state: 'pending' },
    ])
    // Rebuilt from branches, so it carries no verdict: the phases have to be gated again.
    assert.equal('gates' in status, false)
    assert.match(lines.join('\n'), /no gate history/i)
  })
})

// Overwriting a live run's bookkeeping would discard its gate history, which is the one thing
// this cannot reconstruct. It refuses by default and says what to pass.
test('rebuild-state refuses to overwrite existing state unless forced', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(['rebuild-state', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /--force/)
  })
})

test('rebuild-state with --force replaces existing state and drops the gate history it cannot verify', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    // A recorded gate, of the kind a real run accumulates.
    const statusPath = path.join(root, '.fleetmates', 'r1', 'status.json')
    const before = JSON.parse(await readFile(statusPath, 'utf8'))
    before.gates = { 1: { verdict: 'PASS', failed: [], recordedAt: 1 } }
    await writeFile(statusPath, JSON.stringify(before), 'utf8')
    g(['branch', 'fleetmates/r1/T1', 'main'])
    lines.length = 0
    const code = await runCli(['rebuild-state', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--force'], io)
    assert.equal(code, 0)
    const after = await readStatus(root, 'r1')
    assert.equal('gates' in after, false)
    // The branch exists and contributes nothing, so the rebuilt record says orphaned.
    assert.equal(after.tasks[0].state, 'orphaned')
  })
})

// The three existing rebuild-state tests above all use `withRepo`'s plain PLAN, which has none
// of the header sections, so none of them can see `destination`/`notYetSpecified`/`outOfScope`
// getting dropped. This one commits `PLAN_WITH_SECTIONS` as the plan at the anchor instead —
// `rebuild-state` reads the plan the same way `derive` does, via `git show <anchor>:<planPath>`,
// so the sections have to be committed, not just written to the working tree.
test('rebuild-state re-derives destination, notYetSpecified and outOfScope from the plan at the anchor', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tm-cli-'))
  try {
    git(root, ['init', '--quiet', '--initial-branch=main'])
    git(root, ['config', 'user.email', 'test@example.com'])
    git(root, ['config', 'user.name', 'Test'])
    await writeFile(path.join(root, 'plan.md'), PLAN_WITH_SECTIONS, 'utf8')
    await writeFile(path.join(root, '.gitignore'), '.fleetmates/\n', 'utf8')
    git(root, ['add', '.'])
    git(root, ['commit', '--quiet', '-m', 'initial'])
    git(root, ['checkout', '--quiet', '-b', 'run-branch'])
    const lines = []
    const io = { out: (t) => lines.push(t), err: () => {} }
    const initCode = await runCli(['init-run', path.join(root, 'plan.md'), '--run', 'r1', '--root', root], io)
    assert.equal(initCode, 0)
    // The state is gitignored, so this is what a clean checkout leaves behind.
    await rm(path.join(root, '.fleetmates'), { recursive: true, force: true })
    lines.length = 0
    const code = await runCli(['rebuild-state', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    assert.equal(code, 0)
    const plan = await readPlan(root, 'r1')
    assert.equal(plan.destination, 'The gate answers PASS or FAIL from git alone.')
    assert.deepEqual(plan.notYetSpecified, [
      { text: 'Where does a resolved fog entry go once someone decides it?', line: 9 },
    ])
    assert.deepEqual(plan.outOfScope, [
      { text: 'Caching — the destination is the verdict, not latency', line: 13 },
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
