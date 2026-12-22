import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  rm,
  stat,
  symlink,
  writeFile,
  readFile,
} from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { runCli, isMissingPreviewRoot, livePreviewPaths, fusedHolderOpenFlags } from '../scripts/cli.mjs'
import { previewOwnerMarkerPath, previewClaimPath } from '../scripts/merge-preview.mjs'
import {
  hasWorktree,
  withRepo,
  readStatus,
  absorbIntoBase,
  landTasks,
  writeReviewFile,
  collectedResults,
  pathExists,
  writeReviewOnlyManifest,
} from './cli-fixtures.mjs'

test('finish refuses a flat results list, naming the shape it expects', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    const results = path.join(root, 'r.json')
    await writeFile(results, JSON.stringify({ results: [] }), 'utf8')
    lines.length = 0
    const code = await runCli(
      ['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--results', results],
      io,
    )
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /phases/)
  })
})

test('finish refuses a supplied result for a computed check', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    const results = path.join(root, 'r.json')
    await writeFile(results, JSON.stringify({
      phases: { 1: { results: [{ name: 'fileset', kind: 'fileset', status: 'pass' }] } },
    }), 'utf8')
    lines.length = 0
    const code = await runCli(
      ['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--results', results],
      io,
    )
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /may not supply a fileset check/)
  })
})

// A bare `--results` is the missing argument every other value-taking flag is refused for.
test('finish and prune-run refuse a valueless --results', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    for (const command of ['finish', 'prune-run']) {
      lines.length = 0
      const code = await runCli(
        [command, '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--results'],
        io,
      )
      assert.equal(code, 2, `${command} must refuse a valueless --results`)
      assert.match(lines.join('\n'), /--results <path>/)
    }
  })
})

test('finish reports an unreadable results file by name instead of ignoring it', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    lines.length = 0
    const code = await runCli(
      ['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--results', path.join(root, 'nope.json')],
      io,
    )
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /nope\.json/)
  })
})

// A phase whose only outstanding check is a review can be pruned once that review is supplied,
// and not before: the gate's rule is unchanged, only the evidence it may be handed.
test('prune-run prunes a review-only phase only when the review is supplied', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeReviewOnlyManifest(root)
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
    await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
    assert.equal(hasWorktree(root, 'a1'), true, 'no review supplied: the worktree stays')

    // Under the ignored state directory: an untracked file at the root dirties the main worktree,
    // which the injected `ownership` check reports.
    const results = path.join(root, '.fleetmates', 'r.json')
    await writeFile(results, JSON.stringify({
      phases: { 1: { results: [{ name: 'review', kind: 'agent', status: 'pass', findings: [] }] } },
    }), 'utf8')
    lines.length = 0
    const code = await runCli(
      ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes', '--results', results],
      io,
    )
    assert.equal(code, 0)
    assert.equal(hasWorktree(root, 'a1'), false)
  })
})

test('review-dispatch stamps each reviewer with the branch tips it is judging', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeReviewOnlyManifest(root, ['correctness'])
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    const sha = g(['rev-parse', 'refs/heads/fleetmates/r1/T1']).trim()
    lines.length = 0
    const code = await runCli(['review-dispatch', '--run', 'r1', '--phase', '1', '--root', root], io)
    assert.equal(code, 0)
    const spec = JSON.parse(lines.join('\n'))
    assert.deepEqual(spec.reviewers[0].stamp, {
      phase: '1',
      lens: 'correctness',
      branches: [`fleetmates/r1/T1@${sha}`],
    })
    // The reviewer has to be told to carry it, or the stamp is a field nothing ever writes.
    assert.match(spec.reviewers[0].prompt, /"stamp"/)
    assert.match(spec.reviewers[0].prompt, new RegExp(sha))
  })
})

test('collect-reviews refuses findings that judged different branch tips', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeReviewOnlyManifest(root, ['correctness'])
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1'])
    g(['checkout', '--quiet', 'run-branch'])
    await writeReviewFile(root, 'r1', '1-correctness.json', {
      stamp: { phase: '1', lens: 'correctness', branches: ['fleetmates/r1/T1@deadbeef'] },
      findings: [],
    })
    lines.length = 0
    const code = await runCli(['collect-reviews', '--run', 'r1', '--phase', '1', '--root', root], io)
    assert.equal(code, 4)
    assert.match(lines.join('\n'), /deadbeef/)
  })
})

test('collect-reviews refuses an unstamped findings file', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeReviewOnlyManifest(root, ['correctness'])
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1'])
    g(['checkout', '--quiet', 'run-branch'])
    await writeReviewFile(root, 'r1', '1-correctness.json', { findings: [] })
    lines.length = 0
    const code = await runCli(['collect-reviews', '--run', 'r1', '--phase', '1', '--root', root], io)
    assert.equal(code, 4)
    assert.match(lines.join('\n'), /stamp/)
  })
})

test('collect-reviews accepts findings stamped with the tips as they stand now', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeReviewOnlyManifest(root, ['correctness'])
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1'])
    g(['checkout', '--quiet', 'run-branch'])
    const sha = g(['rev-parse', 'refs/heads/fleetmates/r1/T1']).trim()
    await writeReviewFile(root, 'r1', '1-correctness.json', {
      stamp: { phase: '1', lens: 'correctness', branches: [`fleetmates/r1/T1@${sha}`] },
      findings: [],
    })
    lines.length = 0
    const code = await runCli(['collect-reviews', '--run', 'r1', '--phase', '1', '--root', root], io)
    assert.equal(code, 0)
    assert.equal(collectedResults(lines).results[0].status, 'pass')
  })
})

test('prune-run reports a leaked merge preview and removes it with --yes', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    const preview = path.join(tmpdir(), `tm-preview-leak-${process.pid}-${Date.now()}`)
    g(['worktree', 'add', '--detach', '--quiet', preview, 'HEAD'])
    try {
      lines.length = 0
      await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
      assert.match(lines.join('\n'), /leaked merge previews/)
      assert.equal(await pathExists(preview), true, 'a dry run removes nothing')
      lines.length = 0
      await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
      assert.equal(hasWorktree(root, path.basename(preview)), false)
      assert.match(lines.join('\n'), /removed leaked preview/)
    } finally {
      await rm(preview, { recursive: true, force: true })
    }
  })
})

// The CI red-across-two-PRs one. `git worktree list` reports a worktree's RESOLVED real path,
// while `os.tmpdir()` reports whatever the environment spells — and the two disagree on both
// non-Linux runners: macOS `/var` is a symlink to `/private/var`, and a Windows `TEMP` can be an
// 8.3 short name (`RUNNER~1`) where git reports the long one. `under()` in prune.mjs is a pure
// string comparison by design, so a disagreeing spelling identifies NO preview at all and every
// preview test fails. The resolution is the caller's job, and this pins it there.
//
// Reproduced without needing either platform: a junction/symlink named `link` pointing at `real`
// is the same shape as `/var` -> `/private/var`. The temp root is spelled through the link, git
// reports the target, and only a caller that resolves before comparing still sees the preview.
test('prune-run identifies a preview when the temp root is spelled unresolved', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])

    // `real` is the directory that exists; `link` is a second spelling of it. Nothing here is
    // platform-specific: 'junction' is ignored off Windows, where a plain dir symlink is made.
    const scratch = await mkdtemp(path.join(tmpdir(), 'tm-tmproot-'))
    const real = path.join(scratch, 'real')
    await mkdir(real)
    const link = path.join(scratch, 'link')
    await symlink(real, link, 'junction')

    // The worktree is created THROUGH the link, so git records and reports the `real` spelling.
    const preview = path.join(link, `tm-preview-unresolved-${process.pid}-${Date.now()}`)
    g(['worktree', 'add', '--detach', '--quiet', preview, 'HEAD'])

    // os.tmpdir() reads these on every call, so overriding them is what makes the CLI observe the
    // link spelling — exactly the mismatch a macOS or Windows runner hands it for free.
    const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP }
    process.env.TMPDIR = link
    process.env.TEMP = link
    process.env.TMP = link
    try {
      lines.length = 0
      await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
      const out = lines.join('\n')
      assert.match(out, /leaked merge previews/, 'an unresolved temp root must still identify the preview')
      // The failure mode is not merely a missing line: an unidentified preview falls through to
      // the refusals, where it reads as a worktree this run does not own.
      assert.doesNotMatch(out, /no branch checked out \(detached\); this run does not own it/)
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      await rm(scratch, { recursive: true, force: true })
    }
  })
})

// The SECOND half of the same mismatch, and the destructive one. Identification and liveness are
// two separate passes over the same worktree list, and they were reading two different spellings
// of the temp root: the liveness pass chose its candidates with the RAW `tmpdir()`, and only the
// identification pass got the resolved one. Under a temp root spelled through a symlink — macOS
// `/var` -> `/private/var`, a Windows 8.3 `TEMP` — that combination is the worst of both: the
// candidate list comes back empty, so no marker is ever READ, so the live set is empty, and then
// the resolved pass identifies the preview and finds nothing claiming it. A preview whose owner
// is alive is reaped, junctions and all.
//
// Same junction technique as the test above, so this runs on any platform: `link` -> `real` has
// the shape of `/var` -> `/private/var`, the worktree is created through `link` so git reports
// `real`, and TMPDIR/TEMP/TMP are overridden to `link`.
test('prune-run leaves a live preview when the temp root is spelled unresolved', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writePruneManifest(root, g)

    const scratch = await mkdtemp(path.join(tmpdir(), 'tm-livetmproot-'))
    const real = path.join(scratch, 'real')
    await mkdir(real)
    const link = path.join(scratch, 'link')
    await symlink(real, link, 'junction')

    const preview = path.join(link, `tm-preview-liveunresolved-${process.pid}-${Date.now()}`)
    g(['worktree', 'add', '--detach', '--quiet', preview, 'HEAD'])
    // This process is the owner, so the probe cannot say ESRCH: the only way this preview is
    // reaped is a liveness pass that never read the marker at all.
    await writeFile(previewOwnerMarkerPath(preview), `${process.pid}\n`, 'utf8')

    const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP }
    process.env.TMPDIR = link
    process.env.TEMP = link
    process.env.TMP = link
    try {
      lines.length = 0
      const code = await runCli(
        ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'],
        io,
      )
      assert.equal(code, 0)
      assert.equal(
        hasWorktree(root, path.basename(preview)),
        true,
        'an unresolved temp root must not turn a live preview into a reaped one',
      )
      assert.equal(await pathExists(preview), true)
      const out = lines.join('\n')
      assert.match(out, /a gate owns this preview right now/)
      assert.doesNotMatch(out, /removed leaked preview/)
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      // The preview survives when the fix holds and is already gone when it does not, so both
      // outcomes have to clean up without throwing out of the `finally`.
      try { g(['worktree', 'remove', '--force', preview]) } catch { /* already reaped */ }
      await rm(previewOwnerMarkerPath(preview), { force: true })
      await rm(scratch, { recursive: true, force: true })
    }
  })
})

// The one that matters. `git worktree remove --force` FOLLOWS a junction and deletes the
// CONTENTS OF ITS TARGET — verified on git 2.x/Windows against a throwaway fixture. A leaked
// preview is by construction one whose teardown never ran, so it still holds the junctions
// `preview.link` created, and on an operator's machine the target is the repository's real
// node_modules. Asserting only that the worktree is gone would not test this at all.
test('prune-run leaves the target of a preview’s junction intact', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
    }), 'utf8')
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    const preview = path.join(tmpdir(), `tm-preview-canary-${process.pid}-${Date.now()}`)
    g(['worktree', 'add', '--detach', '--quiet', preview, 'HEAD'])
    const target = await mkdtemp(path.join(tmpdir(), 'tm-canary-'))
    await writeFile(path.join(target, 'canary.txt'), 'alive', 'utf8')
    // Exactly what scripts/preview-links.mjs creates.
    await symlink(target, path.join(preview, 'node_modules'), 'junction')
    // A nested one too: `preview.link` accepts entries like packages/web/node_modules.
    await mkdir(path.join(preview, 'packages', 'web'), { recursive: true })
    await symlink(target, path.join(preview, 'packages', 'web', 'node_modules'), 'junction')
    try {
      lines.length = 0
      await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'], io)
      assert.equal(
        await pathExists(path.join(target, 'canary.txt')),
        true,
        'removing a preview must never reach through its junctions into the link target',
      )
      assert.equal(hasWorktree(root, path.basename(preview)), false)
    } finally {
      await rm(preview, { recursive: true, force: true })
      await rm(target, { recursive: true, force: true })
    }
  })
})

// The anchor `doctor` needs to tell an integrated branch from one that carries nothing: both
// have an empty diff against their own fork point, and only the anchor separates them.
test('doctor reports a merged task branch as integrated rather than as no changes', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    lines.length = 0
    await runCli(['doctor', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /T1 .*integrated/)
    assert.doesNotMatch(out, /T1 .*NO CHANGES/)
  })
})

// An anchor that cannot be derived must degrade to the old report and SAY so, never leave the
// reader thinking an integrated branch carries nothing.
test('doctor says so when it cannot derive the run anchor', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    // The plan exists in the working tree but not at the anchor commit under this name.
    await writeFile(path.join(root, 'uncommitted-plan.md'), await readFile(planPath, 'utf8'), 'utf8')
    const code = await runCli(
      ['doctor', '--run', 'r1', '--plan', 'uncommitted-plan.md', '--base', 'main', '--root', root],
      io,
    )
    const out = lines.join('\n')
    assert.match(out, /could not derive the run anchor/)
    // Still a report: the diagnostic must work in the states the gate refuses to run in.
    assert.match(out, /run r1/)
    assert.notEqual(code, 2)
  })
})

// ---------------------------------------------------------------------------
// T13: the phase-2 findings against the CLI — the link sweep's failure branch and
// its depth guard, the ENOENT deadlock, the flags no test ever passed, `doctor`'s
// run-branch mismatch, and evidence supplied for a phase that does not exist.
// ---------------------------------------------------------------------------

// Registers a leaked-looking merge preview (detached, branchless, tm-preview-* under the temp
// root) and hands its path to the body. Removed from disk afterwards whatever the body did, so
// a test that deliberately leaves one unremovable does not leave it behind.
async function withLeakedPreview(g, name, fn) {
  const preview = path.join(tmpdir(), `tm-preview-${name}-${process.pid}-${Date.now()}`)
  g(['worktree', 'add', '--detach', '--quiet', preview, 'HEAD'])
  try {
    await fn(preview)
  } finally {
    await rm(preview, { recursive: true, force: true })
    // The owner marker is a SIBLING of the preview, so removing the preview tree does not take
    // it with it. A test that leaves one behind litters the temp root with a file claiming an
    // owner for a directory that no longer exists.
    await rm(previewOwnerMarkerPath(preview), { force: true })
  }
}

async function writePruneManifest(root, g) {
  await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
    phases: { default: { checks: [{ name: 'fileset', kind: 'fileset' }] } },
  }), 'utf8')
  g(['add', 'fleetmates.gate.json'])
  g(['commit', '--quiet', '-m', 'manifest'])
}

// Deeper than PREVIEW_LINK_MAX_DEPTH (12), so the sweep reaches its guard. This is the only
// shape a test can build that makes the sweep fail without mocking the filesystem, and it is a
// real one: an unaccountable tree is exactly what the guard exists to refuse.
async function makeTooDeepTree(dir) {
  await mkdir(path.join(dir, ...Array.from({ length: 15 }, (_, i) => `d${i}`)), { recursive: true })
}

// The guard can be turned from a `throw` into a silent `return 0` with the rest of the suite
// green, because nothing else builds a tree deeper than two levels — and a silent return is a
// partial sweep followed by a REMOVAL, which is the exact failure the sweep exists to prevent.
//
// What is refused is the removal, not the sweeping. The sweep itself is NOT atomic: with a
// junction `aaa-link` sorted before a too-deep sibling `zzz/d0../d14`, `readdir` returns
// `aaa-link` first, it is unlinked, and only then does the depth guard throw — so links really
// can be removed from a tree the guard goes on to refuse. What the guard protects is that the
// WORKTREE is left in place, which the sibling test below asserts.
test('the preview link sweep refuses to remove a tree it cannot account for', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writePruneManifest(root, g)
    await withLeakedPreview(g, 'deep', async (preview) => {
      await makeTooDeepTree(preview)
      lines.length = 0
      const code = await runCli(
        ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'],
        io,
      )
      assert.equal(code, 1)
      assert.match(lines.join('\n'), /nested deeper than 12 levels/)
    })
  })
})

// The failure branch itself. Replacing the whole `catch { failed += 1; io.out('left ... in
// place'); continue }` with a bare swallow leaves the rest of the suite green — so nothing
// asserted the one branch that turns a partial sweep into a refusal. Swallowed, a sweep that
// throws falls through to `git worktree remove --force`, which follows a junction and destroys
// the contents of its target. This is also the control for the ENOENT test below: an error that
// is NOT a missing preview root still blocks, whatever it is.
test('a preview whose links could not be swept is left in place and the command exits 1', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writePruneManifest(root, g)
    await withLeakedPreview(g, 'unsweepable', async (preview) => {
      await makeTooDeepTree(preview)
      lines.length = 0
      const code = await runCli(
        ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'],
        io,
      )
      assert.equal(code, 1)
      assert.match(lines.join('\n'), /left .* in place: its provisioned links could not be removed/)
      // Still registered, and still on disk: nothing was removed on top of a sweep that failed.
      assert.equal(hasWorktree(root, path.basename(preview)), true)
      assert.equal(await pathExists(preview), true)
    })
  })
})

// The ENOENT deadlock. scripts/merge-preview.mjs removes the preview directory after a
// `removeWorktree` whose failure it swallows, so "registered, directory gone" is a state the
// tooling itself produces — and a temp cleaner produces it unaided. `git worktree list
// --porcelain` still reports the path, so it still enters the prune plan; treating the sweep's
// ENOENT as a failed sweep made `prune-run --yes` exit 1 forever with no way to clear it.
test('prune-run clears a preview that is registered but whose directory is gone', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writePruneManifest(root, g)
    await withLeakedPreview(g, 'vanished', async (preview) => {
      await rm(preview, { recursive: true, force: true })
      assert.equal(hasWorktree(root, path.basename(preview)), true, 'the registration outlives the directory')
      lines.length = 0
      const code = await runCli(
        ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'],
        io,
      )
      assert.equal(code, 0)
      assert.equal(hasWorktree(root, path.basename(preview)), false, 'the stale registration is cleared')
      const out = lines.join('\n')
      assert.match(out, /registered but its directory is gone/)
      // The old message claimed links could not be removed from a directory that is not there.
      assert.doesNotMatch(out, /provisioned links could not be removed/)
    })
  })
})

// The two clauses of `isMissingPreviewRoot`, pinned INDEPENDENTLY. Each can be deleted with the
// whole suite green otherwise, because the only non-ENOENT sweep failure any end-to-end test
// stages is the depth guard's plain `Error`, which carries no `.path` — so it is excluded by the
// SURVIVING clause rather than by the mutated one. Both mutants are destructive: a `true` here
// skips the `continue` and removes a worktree whose junctions were never swept.
//
// Unit tests, deliberately. An error whose `.code` is ENOENT and whose `.path` is a subdirectory
// is a directory vanishing between the sweep's `readdir` and its recursive descent — a race no
// test can stage deterministically — so pinning it end to end would mean pretending to a
// reproduction that does not exist. The paired end-to-end test below stages the one shape that
// IS reproducible, and shows a false answer here really does leave the worktree in place.
function sweepError(code, failedPath) {
  return Object.assign(new Error(`${code}: ${failedPath}`), { code, path: failedPath })
}

test('a sweep failure on the preview root that is not ENOENT is not read as a missing directory', () => {
  const root = path.join(tmpdir(), 'tm-preview-clause')
  // The directory IS there and could not be read: its links are unaccounted for, so it blocks.
  for (const code of ['EACCES', 'EPERM', 'EBUSY', 'ENOTDIR']) {
    assert.equal(isMissingPreviewRoot(sweepError(code, root), root), false, `${code} was read as a missing root`)
  }
  assert.equal(isMissingPreviewRoot(sweepError('ENOENT', root), root), true, 'the real missing-root case still passes')
})

test('an ENOENT from inside the preview tree is not read as a missing preview root', () => {
  const root = path.join(tmpdir(), 'tm-preview-clause')
  // A directory that disappeared mid-sweep, which says nothing about the root's own links.
  assert.equal(isMissingPreviewRoot(sweepError('ENOENT', path.join(root, 'node_modules')), root), false)
  assert.equal(isMissingPreviewRoot(sweepError('ENOENT', path.join(root, 'packages', 'web')), root), false)
  // An error carrying no path at all cannot be shown to be about the root either.
  assert.equal(isMissingPreviewRoot(Object.assign(new Error('boom'), { code: 'ENOENT' }), root), false)
  // Trailing-separator and case differences in the SAME path are not a different path.
  assert.equal(isMissingPreviewRoot(sweepError('ENOENT', `${root}${path.sep}`), root), true)
})

// The end-to-end half of the first clause, and the one shape that can be staged: a plain file
// standing where the registered worktree directory was. git still lists that worktree, and
// `readdir` fails ENOTDIR carrying the preview root's own path — so this is a sweep failure that
// trips the path clause and NOT the code clause, which is what makes it the mutant's mirror.
test('a preview root that cannot be read is left in place even though the sweep failed on the root itself', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writePruneManifest(root, g)
    await withLeakedPreview(g, 'unreadable', async (preview) => {
      await rm(preview, { recursive: true, force: true })
      await writeFile(preview, 'not a directory', 'utf8')
      lines.length = 0
      const code = await runCli(
        ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'],
        io,
      )
      assert.equal(code, 1)
      assert.match(lines.join('\n'), /left .* in place: its provisioned links could not be removed/)
      assert.doesNotMatch(lines.join('\n'), /registered but its directory is gone/)
      assert.equal(hasWorktree(root, path.basename(preview)), true, 'nothing is removed on a sweep that failed')
    })
  })
})

// `complete --phase` names a MANIFEST block, and it is really read
// (`checksForPhase(config, flags.phase ?? 'default')`) — but no test in the suite passed it, so
// dropping it from KNOWN_FLAGS broke every caller with the suite green.
test('complete --phase selects the manifest block it names', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, 'fleetmates.gate.json'), JSON.stringify({
      phases: {
        default: { checks: [{ name: 'strict', kind: 'command', run: 'node -e "process.exit(1)"' }] },
        lenient: { checks: [{ name: 'noop', kind: 'command', run: 'node -e ""' }] },
      },
    }), 'utf8')
    // Committed on the base with T1's own work in place, so the injected `fileset` and `ownership`
    // pass and the command checks are the only thing this test varies.
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    await landTasks(g, root, { tasks: [['T1', 'a.mjs']], merge: false })
    lines.length = 0
    // The default block fails, so without the flag the task stays pending. 4 rather than 3: the
    // block that fails declares only a `command` check, which is not scoped to this task.
    assert.equal(await runCli(['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--root', root], io), 4)
    assert.equal((await readStatus(root, 'r1')).tasks.find((t) => t.id === 'T1').state, 'pending')

    lines.length = 0
    const code = await runCli(
      ['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--phase', 'lenient', '--root', root],
      io,
    )
    assert.equal(code, 0)
    assert.match(lines.join('\n'), /T1 done/)
    assert.equal((await readStatus(root, 'r1')).tasks.find((t) => t.id === 'T1').state, 'done')
  })
})

// The same for `complete --base`, read through `derive`. Passing the branch the repository is
// already on is the one base `derive` refuses — a gate run from the base branch is vacuous — so
// the flag reaching `derive` is visible in the answer rather than merely accepted.
test('complete --base reaches the derivation rather than being accepted and ignored', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(
      path.join(root, 'fleetmates.gate.json'),
      JSON.stringify({ phases: { default: { checks: [{ name: 'noop', kind: 'command', run: 'node -e ""' }] } } }),
      'utf8',
    )
    // Committed on the base with T1's own work in place, so the injected `fileset` and `ownership`
    // pass and the command checks are the only thing this test varies.
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    absorbIntoBase(g)
    await landTasks(g, root, { tasks: [['T1', 'a.mjs']], merge: false })
    // --base main is the branch derive would have chosen anyway: it passes.
    lines.length = 0
    assert.equal(
      await runCli(['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--base', 'main', '--root', root], io),
      0,
    )
    // --base run-branch is the branch the repository is checked out on, and derive refuses it.
    lines.length = 0
    const code = await runCli(
      ['complete', '--run', 'r1', '--task', 'T2', '--plan', 'plan.md', '--base', 'run-branch', '--root', root],
      io,
    )
    assert.equal(code, 4)
    assert.match(lines.join('\n'), /cannot verify completion/)
  })
})

// `doctor --run-branch` names the branch the report is ABOUT. When it disagrees with the branch
// the main worktree is on, the anchor `derive` computed belongs to a different branch, and
// applying it would compute `landed` against the wrong anchor — reporting a task branch as
// integrated into a run branch it was never merged into. Both existing doctor tests leave
// `--run-branch` unset, so only the equal case was exercised; changing the guard to `if (true)`
// kept the suite green.
test('doctor refuses an anchor derived from a branch other than the one it reports on', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    // A second branch at the same tip: the report is asked about that one while the main
    // worktree stays on run-branch.
    g(['branch', 'other-run'])
    lines.length = 0
    await runCli(
      ['doctor', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--run-branch', 'other-run', '--root', root],
      io,
    )
    const out = lines.join('\n')
    assert.match(out, /the report is about other-run but the main worktree is on run-branch/)
    // Said out loud, never silently: without the anchor an integrated branch reads as carrying
    // nothing, and a reader who is not told cannot know that.
    assert.match(out, /could not derive the run anchor/)
    assert.doesNotMatch(out, /T1 .*integrated/)
  })
})

// Evidence is looked up per plan phase, so a block keyed to a phase the run does not have is
// read by nobody — including one supplying a `command` result, which under a real phase is
// refused with exit 2. Dropping it is the safe direction; saying nothing about it is not.
test('finish reports a results block keyed to a phase the run does not have', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeReviewOnlyManifest(root)
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    const results = path.join(root, 'r.json')
    await writeFile(results, JSON.stringify({
      phases: {
        1: { results: [{ name: 'review', kind: 'agent', status: 'pass', findings: [] }] },
        // The plan has two phases. Phase 7 does not exist, and this block is a typo.
        7: { results: [{ name: 'review', kind: 'agent', status: 'pass', findings: [] }] },
      },
    }), 'utf8')
    lines.length = 0
    await runCli(
      ['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--results', results],
      io,
    )
    const out = lines.join('\n')
    assert.match(out, /--results supplies evidence for phase 7, which this run does not have/)
    // The phases that do exist are still used, and the unmatched one changes no verdict.
    assert.match(out, /phase 1 .*\(review supplied\)/)
  })
})

test('prune-run reports a results block keyed to a phase the run does not have', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeReviewOnlyManifest(root)
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    const results = path.join(root, 'r.json')
    await writeFile(results, JSON.stringify({
      phases: { 9: { results: [{ name: 'review', kind: 'agent', status: 'pass', findings: [] }] } },
    }), 'utf8')
    lines.length = 0
    const code = await runCli(
      ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--results', results],
      io,
    )
    assert.equal(code, 0)
    assert.match(lines.join('\n'), /--results supplies evidence for phase 9, which this run does not have/)
  })
})

// A results file naming only real phases says nothing: the note must not fire on the ordinary
// case, or it becomes noise a reader learns to skip past.
test('a results file naming only real phases draws no unmatched-phase note', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeReviewOnlyManifest(root)
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    const results = path.join(root, 'r.json')
    await writeFile(results, JSON.stringify({
      phases: {
        1: { results: [{ name: 'review', kind: 'agent', status: 'pass', findings: [] }] },
        2: { results: [{ name: 'review', kind: 'agent', status: 'pass', findings: [] }] },
      },
    }), 'utf8')
    lines.length = 0
    await runCli(
      ['finish', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--results', results],
      io,
    )
    assert.doesNotMatch(lines.join('\n'), /which this run does not have/)
  })
})

// ---------------------------------------------------------------------------
// T1: a LIVE merge preview is un-reapable. The link sweep closes the junction hazard for a
// preview whose owner is dead; it cannot close it for a live one, because a gate running right
// now holds a worktree indistinguishable by name and location from a leaked one, and a junction
// its `linkInto` creates between the sweep and the removal is still followed. The owner now
// HOLDS a `.tm-preview-owner` marker naming its pid, so the reaper stops guessing.
//
// All three directions are pinned: a marker naming a living pid is live and survives; a marker
// naming a pid that is gone is stale and is reaped; no marker at all is the pre-existing leaked
// case and is still reaped.
// ---------------------------------------------------------------------------

// A pid nothing answers for, established with the SAME probe the reaper uses rather than by
// spawning a child and reusing its pid. Windows recycles pids from a small pool, and several
// processes start between recording an exited child's pid and the CLI reading the marker, so
// that pid can come back to life and redden a correct tree.
//
// The search runs DOWNWARD from a high value, away from the low, roughly-sequential region the
// OS is currently handing out, which is what makes a hit here likely to stay dead. Residual,
// stated rather than papered over: nothing can reserve a pid that is not running, so a recycle
// between this call and the assertion remains possible — it is made unlikely, not impossible.
function deadPid() {
  for (let candidate = 0x3ffff; candidate > 0x10000; candidate -= 1) {
    try {
      process.kill(candidate, 0)
    } catch (err) {
      if (err.code === 'ESRCH') return candidate
    }
  }
  assert.fail('found no pid in the search range that is not running')
}

// ---------------------------------------------------------------------------
// The three fail-safe branches of `livePreviewPaths`, each pinned on its own.
//
// Unit tests with injected dependencies, deliberately. Two of the three cannot be staged end to
// end at all: EPERM needs a process owned by ANOTHER OS user, and EACCES/EBUSY on the marker
// needs a file this test user cannot read. Before these existed, replacing the EPERM branch with
// `void err` left the whole merged suite green — a fail-safe nothing was holding.
//
// All three say the same thing: an owner that cannot be RULED OUT is an owner. An unreaped
// preview costs the operator a directory; a followed junction costs them their build inputs.
// ---------------------------------------------------------------------------

const failing = (code) => () => { throw Object.assign(new Error(code), { code }) }

// An arbitrary uid the preview directory is "owned" by in the doubles below, and a second,
// distinct one for an entry planted by somebody else. Neither is tied to this test process's
// real uid — every comparison under test is directory-owner-vs-entry, not reader-vs-entry — so a
// real uid would only coincidentally, not reliably, differ from these. `process.getuid()` is
// undefined on win32 and would throw before the mechanism under test ever ran.
const OWNER_UID = 424242
const FOREIGN_UID = 999999

// A `stat` double that approves whatever it is asked about: a regular file whose uid is the
// preview directory's own. The marker is vetted before it is read, so a fixture that injects
// only `read` never reaches its own double — the preview directories these tests name do not
// exist on disk, and the default `lstat` would reject the marker before the branch under test
// could decide anything. Staging an approving owner keeps each test pinning the branch it names.
const vetted = async () => ({ uid: OWNER_UID, isFile: () => true })

test('a probe failure that is not ESRCH leaves the preview live', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-eperm')
  const read = async () => '4242\n'
  const stat = vetted
  // EPERM: the pid exists and belongs to another user, which is a gate this process may not
  // signal — not a gate that is gone.
  assert.deepEqual([...await livePreviewPaths([dir], { read, stat, probe: failing('EPERM') })], [dir])
  assert.deepEqual([...await livePreviewPaths([dir], { read, stat, probe: failing('EINVAL') })], [dir])
  // A probe error carrying no code at all is just as unresolved.
  assert.deepEqual([...await livePreviewPaths([dir], { read, stat, probe: () => { throw new Error('x') } })], [dir])
  // ESRCH is the one answer that really means gone, and it is the ONLY one.
  assert.deepEqual([...await livePreviewPaths([dir], { read, stat, probe: failing('ESRCH') })], [])
  // A probe that returns is a living owner.
  assert.deepEqual([...await livePreviewPaths([dir], { read, stat, probe: () => true })], [dir])
})

test('a marker that cannot be read leaves the preview live, and only a missing one does not', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-eacces')
  const probe = () => true
  const stat = vetted
  for (const code of ['EACCES', 'EPERM', 'EBUSY', 'EIO', 'EISDIR']) {
    assert.deepEqual(
      [...await livePreviewPaths([dir], { read: failing(code), stat, probe })],
      [dir],
      `${code} left the owner unknown and must not be read as no owner`,
    )
  }
  // ENOENT is the one that really means "no marker": a preview from before markers existed, or
  // one whose owner already released it. That is the pre-existing leaked case.
  assert.deepEqual([...await livePreviewPaths([dir], { read: failing('ENOENT'), stat, probe })], [])
})

test('a marker that will not parse leaves the preview live', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-garbage')
  // The probe would say ESRCH for anything it was handed, so a preview that survives here
  // survived on the parse branch alone.
  const probe = failing('ESRCH')
  const stat = vetted
  for (const raw of ['not-a-pid\n', '', '   ', '0\n', '-4\n', 'NaN']) {
    assert.deepEqual([...await livePreviewPaths([dir], { read: async () => raw, stat, probe })], [dir], `parsed ${JSON.stringify(raw)}`)
  }
  // A parseable, living pid still reaches the probe rather than short-circuiting.
  assert.deepEqual([...await livePreviewPaths([dir], { read: async () => '77\n', stat, probe: () => true })], [dir])
})

// The reaper and the owner have to agree on WHERE the marker is, and they share only the preview
// path. This pins that `livePreviewPaths` asks for the sibling scripts/merge-preview.mjs writes.
test('livePreviewPaths reads the same sibling path the owner writes', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-agree')
  const asked = []
  await livePreviewPaths([dir], { read: async (p) => { asked.push(p); return '1\n' }, stat: vetted, probe: () => true })
  assert.deepEqual(asked, [previewOwnerMarkerPath(dir)])
})

// ---------------------------------------------------------------------------
// The second kind of holder: a claim file sitting beside the owner marker, vetted before it is
// trusted rather than merely read.
//
// Every `stat` double below is deliberately platform-agnostic: it never calls
// `process.getuid()` (which is undefined on win32 and would throw before the mechanism under
// test ever ran, passing the assertion for the wrong reason or failing it for an unrelated one
// — either way the mechanism goes unpinned on that platform). Production compares a claim's uid
// against the PREVIEW DIRECTORY's owner uid, never against the reader's own, so a fixed
// synthetic uid pins the same branches on every platform the suite runs on.
// ---------------------------------------------------------------------------

// `OWNER_UID` and `FOREIGN_UID` are declared beside the marker doubles further up: the marker
// and the claims are vetted against the same operands, so one pair serves both.

test('a preview whose owner is dead but whose claim is live is not reaped', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-live')
  const live = await livePreviewPaths([dir], {
    read: async (p) => (p.endsWith('.4242') ? '4242\n' : '999999\n'),
    list: async () => [path.basename(previewOwnerMarkerPath(dir)), `${path.basename(previewOwnerMarkerPath(dir))}.4242`],
    stat: async () => ({ uid: OWNER_UID, isFile: () => true }),
    probe: (pid) => { if (pid !== 4242) { const e = new Error('no such process'); e.code = 'ESRCH'; throw e } },
  })
  assert.equal(live.has(dir), true)
})

test('a preview whose owner and every claim are dead is reaped', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-dead')
  const live = await livePreviewPaths([dir], {
    read: async () => '999999\n',
    list: async () => [path.basename(previewOwnerMarkerPath(dir)), `${path.basename(previewOwnerMarkerPath(dir))}.999998`],
    stat: async () => ({ uid: OWNER_UID, isFile: () => true }),
    probe: () => { const e = new Error('no such process'); e.code = 'ESRCH'; throw e },
  })
  assert.equal(live.has(dir), false)
})

test('an unreadable claim file leaves the preview live', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-eacces')
  const live = await livePreviewPaths([dir], {
    read: async (p) => {
      if (!p.endsWith('.4242')) { const e = new Error('no such file'); e.code = 'ENOENT'; throw e }
      const e = new Error('permission denied'); e.code = 'EACCES'; throw e
    },
    list: async () => [`${path.basename(previewOwnerMarkerPath(dir))}.4242`],
    stat: async () => ({ uid: OWNER_UID, isFile: () => true }),
    probe: () => { const e = new Error('no such process'); e.code = 'ESRCH'; throw e },
  })
  assert.equal(live.has(dir), true)
})

test('a listing that fails leaves the preview live', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-list-fails')
  const live = await livePreviewPaths([dir], {
    read: async () => { const e = new Error('no such file'); e.code = 'ENOENT'; throw e },
    list: async () => { const e = new Error('permission denied'); e.code = 'EACCES'; throw e },
    probe: () => { const e = new Error('no such process'); e.code = 'ESRCH'; throw e },
  })
  assert.equal(live.has(dir), true)
})

// A claim's ownership guarantee: only a claim owned by the PREVIEW DIRECTORY's own uid may keep
// a preview alive — never the reader's uid, which `sudo prune-run` runs as 0 while the
// legitimate claimant does not. Without the uid comparison, or comparing against the wrong
// operand, either test below fails: the foreign-uid claim would keep a dead-owner preview alive
// forever (a local denial-of-service via a planted claim file), and dropping the comparison
// entirely would be indistinguishable from always honouring the claim, which the second test
// alone cannot catch. Windows-void, in the same breath as the production comment: Node's fs
// reports uid 0 for every path on that platform, so a real foreign-uid claim there would read as
// owned regardless of this test, which is why this pin uses a synthetic uid rather than the
// process's real one — it pins the COMPARISON, not a guarantee this platform cannot keep.
test('a claim owned by a different uid is ignored, even naming a live pid', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-foreign-uid')
  const live = await livePreviewPaths([dir], {
    read: async (p) => {
      if (!p.endsWith('.4242')) { const e = new Error('no such file'); e.code = 'ENOENT'; throw e }
      return '4242\n'
    },
    list: async () => [`${path.basename(previewOwnerMarkerPath(dir))}.4242`],
    stat: async (p) => (p === dir ? { uid: OWNER_UID, isFile: () => false } : { uid: FOREIGN_UID, isFile: () => true }),
    // Would report the preview live if the foreign-uid claim were honoured either way.
    probe: () => true,
  })
  assert.equal(live.has(dir), false)
})

test('a claim owned by the same uid as the preview directory still keeps a live pid live', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-same-uid')
  const live = await livePreviewPaths([dir], {
    read: async (p) => {
      if (!p.endsWith('.4242')) { const e = new Error('no such file'); e.code = 'ENOENT'; throw e }
      return '4242\n'
    },
    list: async () => [`${path.basename(previewOwnerMarkerPath(dir))}.4242`],
    stat: async () => ({ uid: OWNER_UID, isFile: () => true }),
    probe: () => true,
  })
  assert.equal(live.has(dir), true)
})

// A claim entry that is not a REGULAR FILE — a directory, a symlink, a fifo — is ignored even
// when its uid matches, pinned on its own so dropping just the `isFile` half of the vetting
// check (and keeping the uid half) cannot go unnoticed.
test('a claim that is not a regular file is ignored even when its uid matches', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-not-a-file')
  const live = await livePreviewPaths([dir], {
    read: async (p) => {
      if (!p.endsWith('.4242')) { const e = new Error('no such file'); e.code = 'ENOENT'; throw e }
      return '4242\n'
    },
    list: async () => [`${path.basename(previewOwnerMarkerPath(dir))}.4242`],
    stat: async () => ({ uid: OWNER_UID, isFile: () => false }),
    // Would report the preview live if the non-regular claim were honoured either way.
    probe: () => true,
  })
  assert.equal(live.has(dir), false)
})

// The marker's own `lstat` answers ENOENT here — "no marker", the one answer that is not
// unknown — so the EACCES that decides this verdict can only be the CLAIM's.
test('a stat failure on a claim other than ENOENT leaves the preview live', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-stat-eacces')
  const live = await livePreviewPaths([dir], {
    read: async () => { const e = new Error('no such file'); e.code = 'ENOENT'; throw e },
    list: async () => [`${path.basename(previewOwnerMarkerPath(dir))}.4242`],
    stat: async (p) => {
      if (p === dir) return { uid: OWNER_UID, isFile: () => false }
      if (p === previewOwnerMarkerPath(dir)) { const e = new Error('no such file'); e.code = 'ENOENT'; throw e }
      const e = new Error('permission denied'); e.code = 'EACCES'; throw e
    },
    probe: () => { const e = new Error('no such process'); e.code = 'ESRCH'; throw e },
  })
  assert.equal(live.has(dir), true)
})

test('a claim released before it could be stat-ed does not keep the preview live', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-stat-enoent')
  const live = await livePreviewPaths([dir], {
    read: async () => { const e = new Error('no such file'); e.code = 'ENOENT'; throw e },
    list: async () => [`${path.basename(previewOwnerMarkerPath(dir))}.4242`],
    stat: async (p) => {
      if (p === dir) return { uid: OWNER_UID, isFile: () => false }
      const e = new Error('no such file'); e.code = 'ENOENT'; throw e
    },
    probe: () => { const e = new Error('no such process'); e.code = 'ESRCH'; throw e },
  })
  assert.equal(live.has(dir), false)
})

// The fifth fail-safe branch: the preview directory itself cannot be vetted against.
test('a stat failure on the preview directory itself leaves the preview live', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-dir-eacces')
  const live = await livePreviewPaths([dir], {
    read: async () => { const e = new Error('no such file'); e.code = 'ENOENT'; throw e },
    list: async () => [`${path.basename(previewOwnerMarkerPath(dir))}.4242`],
    stat: async (p) => {
      if (p === dir) { const e = new Error('permission denied'); e.code = 'EACCES'; throw e }
      return { uid: OWNER_UID, isFile: () => true }
    },
    probe: () => { const e = new Error('no such process'); e.code = 'ESRCH'; throw e },
  })
  assert.equal(live.has(dir), true)
})

// A preview directory that is already gone (ENOENT) leaves nothing to vet a claim against, so
// every candidate under it is ignored — not counted as unknown, not honoured either.
test('a preview directory that no longer exists causes any claim under it to be ignored rather than trusted', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-dir-gone')
  const live = await livePreviewPaths([dir], {
    read: async () => { const e = new Error('no such file'); e.code = 'ENOENT'; throw e },
    list: async () => [`${path.basename(previewOwnerMarkerPath(dir))}.4242`],
    stat: async (p) => {
      if (p === dir) { const e = new Error('no such file'); e.code = 'ENOENT'; throw e }
      return { uid: OWNER_UID, isFile: () => true }
    },
    // Would report the preview live if the unverifiable claim were, wrongly, honoured.
    probe: () => true,
  })
  assert.equal(live.has(dir), false)
})

// ---------------------------------------------------------------------------
// The OWNER MARKER is vetted the same way a claim is, and the listing is taken fresh for each
// preview rather than once per sweep.
//
// Injected doubles again, and for the reason the block above states: the entries these tests
// need — a marker that is a fifo, a marker owned by another local account, a marker whose
// `lstat` fails with EACCES — cannot be staged from this process. A fifo would be worse than
// unstageable: the read would park in open(2) with no reader on the other end and the test run
// would never finish. `stat`, `read`, `list` and `probe` exist precisely so those branches can
// be pinned without staging them.
// ---------------------------------------------------------------------------

// A fifo, a directory or a symlink planted at the marker's exact path — which is derived from
// the preview directory's name and nothing secret — must be IGNORED, not turned into `unknown`.
// `unknown` means live, so an ignored-vs-unknown mix-up here makes the preview unreapable
// forever by planting one entry. Pinned together with the read: a marker that fails vetting is
// never opened at all.
test('a marker that is not a regular file is ignored rather than making the preview unknown', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-marker-not-a-file')
  const readPaths = []
  const live = await livePreviewPaths([dir], {
    read: async (p) => { readPaths.push(p); return `${process.pid}\n` },
    // No claims at all, so the marker is the only candidate holder.
    list: async () => [],
    stat: async (p) => (p === dir
      ? { uid: OWNER_UID, isFile: () => false }
      : { uid: OWNER_UID, isFile: () => false }),
    // Would report the preview live if the unvetted marker were read and honoured.
    probe: () => true,
  })
  assert.equal(live.has(dir), false)
  assert.deepEqual(readPaths, [], 'a marker that failed vetting must never be opened')
})

// The uid half, on the marker. Same operands as the claim path: the marker's own uid against
// the PREVIEW DIRECTORY's, never against the reader's — `sudo prune-run` runs the reaper as uid
// 0 while the gate that legitimately owns the preview does not. Windows-void in the same breath
// as the production comment: Node's fs reports uid 0 for every path there, so a real
// foreign-uid marker would read as owned regardless of this test, which is why the uids here
// are synthetic and pin the COMPARISON rather than a guarantee that platform cannot keep.
test('a marker owned by a different uid than the preview directory is ignored', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-marker-foreign-uid')
  const readPaths = []
  const live = await livePreviewPaths([dir], {
    read: async (p) => { readPaths.push(p); return `${process.pid}\n` },
    list: async () => [],
    stat: async (p) => (p === dir
      ? { uid: OWNER_UID, isFile: () => false }
      : { uid: FOREIGN_UID, isFile: () => true }),
    probe: () => true,
  })
  assert.equal(live.has(dir), false)
  assert.deepEqual(readPaths, [], 'a foreign-uid marker must never be opened')
})

// Vetting a marker adds an `lstat` that can fail on its own, and its failure follows the
// unreadable-marker rule rather than the vetting rule: ENOENT is the one answer that means "no
// marker", everything else leaves the owner unknown, and unknown means live. The preview
// directory's own `lstat` succeeds here, so nothing but the marker's `lstat` can account for
// the verdict.
test('a marker whose lstat fails for a reason other than ENOENT leaves the preview live', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-marker-stat-eacces')
  const live = await livePreviewPaths([dir], {
    read: async () => { const e = new Error('no such file'); e.code = 'ENOENT'; throw e },
    list: async () => [],
    stat: async (p) => {
      if (p === dir) return { uid: OWNER_UID, isFile: () => false }
      const e = new Error('permission denied'); e.code = 'EACCES'; throw e
    },
    // Would report the preview reapable if the failed `lstat` were read as "no marker".
    probe: () => { const e = new Error('no such process'); e.code = 'ESRCH'; throw e },
  })
  assert.equal(live.has(dir), true)
})

// The happy path, so the three tests above cannot be satisfied by vetting that rejects
// everything: a regular file owned by the preview directory's uid IS read, and the live pid it
// names still holds the preview.
test('a vetted marker naming a live pid still holds the preview', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-marker-vetted')
  const readPaths = []
  const live = await livePreviewPaths([dir], {
    read: async (p) => { readPaths.push(p); return '4242\n' },
    list: async () => [],
    stat: async () => ({ uid: OWNER_UID, isFile: () => true }),
    probe: (pid) => { if (pid !== 4242) { const e = new Error('no such process'); e.code = 'ESRCH'; throw e } },
  })
  assert.equal(live.has(dir), true)
  assert.deepEqual(readPaths, [previewOwnerMarkerPath(dir)], 'a vetted marker is the one that gets opened')
})

// A preview directory that is GONE has no owner to compare a uid against, and the uid half of the
// vetting is skipped rather than failed: a regular-file marker naming a live pid still holds the
// preview. Without this the ENOENT case reaped a preview whose marker positively named a living
// owner — the one thing the whole function's contract says may never happen, since only ENOENT
// and ESRCH are answers that positively mean "no owner". The REGULAR-FILE half is not skipped
// with it, which the second half of this test pins: a fifo or a junction at that path is still
// never opened, so what the missing directory costs is the uid comparison alone.
//
// Claims are deliberately NOT part of this: with the directory gone they stay ignored, which is
// the behaviour on the base branch and is left exactly as it stands.
test('a marker naming a live pid still holds a preview whose directory is already gone', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-dir-gone-live-marker')
  const gone = (p) => (p === dir ? Promise.reject(Object.assign(new Error('no such file'), { code: 'ENOENT' })) : null)
  const readPaths = []
  const live = await livePreviewPaths([dir], {
    read: async (p) => { readPaths.push(p); return '4242\n' },
    list: async () => [],
    stat: async (p) => gone(p) ?? { uid: OWNER_UID, isFile: () => true },
    probe: (pid) => { if (pid !== 4242) { const e = new Error('no such process'); e.code = 'ESRCH'; throw e } },
  })
  assert.equal(live.has(dir), true, 'a live pid in the marker holds the preview even with no directory to vet against')
  assert.deepEqual(readPaths, [previewOwnerMarkerPath(dir)], 'the marker is the entry that gets opened')

  // Same missing directory, but the marker is not a regular file: still never opened, still not
  // live. A fifo here would park `read` in open(2) forever, which is exactly what must not
  // survive a missing preview directory.
  const notAFile = []
  const stillDead = await livePreviewPaths([dir], {
    read: async (p) => { notAFile.push(p); return '4242\n' },
    list: async () => [],
    stat: async (p) => gone(p) ?? { uid: OWNER_UID, isFile: () => false },
    probe: () => true,
  })
  assert.equal(stillDead.has(dir), false)
  assert.deepEqual(notAFile, [], 'a non-regular marker is not opened just because the directory is gone')
})

// The listing is taken once per PREVIEW, not once per sweep. Under the memo this function used
// to keep, the first preview's `list(parent)` result was reused for every later preview under
// the same parent, so a claim written after that call was invisible for the rest of the pass —
// and in production every preview is a direct child of the temp root, so one call covered them
// all. `list` here answers empty the first time and reports preview two's claim the second, the
// shape a claim written mid-pass has: under the memo the second call never happened and preview
// two was reaped with a live pid inside it.
test('a claim written after the first preview was examined is still seen for the next one', async () => {
  const parent = path.join(tmpdir(), 'tm-preview-midpass')
  const first = path.join(parent, 'preview1')
  const second = path.join(parent, 'preview2')
  const claimName = path.basename(previewClaimPath(second, 4242))
  let calls = 0
  const live = await livePreviewPaths([first, second], {
    read: async (p) => {
      if (p === path.join(parent, claimName)) return '4242\n'
      const e = new Error('no such file'); e.code = 'ENOENT'; throw e
    },
    // The claim appears between the first preview's listing and the second's.
    list: async () => { calls += 1; return calls === 1 ? [] : [claimName] },
    stat: async () => ({ uid: OWNER_UID, isFile: () => true }),
    probe: (pid) => { if (pid !== 4242) { const e = new Error('no such process'); e.code = 'ESRCH'; throw e } },
  })
  assert.equal(calls, 2, 'each preview gets its own listing')
  assert.equal(live.has(first), false, 'the first preview held nothing when it was examined')
  assert.equal(live.has(second), true, 'the claim written after the first listing still holds preview two')
})

// ---------------------------------------------------------------------------
// End-to-end, no injected dependencies at all: the default `read`, `list`, `stat` and `probe`
// bindings, exercised against a REAL preview directory, a REAL owner marker and a REAL claim
// file. Every test above supplies its own doubles, so none of them ever calls the defaults —
// these two are the only coverage those bindings have at all.
// ---------------------------------------------------------------------------

test('a real preview held by a real claim file survives even though its owner marker names a dead pid', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'tm-preview-realclaim-'))
  const preview = path.join(scratch, 'preview')
  await mkdir(preview)
  try {
    await writeFile(previewOwnerMarkerPath(preview), `${deadPid()}\n`, 'utf8')
    await writeFile(previewClaimPath(preview, process.pid), `${process.pid}\n`, 'utf8')
    const live = await livePreviewPaths([preview])
    assert.equal(live.has(preview), true)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

test('a real preview whose owner marker and real claim both name dead pids is reaped', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'tm-preview-realclaim-dead-'))
  const preview = path.join(scratch, 'preview')
  await mkdir(preview)
  try {
    const dead = deadPid()
    await writeFile(previewOwnerMarkerPath(preview), `${dead}\n`, 'utf8')
    await writeFile(previewClaimPath(preview, dead), `${dead}\n`, 'utf8')
    const live = await livePreviewPaths([preview])
    assert.equal(live.has(preview), false)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

// This is a FILE symlink (the target is `bait`, a regular file, not a directory), so `'junction'`
// — the type every other symlink in this file passes to stay cross-platform — is not an option:
// junctions are directory-only. With no type, `fs.promises.symlink` autodetects `'file'` against
// the existing target and creation then needs Developer Mode or an elevated shell on Windows;
// without either it rejects with EPERM, which would fail the fixture builder itself rather than
// skip, and take CI red on that leg for a reason unrelated to the behaviour under test. Same
// convention as tests/usage-store.test.mjs:624.
//
// Losing nothing by skipping, for a reason about the FIXTURE and not about the vetting: what
// this test needs is a file symlink, and win32 will not give an unprivileged process one. The
// earlier rationale here — that the uid half is a documented no-op on Windows, so no assertion
// is possible — named the wrong half. The bait below is deliberately owned by this process
// precisely so uid vetting cannot reject it; what rejects it is `!info.isFile()`, and THAT is
// not a no-op on Windows, where an unprivileged user can plant a junction with no privilege at
// all. Read the Windows-void note at scripts/cli.mjs as scoped to uid alone: it is not licence
// to put `!info.isFile()` behind a platform branch, which no leg of this matrix would catch.
const NO_FILE_SYMLINKS_ON_WIN32 = { skip: process.platform === 'win32' }

// The claim-vetting entry has to be read with `lstat`, never a symlink-following `stat`: a
// symlink under `previewClaimPrefix(dir)` pointing at a regular file this process owns, naming a
// LIVE pid, must still be ignored — because what a planted symlink CONTROLS is the link itself,
// never bound to a directory an attacker owns, and the entry `lstat` reports is a symlink, not a
// regular file. Neither `writeFile`-built real-fs test above can pin this: both build their
// claim directly, where `lstat` and a symlink-following `stat` cannot disagree. This one plants a
// symlink deliberately so they do.
test('livePreviewPaths does not follow a claim entry that is a symlink to a live-naming file', NO_FILE_SYMLINKS_ON_WIN32, async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'tm-preview-symlink-'))
  const preview = path.join(scratch, 'preview')
  await mkdir(preview)
  try {
    await writeFile(previewOwnerMarkerPath(preview), `${deadPid()}\n`, 'utf8')
    // The bait: an ordinary file, owned by this process (so uid vetting alone cannot reject it),
    // naming a pid that really is alive.
    const bait = path.join(scratch, 'bait')
    await writeFile(bait, `${process.pid}\n`, 'utf8')
    // The claim itself is a SYMLINK to the bait, not a copy of it.
    await symlink(bait, previewClaimPath(preview, 4242))
    const live = await livePreviewPaths([preview])
    assert.equal(live.has(preview), false)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

// THE `ownerGone` WAIVER STOPS AT THE MARKER. Three comments assert that boundary and nothing
// pinned it: the test above stubs `list` to return no claim names at all, so the claim loop is
// never entered with the preview directory missing, and a mutant reading
// `if (!info.isFile() || (!ownerGone && info.uid !== ownerUid)) continue` — waiving claim vetting
// exactly as the marker's is waived — kept the whole suite green.
//
// It is a real behaviour change and a dangerous one. With the directory gone the marker path is
// one guessable name, but the claim PREFIX admits unboundedly many, all free for any local user
// to plant at. Waiving the uid comparison there would let a planted claim naming a live pid force
// `live`, and a preview that is always live is a preview that can never be reaped — the exact
// direction the vetting section says a forged entry must never be able to force.
test('a claim under a preview whose directory is gone is still ignored, even naming a live pid', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-dir-gone-foreign-claim')
  const claimName = path.basename(previewClaimPath(dir, 4242))
  const readPaths = []
  const live = await livePreviewPaths([dir], {
    read: async (p) => { readPaths.push(p); return '4242\n' },
    list: async () => [claimName],
    stat: async (p) => {
      // The preview directory is gone, so there is no uid for a claim to be compared against.
      if (p === dir) { const e = new Error('no such file'); e.code = 'ENOENT'; throw e }
      // The marker is absent; the CLAIM is a regular file planted by somebody else.
      if (p === previewOwnerMarkerPath(dir)) { const e = new Error('no such file'); e.code = 'ENOENT'; throw e }
      return { uid: FOREIGN_UID, isFile: () => true }
    },
    // Would report the preview live if the planted claim were honoured.
    probe: () => true,
  })
  assert.equal(live.has(dir), false, 'a claim with no owner to vet against must not force live')
  assert.deepEqual(readPaths, [], 'an unvetted claim must never be opened')
})

// ---------------------------------------------------------------------------
// The default `openHolderEntry`: vetting and reading as ONE descriptor.
//
// These stage real entries and inject nothing, because the doubles cannot reach this at all — a
// double hands back an object, not a file descriptor, so injecting `read` selects the two-syscall
// stand-in and the atomicity goes unexercised. Everything below therefore uses the real bindings.
//
// What is pinned here is deterministic: a fifo, a directory and a symlink at the marker path are
// each refused, and refused as IGNORED rather than as `unknown`. What is NOT pinned here is the
// race itself — that a swap between vetting and reading cannot land — because staging it needs a
// competing writer looping on the name, which is not a test this suite should own. It was
// reproduced out of band against three revisions of this file and the result is recorded in the
// comment above `openHolderEntry`; it is not measured by anything below.
//
// TERMINATION is asserted for the fifo shapes, and it cannot be asserted in this process. A test
// that returns is evidence its `open(2)` did not park, but it is evidence only when it returns:
// drop `O_NONBLOCK` and the call never comes back, and since this suite runs with no per-test
// timeout `npm test` then hangs forever instead of failing. A per-test `{ timeout }` does not
// rescue it either — that reports `test timed out` while the parked threadpool request keeps the
// process alive, which was measured in this worktree. So the fifo cases run in a CHILD process
// under a bounded wait, and the parent asserts on how that child ended. A regression becomes a
// non-zero exit or a kill, both of which are verdicts, instead of a gate that consumes its whole
// budget and reports nothing.
// ---------------------------------------------------------------------------

// `mkfifo` is a POSIX utility with no Node binding and no Windows equivalent. Skipping there
// loses nothing this platform can answer: the entry a Windows attacker plants without privilege
// is a junction, which the directory case below covers.
const NO_FIFO_ON_WIN32 = { skip: process.platform === 'win32' }

// Ask a CHILD process whether a preview is live, under a hard wall-clock bound, and report how it
// ended rather than what it printed. Three outcomes, and each is a different failure:
//
//   exit 0        the preview was NOT live, and the child got there and exited     -> pass
//   exit 3        the child answered, and answered LIVE                            -> wrong verdict
//   killed        the child never answered inside the bound                        -> it parked
//
// The child is written to the same scratch directory as the fixture rather than shipped as a
// file: it exists only for the duration of one test, and a `.mjs` under the temp root is ESM
// whatever this repository's package.json says. It imports `livePreviewPaths` by URL from this
// test file's own location, so it is unambiguously the same source the in-process tests exercise.
const LIVE_PROBE_BUDGET_MS = 20000

async function previewLiveInChildProcess(scratch, preview) {
  const child = path.join(scratch, 'probe.mjs')
  const cliUrl = new URL('../scripts/cli.mjs', import.meta.url).href
  await writeFile(child, [
    `const { livePreviewPaths } = await import(${JSON.stringify(cliUrl)})`,
    `const live = await livePreviewPaths([${JSON.stringify(preview)}])`,
    `process.exit(live.has(${JSON.stringify(preview)}) ? 3 : 0)`,
    '',
  ].join('\n'), 'utf8')
  // spawnSync, not execFileSync: this must not throw on a non-zero exit, because distinguishing a
  // wrong verdict from a hang is the entire point. SIGKILL, not the default SIGTERM, because a
  // process parked inside a blocking open(2) is exactly the case where politeness is not wanted.
  return spawnSync(process.execPath, [child], {
    timeout: LIVE_PROBE_BUDGET_MS,
    killSignal: 'SIGKILL',
    encoding: 'utf8',
  })
}

test('a fifo planted at the marker path is refused, and the reader terminates', NO_FIFO_ON_WIN32, async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'tm-preview-fifo-'))
  const preview = path.join(scratch, 'preview')
  await mkdir(preview)
  try {
    // No writer will ever open the other end. Under a blocking open this never returns.
    execFileSync('mkfifo', [previewOwnerMarkerPath(preview)])
    const r = await previewLiveInChildProcess(scratch, preview)
    assert.equal(r.signal, null, `the reader had to be killed after ${LIVE_PROBE_BUDGET_MS}ms: it parked in open(2)`)
    assert.equal(r.status, 0, 'a fifo marker is IGNORED, not read and not unknown')
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

test('a directory planted at the marker path is refused', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'tm-preview-dirmarker-'))
  const preview = path.join(scratch, 'preview')
  await mkdir(preview)
  try {
    await mkdir(previewOwnerMarkerPath(preview))
    const live = await livePreviewPaths([preview])
    assert.equal(live.has(preview), false)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

// O_NOFOLLOW rejects a symlink at open(2) with ELOOP (EMLINK on macOS and the BSDs), and that
// rejection has to land as IGNORED. Mapping it to `unknown` would read as live and hand any local
// user a way to make a preview unreapable forever by planting one symlink — so this test fails in
// BOTH directions: it goes red if the symlink is followed (the bait names a live pid, so the
// preview would be live for the wrong reason) and red if the refusal is miscategorised as unknown
// (live again). The bait is owned by this process precisely so the uid half cannot be what
// rejects it.
test('a symlink planted at the marker path is ignored, not treated as unknown', NO_FILE_SYMLINKS_ON_WIN32, async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'tm-preview-linkmarker-'))
  const preview = path.join(scratch, 'preview')
  await mkdir(preview)
  try {
    const bait = path.join(scratch, 'bait')
    await writeFile(bait, `${process.pid}\n`, 'utf8')
    await symlink(bait, previewOwnerMarkerPath(preview))
    const live = await livePreviewPaths([preview])
    assert.equal(live.has(preview), false)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

// The same three shapes at a CLAIM path, because the claim read got the identical treatment and a
// fix applied to one and not the other would go unnoticed: every claim test above uses doubles,
// which never reach the fused open at all.
test('a fifo planted at a claim path is refused, and the reader terminates', NO_FIFO_ON_WIN32, async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'tm-preview-claimfifo-'))
  const preview = path.join(scratch, 'preview')
  await mkdir(preview)
  try {
    await writeFile(previewOwnerMarkerPath(preview), `${deadPid()}\n`, 'utf8')
    execFileSync('mkfifo', [previewClaimPath(preview, 4242)])
    const r = await previewLiveInChildProcess(scratch, preview)
    assert.equal(r.signal, null, `the reader had to be killed after ${LIVE_PROBE_BUDGET_MS}ms: it parked in open(2)`)
    assert.equal(r.status, 0, 'a fifo claim is IGNORED, not read and not unknown')
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

// The happy path against the real bindings, so none of the refusals above can be satisfied by an
// implementation that refuses everything: an ordinary marker this process owns, naming a live
// pid, is still opened through the same descriptor and still holds the preview.
test('a real regular-file marker naming a live pid is still read through the fused open', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'tm-preview-fused-ok-'))
  const preview = path.join(scratch, 'preview')
  await mkdir(preview)
  try {
    await writeFile(previewOwnerMarkerPath(preview), `${process.pid}\n`, 'utf8')
    const live = await livePreviewPaths([preview])
    assert.equal(live.has(preview), true)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// AN ENTRY THAT CANNOT BE OPENED IS STILL VETTED.
//
// None of these may inject `read`: doing so selects the by-path stand-in, which lstats and never
// opens, so it is STRUCTURALLY BLIND to every divergence below — it cannot tell an open failure
// from anything else because it never opens. Everything here runs against the fused default.
//
// `stat` IS injected in two of them, and only to answer for the preview DIRECTORY. A claim owned
// by somebody other than the preview's owner cannot be staged from one account, and the run this
// suite belongs to forbids reaching for a second one. Giving the directory a synthetic uid asks
// the same question — the comparison under test is directory-owner-versus-entry, never
// reader-versus-entry — while leaving the candidate entries entirely real, which is the half that
// has to be real for these to mean anything.
// ---------------------------------------------------------------------------

// The preview directory, per its double, is owned by nobody this process is. Every real entry
// planted below is therefore a foreign-owned candidate.
const foreignOwnerOf = (dir) => async (p) => (
  p === dir ? { uid: FOREIGN_UID, isFile: () => false } : lstat(p)
)

// A UNIX SOCKET at a claim name: open(2) refuses it with ENXIO, and `lstat` says it is a socket.
// Judged by what it IS, it is not a regular file, so it is IGNORED. Judged by its errno it would
// be `unknown`, and `unknown` means live — which is a preview no one can ever reap, produced by
// planting one socket. Node unlinks a unix socket path on `close`, so the server stays listening
// across the call: closing it during setup would leave ENOENT and this test would pass while
// measuring nothing.
// The kernel copies a unix socket's path into `sun_path`, which is 108 bytes on Linux and 104 on
// macOS and the BSDs. Over that, `listen` fails with EINVAL — and this suite's socket path is
// built from `tmpdir()`, which is the ENVIRONMENT's: a 77-byte `TMPDIR` with nothing hostile in it
// is enough to turn the test below red, and macOS's default `/var/folders/xx/<24>/T` already
// spends most of the budget before this suite adds a name. Measured: with `/tmp` the claim path
// is 60 bytes, so a default Linux run has room to spare and a long `TMPDIR` has none.
//
// 104 rather than 108, so the bound is the smallest of the three target platforms rather than
// this one's.
const SUN_PATH_MAX = 104

// The first candidate base whose resulting claim path fits, or null when none does. Returning
// null rather than the shortest candidate is deliberate: a socket path that does not fit cannot
// be listened on at all, and a test that quietly used a too-long one would report EINVAL as
// though the code under test had produced it.
const socketScratchBase = (candidates, claimPathFor) => candidates.find((b) => claimPathFor(b).length < SUN_PATH_MAX) ?? null

test('the socket scratch base is chosen to fit sun_path, not taken on faith', () => {
  const claimPathFor = (base) => previewClaimPath(path.join(base, 'tm-preview-socket-AbCdEf', 'preview'), 4242)
  const tooLong = '/tmp/' + 'a'.repeat(90)
  assert.equal(claimPathFor(tooLong).length > SUN_PATH_MAX, true, 'the fixture base is not actually too long, so this test proves nothing')
  assert.equal(socketScratchBase([tooLong, '/tmp'], claimPathFor), '/tmp')
  // Order is preserved among bases that fit: the environment's own choice wins when it can.
  assert.equal(socketScratchBase(['/tmp', '/var/tmp'], claimPathFor), '/tmp')
  // Nothing fits: the caller must be told, not handed a path that cannot be bound.
  assert.equal(socketScratchBase([tooLong], claimPathFor), null)
})

test('a unix socket planted at a claim name is ignored, not treated as unknown', NO_FIFO_ON_WIN32, async () => {
  // `/tmp` as the fallback rather than a second `mkdtemp` under the same root: what has to shrink
  // is the BASE, and on every POSIX target `/tmp` is the shortest one that certainly exists. The
  // environment's own `tmpdir()` is tried first, so a sandbox that redirects it keeps its choice
  // whenever the path still fits.
  const claimPathFor = (base) => previewClaimPath(path.join(base, 'tm-preview-socket-AbCdEf', 'preview'), 4242)
  const base = socketScratchBase([tmpdir(), '/tmp'], claimPathFor)
  assert.notEqual(base, null, `no temp base short enough to bind a unix socket under: sun_path is ${SUN_PATH_MAX} bytes and tmpdir() is ${tmpdir()}`)
  const scratch = await mkdtemp(path.join(base, 'tm-preview-socket-'))
  const preview = path.join(scratch, 'preview')
  await mkdir(preview)
  const server = net.createServer()
  try {
    await writeFile(previewOwnerMarkerPath(preview), `${deadPid()}\n`, 'utf8')
    await new Promise((resolve, reject) => {
      server.listen(previewClaimPath(preview, 4242), resolve)
      server.on('error', reject)
    })
    const live = await livePreviewPaths([preview])
    assert.equal(live.has(preview), false)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await rm(scratch, { recursive: true, force: true })
  }
})

// THE DECISIVE PAIR. Same planted claim, same live pid, one chmod apart: mode 0644 is refused by
// the uid comparison on the descriptor, and mode 0000 cannot be opened at all and must be refused
// by the same comparison on the path. Without the fallback the second one is `unknown` and the
// preview is live forever — any local user can read a `tm-preview-XXXXXX` name out of a
// world-readable temp root, plant a claim name, chmod it away, and the preview is never reaped.
// Running both in one test is what makes it a control: if vetting were dropped altogether both
// would be live, and if it were reached only on the openable path only the second would be.
test('a foreign-owned claim is ignored whether or not it can be opened', NO_FIFO_ON_WIN32, async () => {
  for (const mode of [0o644, 0o000]) {
    const scratch = await mkdtemp(path.join(tmpdir(), 'tm-preview-foreign-mode-'))
    const preview = path.join(scratch, 'preview')
    await mkdir(preview)
    try {
      await writeFile(previewOwnerMarkerPath(preview), `${deadPid()}\n`, 'utf8')
      const claim = previewClaimPath(preview, process.pid)
      // Names a pid that really is running, so nothing but the vetting can reject it.
      await writeFile(claim, `${process.pid}\n`, 'utf8')
      await chmod(claim, mode)
      const live = await livePreviewPaths([preview], { stat: foreignOwnerOf(preview) })
      assert.equal(live.has(preview), false, `mode ${mode.toString(8)} must not force live`)
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }
})

// THE OTHER DIRECTION, and the reason the errno cannot be allowed to decide. This marker is a
// regular file owned by the preview directory's own owner — a legitimate holder's record —
// naming a pid that is alive, and it simply cannot be read. That is `unknown`, and `unknown` is
// live. A fix that mapped EACCES to `ignored` would pass every test above and reap a preview with
// its owner still working in it, which is the destructive direction this whole function exists to
// refuse.
test('an unreadable marker this process owns still leaves the preview live', NO_FIFO_ON_WIN32, async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'tm-preview-own-000-'))
  const preview = path.join(scratch, 'preview')
  await mkdir(preview)
  const marker = previewOwnerMarkerPath(preview)
  try {
    await writeFile(marker, `${process.pid}\n`, 'utf8')
    await chmod(marker, 0o000)
    const live = await livePreviewPaths([preview])
    assert.equal(live.has(preview), true, 'a holder that cannot be ruled out is a holder')
  } finally {
    await chmod(marker, 0o644).catch(() => {})
    await rm(scratch, { recursive: true, force: true })
  }
})

// THE FOURTH ROW OF THE FALLBACK TABLE: an entry that is GONE by the time the fallback looks.
//
// The other three rows are pinned by the real-filesystem tests above — a rejected predicate, an
// accepted one that could not be read, and a fallback `lstat` that fails some other way. This one
// says an entry which vanished between the failed open and the fallback `lstat` is `missing`, not
// `unknown`, and nothing held it: mutating that arm to `'unknown'` flips `livePreviewPaths` from
// reaping the preview to keeping it live, with the whole suite still green.
//
// DOUBLES, deliberately, and the alternative is worth naming: staging this for real means winning
// a race against the filesystem — the entry has to survive the open and be unlinked before the
// lstat a few microseconds later — which is not a test, it is a coin flip that usually lands on
// the branch above. Injecting `read` selects the by-path stand-in, so `stat` is asked twice for
// the same path and can answer differently the second time, which is exactly the sequence the
// fused path produces when `openFile` throws and the fallback runs. The ARM is the same code
// either way; only what makes it fire is synthetic.
test('an entry that disappears between the failed open and the fallback lstat is missing, not unknown', async () => {
  const dir = path.join(tmpdir(), 'tm-preview-vanished')
  const marker = previewOwnerMarkerPath(dir)
  let markerStats = 0
  const live = await livePreviewPaths([dir], {
    // Injected only to select the by-path stand-in; it must never be reached, because the entry
    // is never successfully opened.
    read: async () => { assert.fail('an entry that could not be opened must not be read') },
    list: async () => [],
    stat: async (p) => {
      if (p === dir) return { uid: OWNER_UID, isFile: () => false }
      if (p !== marker) { const e = new Error('no such file'); e.code = 'ENOENT'; throw e }
      markerStats += 1
      // First look: the entry is there but cannot be opened, so the fallback runs.
      if (markerStats === 1) { const e = new Error('permission denied'); e.code = 'EACCES'; throw e }
      // Second look: it has been released in between. That is "not there", not "unresolved".
      const e = new Error('no such file'); e.code = 'ENOENT'; throw e
    },
    // Would report the preview live if anything here were read and honoured.
    probe: () => true,
  })
  assert.equal(markerStats, 2, 'the fallback has to look again; one look means it never ran')
  assert.equal(live.has(dir), false, 'a vanished entry is no holder at all, so nothing keeps this preview')
})

// The flag word is computed in one place so that a platform missing either constant can be
// DETECTED rather than silently ORed into 0. That collapse is the whole hazard: `undefined |
// undefined` is 0, so an inlined OR of two absent flags opens with O_RDONLY alone — following
// symlinks, with no non-blocking guarantee — and the vetting goes blind without failing.
//
// Pinned against synthetic constants objects, because a platform carrying both flags cannot
// exercise the guard from its own `fs.constants`. That `fs.constants` is platform-conditional at
// all is checkable here and is checked below — and on win32, where O_NOFOLLOW is one of the
// absent names, the guard is exercised for real by the last assertion rather than by a stand-in.
test('the fused open refuses to build a flag word from constants it does not have', () => {
  const full = { O_RDONLY: 0, O_NONBLOCK: 2048, O_NOFOLLOW: 131072 }
  assert.equal(fusedHolderOpenFlags(full), 0 | 2048 | 131072)
  // Either one missing is a refusal, not a narrower flag word.
  assert.equal(fusedHolderOpenFlags({ O_RDONLY: 0, O_NONBLOCK: 2048 }), null)
  assert.equal(fusedHolderOpenFlags({ O_RDONLY: 0, O_NOFOLLOW: 131072 }), null)
  assert.equal(fusedHolderOpenFlags({ O_RDONLY: 0 }), null)
  // The collapse this guard exists to prevent, stated as the arithmetic it is.
  assert.equal(undefined | undefined, 0)
  // `fs.constants` really does vary by platform, so a guard on presence is not theoretical:
  // O_SYMLINK is a macOS flag and is absent here.
  assert.equal(typeof fsConstants.O_SYMLINK, process.platform === 'darwin' ? 'number' : 'undefined')
  // And what THIS platform carries decides which door the vetting takes. On posix both names are
  // present, so the fused open is what the tests above exercised. On win32 O_NOFOLLOW is absent,
  // the guard refuses rather than collapsing to a bare O_RDONLY, and `livePreviewPaths` reads by
  // path instead — the branch at `openHolder`. This is the one leg of the suite that observes the
  // missing name on-platform rather than assuming it.
  if (process.platform === 'win32') assert.equal(fusedHolderOpenFlags(), null)
  else assert.equal(typeof fusedHolderOpenFlags(), 'number')
})

// The trailing dot in `previewClaimPrefix` is load-bearing (see scripts/merge-preview.mjs for
// why): without it, one preview's prefix also matches a SIBLING preview's claim whenever one
// directory's name is a literal prefix of the other's, e.g. "preview" and "preview2". Two
// previews sharing one parent is also the only way to exercise two listings of the SAME
// directory — every other test in this file passes `livePreviewPaths` a single-element array.
test('a claim under one preview in a shared parent is not attributed to a sibling preview', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'tm-preview-siblings-'))
  const preview = path.join(scratch, 'preview')
  const sibling = path.join(scratch, 'preview2')
  await mkdir(preview)
  await mkdir(sibling)
  try {
    await writeFile(previewOwnerMarkerPath(preview), `${deadPid()}\n`, 'utf8')
    await writeFile(previewOwnerMarkerPath(sibling), `${deadPid()}\n`, 'utf8')
    // Only the SIBLING holds a live claim; `preview` itself holds none of its own.
    await writeFile(previewClaimPath(sibling, process.pid), `${process.pid}\n`, 'utf8')
    const live = await livePreviewPaths([preview, sibling])
    assert.equal(live.has(preview), false, "a sibling's claim must not keep this preview alive")
    assert.equal(live.has(sibling), true, "the sibling's own claim must still keep it alive")
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
})

// Each preview is listed against its OWN parent, and the test above cannot pin that because both
// its previews share one parent — a lookup against a constant directory instead of `dir`'s parent
// would pass it unnoticed. `previewCandidates` is not guaranteed a shared parent in production
// either: scripts/prune.mjs's `under()` admits any path strictly inside the temp root, not only
// direct children. Two previews under two DIFFERENT parents are the only way to pin which
// directory is listed: if one parent's listing were ever used for another preview's lookup, a
// live claim under the second parent would go unseen, that preview would read as leaked, and
// `git worktree remove --force` would follow its junctions — the exact outcome this whole
// function exists to prevent. This stood as a guard on the per-parent listing memo and still
// holds now the memo is gone, because the failure it describes is about the DIRECTORY listed,
// not about reuse.
test('previews under different parents are each listed against their own parent', async () => {
  const scratchA = await mkdtemp(path.join(tmpdir(), 'tm-preview-parentA-'))
  const scratchB = await mkdtemp(path.join(tmpdir(), 'tm-preview-parentB-'))
  const leaked = path.join(scratchA, 'preview')
  const claimed = path.join(scratchB, 'preview')
  await mkdir(leaked)
  await mkdir(claimed)
  try {
    // `leaked` carries no marker and no claim at all — an ordinary leaked preview, and the FIRST
    // one processed, so its parent's listing is whatever primes the memo.
    await writeFile(previewOwnerMarkerPath(claimed), `${deadPid()}\n`, 'utf8')
    await writeFile(previewClaimPath(claimed, process.pid), `${process.pid}\n`, 'utf8')
    const live = await livePreviewPaths([leaked, claimed])
    assert.equal(live.has(leaked), false)
    assert.equal(live.has(claimed), true, "claimed's own claim, under its OWN parent, must still be found")
  } finally {
    await rm(scratchA, { recursive: true, force: true })
    await rm(scratchB, { recursive: true, force: true })
  }
})

test('prune-run leaves a preview whose marker names a running process', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writePruneManifest(root, g)
    await withLeakedPreview(g, 'owned', async (preview) => {
      await writeFile(previewOwnerMarkerPath(preview), `${process.pid}\n`, 'utf8')
      lines.length = 0
      const code = await runCli(
        ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'],
        io,
      )
      assert.equal(code, 0)
      assert.equal(hasWorktree(root, path.basename(preview)), true, 'a live preview must not be removed')
      assert.equal(await pathExists(preview), true)
      const out = lines.join('\n')
      assert.match(out, /a gate owns this preview right now/)
      assert.doesNotMatch(out, /removed leaked preview/)
    })
  })
})

// The destructive direction, staged the way it actually happens: the live preview holds a
// junction into a THROWAWAY fixture standing in for the repository's real node_modules.
//
// WHAT EACH ASSERTION IS WORTH, since the canary is the eye-catching one and the weakest. The
// canary does fail when a junction is really followed, but it is NOT coupled to liveness: with
// liveness alone disabled, the link sweep unlinks the junction before the removal and the canary
// survives anyway — the sweep is the outer layer, and it is already pinned elsewhere. What this
// test holds is the two assertions below it: the worktree is still registered, and its junction
// is still THERE, unswept, because a live preview is not reached at all. Those are what fail
// when liveness goes. The canary stands as defence in depth, and as the thing that would fire
// if both layers went at once.
test('prune-run does not reach through a live preview’s junction into its target', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writePruneManifest(root, g)
    const target = await mkdtemp(path.join(tmpdir(), 'tm-live-canary-'))
    await writeFile(path.join(target, 'canary.txt'), 'alive', 'utf8')
    try {
      await withLeakedPreview(g, 'ownedlink', async (preview) => {
        await writeFile(previewOwnerMarkerPath(preview), `${process.pid}\n`, 'utf8')
        await symlink(target, path.join(preview, 'node_modules'), 'junction')
        lines.length = 0
        await runCli(
          ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'],
          io,
        )
        assert.equal(await pathExists(path.join(target, 'canary.txt')), true)
        assert.equal(hasWorktree(root, path.basename(preview)), true)
        // Not swept either: the links belong to a gate that is still using them.
        assert.equal(await pathExists(path.join(preview, 'node_modules')), true)
      })
    } finally {
      await rm(target, { recursive: true, force: true })
    }
  })
})

test('prune-run reaps a preview whose marker names a pid that is gone', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writePruneManifest(root, g)
    await withLeakedPreview(g, 'stale', async (preview) => {
      await writeFile(previewOwnerMarkerPath(preview), `${deadPid()}\n`, 'utf8')
      lines.length = 0
      const code = await runCli(
        ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'],
        io,
      )
      assert.equal(code, 0)
      assert.equal(hasWorktree(root, path.basename(preview)), false, 'a stale marker is not an owner')
      assert.match(lines.join('\n'), /removed leaked preview/)
    })
  })
})

// The pre-existing case, restated so the marker cannot be read as a licence requirement: a
// killed gate from before this change wrote no marker, and its preview must still be reapable.
test('prune-run still reaps a preview carrying no marker at all', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writePruneManifest(root, g)
    await withLeakedPreview(g, 'unmarked', async (preview) => {
      lines.length = 0
      const code = await runCli(
        ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'],
        io,
      )
      assert.equal(code, 0)
      assert.equal(hasWorktree(root, path.basename(preview)), false)
      assert.match(lines.join('\n'), /removed leaked preview/)
    })
  })
})

// The fail-safe branch for an unparseable marker. When the answer is unknown the preview is NOT
// reaped: leaving disk behind costs the operator a directory, and following a junction costs
// them their build inputs. Deleting this branch leaves every other preview test green.
test('prune-run treats an unreadable marker as live rather than as absent', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writePruneManifest(root, g)
    for (const [name, contents] of [['garbage', 'not-a-pid\n'], ['empty', ''], ['zero', '0\n'], ['negative', '-4\n']]) {
      await withLeakedPreview(g, `marker-${name}`, async (preview) => {
        await writeFile(previewOwnerMarkerPath(preview), contents, 'utf8')
        lines.length = 0
        const code = await runCli(
          ['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root, '--yes'],
          io,
        )
        assert.equal(code, 0)
        assert.equal(
          hasWorktree(root, path.basename(preview)),
          true,
          `a ${name} marker leaves the owner unknown, and an unknown owner is not reaped`,
        )
        assert.match(lines.join('\n'), /a gate owns this preview right now/)
      })
    }
  })
})

// The dry run must report the same refusal it would act on. A plan that lists a live preview
// under "leaked merge previews" and then declines to remove it with `--yes` would be a report
// contradicting the command that follows it.
test('prune-run’s dry run reports a live preview as owned, not as leaked', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writePruneManifest(root, g)
    await withLeakedPreview(g, 'drylive', async (preview) => {
      await writeFile(previewOwnerMarkerPath(preview), `${process.pid}\n`, 'utf8')
      lines.length = 0
      await runCli(['prune-run', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
      const out = lines.join('\n')
      assert.match(out, /a gate owns this preview right now/)
      assert.doesNotMatch(out, /leaked merge previews/)
    })
  })
})
