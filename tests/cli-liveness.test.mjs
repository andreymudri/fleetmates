import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
  readFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { runCli, newestMtime, MAX_WALK_ENTRIES, idRefusal, MAX_RUN_ID_BYTES, MAX_TASK_ID_BYTES } from '../scripts/cli.mjs'
import {
  PLAN,
  git,
  hasWorktree,
  withRepo,
  readStatus,
  writeEnforcementManifest,
  PLAN_WITH_SECTIONS,
  assertNoForgedTerminalWrite,
  CLI_C1_FORGERY,
  writeReviewManifest,
  PLAN_WITH_DESTINATION_AND_FOG,
  readPlan,
  CLI_SOURCE,
  stateModule,
} from './cli-fixtures.mjs'

// `liveness` reads two signals off git and the filesystem — a branch tip's committer date and the
// newest mtime under the worktree holding that branch. A commit dated in the past is how a stalled
// teammate is reproduced without waiting for one.
function commitAt(root, message, isoDate) {
  execFileSync('git', ['commit', '--quiet', '-m', message], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GIT_COMMITTER_DATE: isoDate, GIT_AUTHOR_DATE: isoDate },
  })
}

test('liveness exits 0 when the current phase’s teammate has just committed', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /liveness \(stale after 20m\)/)
    assert.match(out, /T1.*working/)
    // Phase 2 is not dispatched yet, so T2 is not a row: reporting an undispatched task at all
    // would put "not started" beside every teammate on every heartbeat of a phased run.
    assert.doesNotMatch(out, /^T2/m)
    assert.equal(code, 0)
  })
})

// An old tip and NO registered worktree is not a measured stall: nothing looked at whether files
// are being edited. It happens on a dispatch made without `isolation: "worktree"`, and on a
// teammate working in the main worktree — where reporting exit 1 fired the hang alarm on the first
// heartbeat while the teammate was working and had simply not committed yet.
test('liveness reports a branch with no registered worktree as unknown, not as a measured stall', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    commitAt(root, 'T1 work', '2001-02-03T04:05:06Z')
    g(['checkout', '--quiet', 'run-branch'])
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /T1.*unknown/)
    assert.doesNotMatch(out, /stalled/)
    assert.match(out, /no worktree/)
    assert.equal(code, 2)
  })
})

test('liveness reads a fresh worktree as working even when the tip is old', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    commitAt(root, 'T1 work', '2001-02-03T04:05:06Z')
    g(['checkout', '--quiet', 'run-branch'])
    // The worktree holding the branch is where a mid-edit teammate's freshness lives; the branch
    // tip says nothing about it.
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', wt, 'fleetmates/r1/T1'])
    await writeFile(path.join(wt, 'a.mjs'), 'export const a = 2\n', 'utf8')
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    assert.match(lines.join('\n'), /T1.*working/)
    assert.equal(code, 0)
    g(['worktree', 'remove', '--force', wt])
  })
})

test('liveness exits 2 on a --stale that is not a positive number', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    for (const value of ['0', '-5', 'soon']) {
      lines.length = 0
      const code = await runCli(
        ['liveness', '--run', 'r1', '--plan', 'plan.md', '--stale', value, '--root', root],
        io,
      )
      assert.equal(code, 2, `--stale ${value} must be refused`)
      assert.match(lines.join('\n'), /--stale takes a positive number of minutes/)
    }
  })
})

// A bare `--stale` parses as boolean true, and `Number(true)` is 1 — a one-minute window would
// call every teammate stalled while reading as a deliberate setting.
test('liveness refuses a bare --stale rather than reading it as one minute', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--stale', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /--stale takes a positive number of minutes/)
  })
})

test('liveness exits 2 when the plan cannot be read', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'nope.md', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /cannot read the plan at nope\.md/)
  })
})

test('liveness requires --run and --plan', async () => {
  await withRepo(async ({ io, lines }) => {
    const code = await runCli(['liveness'], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /missing required argument/)
    assert.match(lines.join('\n'), /--run/)
    assert.match(lines.join('\n'), /--plan/)
  })
})

test('liveness refuses an unknown flag rather than ignoring it', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(
      ['liveness', '--run', 'r1', '--plan', 'plan.md', '--stail', '30', '--root', root],
      io,
    )
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /stail/)
  })
})

// Ages every file under a worktree so the mtime half of the report reads stale. Without this the
// only reachable stalled shape is a task with no worktree at all — and every real teammate has
// one, so the production shape would go untested.
async function ageTree(dir, whenMs) {
  const when = new Date(whenMs)
  const stack = [dir]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const entry of await readdir(current, { withFileTypes: true })) {
      if (entry.name === '.git') continue
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) { stack.push(full); continue }
      await utimes(full, when, when)
    }
  }
}

// The production shape: a teammate that has a worktree, has not committed for hours, and has not
// touched a file in it either. `newestMtime` returning `floored: true` for every real worktree
// would make this exit 0 — the report's only failure signal, silently disarmed.
test('liveness exits 1 for a teammate whose worktree is registered but entirely stale', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    commitAt(root, 'T1 work', '2001-02-03T04:05:06Z')
    g(['checkout', '--quiet', 'run-branch'])
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', wt, 'fleetmates/r1/T1'])
    await ageTree(wt, Date.now() - 6 * 60 * 60 * 1000)
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /T1.*stalled/)
    assert.doesNotMatch(out, /\(floor\)/, 'a worktree of a handful of files is measured, not floored')
    assert.equal(code, 1)
    g(['worktree', 'remove', '--force', wt])
  })
})

// A finished run has no open phase, and every task branch on it is old by construction. Reported
// as rows, that is a full board of "stalled" and exit 1 — the supervision skill's signal for a
// hung teammate, raised on a run whose teammates all returned.
test('liveness reports an integrated run as finished rather than as a fleet of stalls', async () => {
  await withRepo(async ({ root, io, lines, git: g }) => {
    // A one-task plan, committed on the base branch so it is readable at the anchor: with its
    // single phase integrated there is no open phase left at all.
    g(['checkout', '--quiet', 'main'])
    await writeFile(path.join(root, 'solo.md'), '### Task 1: A\n\n**Files:**\n- Create: `a.mjs`\n', 'utf8')
    g(['add', 'solo.md'])
    g(['commit', '--quiet', '-m', 'solo plan'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', '--no-ff', '-m', 'carry the plan', 'main'])
    await runCli(['init-run', path.join(root, 'solo.md'), '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    commitAt(root, 'T1 work', '2001-02-03T04:05:06Z')
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', '--no-ff', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'solo.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /every phase of run r1 is integrated/)
    assert.doesNotMatch(out, /stalled/)
    assert.equal(code, 0)
  })
})

// The state `doctor` exists to survive: the main worktree parked on the base branch. Swallowed,
// the derivation failure produced a byte-identical full-board stall report and exit 1.
test('liveness says the current phase could not be derived instead of reporting a false stall', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    commitAt(root, 'T1 work', '2001-02-03T04:05:06Z')
    g(['checkout', '--quiet', 'main'])
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /could not derive the current phase/)
    assert.match(out, /both 'main'/)
    assert.doesNotMatch(out, /stalled/)
    assert.equal(code, 2)
  })
})

// The other way no phase is named: `derivePhase` refuses to guess when a later phase is integrated
// and an earlier one is not. It reaches this command as `phaseError` on a successful derivation,
// which is a different branch from the throw above and would otherwise go unreported the same way.
test('liveness surfaces a phase-derivation error rather than reporting every task in the run', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    // T2 is phase 2; integrating it while phase 1 is still open is the shape derivePhase refuses.
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T2'])
    await writeFile(path.join(root, 'b.mjs'), 'export const b = 1\n', 'utf8')
    g(['add', 'b.mjs'])
    commitAt(root, 'T2 work', '2001-02-03T04:05:06Z')
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', '--no-ff', '-m', 'integrate T2', 'fleetmates/r1/T2'])
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /could not derive the current phase/)
    assert.match(out, /not integrated but a later phase is/)
    assert.doesNotMatch(out, /stalled/)
    assert.equal(code, 2)
  })
})

// The cap is pinned with real entries rather than an injected one: the claim in the comment above
// `newestMtime` is about the number the code actually walks with, and a cap the test supplies
// cannot say anything about the default the CLI runs with. 5001 empty files cost about a second.
test('newestMtime floors the walk at MAX_WALK_ENTRIES and says so', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tm-walk-'))
  try {
    await Promise.all(
      Array.from({ length: MAX_WALK_ENTRIES + 1 }, (_, i) => writeFile(path.join(dir, `f${i}`), '', 'utf8')),
    )
    const walked = await newestMtime(dir)
    assert.equal(walked.floored, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('newestMtime measures a tree under the cap rather than flooring it', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tm-walk-'))
  try {
    await mkdir(path.join(dir, 'nested'), { recursive: true })
    await writeFile(path.join(dir, 'a'), '', 'utf8')
    await writeFile(path.join(dir, 'nested', 'b'), '', 'utf8')
    const walked = await newestMtime(dir)
    assert.equal(walked.floored, false)
    assert.ok(walked.at > 0, 'a measured tree carries the newest mtime it found')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// `.git` is skipped by name, so a linked worktree's `.git` FILE is skipped too — a checkout that
// rewrites it must not read as a teammate editing its own code. It is the ONE hardcoded skip:
// git never reports `.git` as ignored, because it is not ignored, it is simply not part of the
// working tree. Everything else is the project's own .gitignore, supplied by the caller.
test('newestMtime skips .git whether it is a file or a directory', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tm-walk-'))
  try {
    await writeFile(path.join(dir, 'kept'), '', 'utf8')
    await utimes(path.join(dir, 'kept'), new Date(1_000_000_000_000), new Date(1_000_000_000_000))
    // Newer than `kept` by construction: if it were walked, `at` would be the recent one.
    await writeFile(path.join(dir, '.git'), 'gitdir: elsewhere\n', 'utf8')
    const walked = await newestMtime(dir)
    assert.equal(walked.at, 1_000_000_000_000)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// The ignored set comes from git, so a project's own .gitignore prunes the walk. Both shapes git
// reports have to work: a whole directory (trailing slash) and a single file.
test('newestMtime prunes the paths git reports as ignored, directory or file', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tm-walk-'))
  try {
    await writeFile(path.join(dir, 'kept'), '', 'utf8')
    await utimes(path.join(dir, 'kept'), new Date(1_000_000_000_000), new Date(1_000_000_000_000))
    await mkdir(path.join(dir, 'dist', 'deep'), { recursive: true })
    await writeFile(path.join(dir, 'dist', 'deep', 'bundle.js'), '', 'utf8')
    await writeFile(path.join(dir, 'debug.log'), '', 'utf8')
    const walked = await newestMtime(dir, { ignored: new Set(['dist/', 'debug.log']) })
    assert.equal(walked.at, 1_000_000_000_000)
    assert.equal(walked.floored, false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// Both branches that swallow a filesystem error. `git worktree list` reports a worktree whose
// directory was deleted without `git worktree prune`, and `worktrees()` does not filter those —
// so the walk is handed a path that is not there on a state git produces routinely.
test('newestMtime reports no measurement for a directory that is gone rather than rejecting', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tm-walk-'))
  await rm(dir, { recursive: true, force: true })
  const walked = await newestMtime(dir)
  assert.deepEqual(walked, { at: null, floored: false })
})

// An entry readdir lists and stat cannot resolve: a link whose target was removed. `stat` follows
// the link, so this is the vanished-mid-walk shape made deterministic.
test('newestMtime skips an entry it cannot stat rather than rejecting', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tm-walk-'))
  try {
    await writeFile(path.join(dir, 'kept'), '', 'utf8')
    await utimes(path.join(dir, 'kept'), new Date(1_000_000_000_000), new Date(1_000_000_000_000))
    const target = path.join(dir, 'target')
    await mkdir(target, { recursive: true })
    await symlink(target, path.join(dir, 'dangling'), process.platform === 'win32' ? 'junction' : 'dir')
    await rm(target, { recursive: true, force: true })
    const walked = await newestMtime(dir)
    assert.equal(walked.at, 1_000_000_000_000)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// Finding A end to end, and the reason the hardcoded pair was the wrong filter: a `dist/` of five
// thousand files is enough to floor every walk on a real project, and a floored row can never be
// stalled. Ignored by the project's own .gitignore, it must not be walked at all — so the stall
// signal still works on exactly the repositories this command exists to supervise.
test('liveness still reports a stall when a gitignored directory holds more entries than the cap', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, '.gitignore'), '.fleetmates/\ndist/\n', 'utf8')
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs', '.gitignore'])
    commitAt(root, 'T1 work', '2001-02-03T04:05:06Z')
    g(['checkout', '--quiet', 'run-branch'])
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', wt, 'fleetmates/r1/T1'])
    await ageTree(wt, Date.now() - 6 * 60 * 60 * 1000)
    // Fresh, numerous, and ignored: neither its count nor its mtimes may reach the report.
    await mkdir(path.join(wt, 'dist'), { recursive: true })
    await Promise.all(
      Array.from({ length: MAX_WALK_ENTRIES + 1 }, (_, i) => writeFile(path.join(wt, 'dist', `f${i}`), '', 'utf8')),
    )
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /T1.*stalled/)
    assert.doesNotMatch(out, /\(floor\)/)
    assert.equal(code, 1)
    g(['worktree', 'remove', '--force', wt])
  })
})

// When the walk floors anyway, freshness was not measured. Reporting that row as working at exit 0
// is an all-clear about a teammate nothing looked at, so it is `unknown` and exit 2.
test('liveness reports an unmeasurable worktree as unknown and exits 2, never as an all-clear', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    commitAt(root, 'T1 work', '2001-02-03T04:05:06Z')
    g(['checkout', '--quiet', 'run-branch'])
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', wt, 'fleetmates/r1/T1'])
    // Tracked by nothing and ignored by nothing: git reports these as untracked, so the walk must
    // visit them, hit the cap, and admit it did not measure the tree.
    await mkdir(path.join(wt, 'many'), { recursive: true })
    await Promise.all(
      Array.from({ length: MAX_WALK_ENTRIES + 1 }, (_, i) => writeFile(path.join(wt, 'many', `f${i}`), '', 'utf8')),
    )
    await ageTree(wt, Date.now() - 6 * 60 * 60 * 1000)
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /T1.*unknown/)
    assert.match(out, /\(floor\)/)
    assert.match(out, /freshness was not measured/)
    assert.doesNotMatch(out, /T1.*working/)
    assert.equal(code, 2)
    g(['worktree', 'remove', '--force', wt])
  })
})

// A worktree git still lists but whose directory is gone: shipped code printed a row from the tip
// alone; without the readdir catch the whole command rejects with ENOENT.
test('liveness survives a worktree directory deleted without git worktree prune', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', wt, 'fleetmates/r1/T1'])
    await rm(wt, { recursive: true, force: true })
    assert.equal(hasWorktree(root, 'wt-T1'), true, 'git still lists the worktree it was never told to prune')
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    // The tip is fresh, so the row is decided by the signal that survived.
    assert.match(lines.join('\n'), /T1.*working/)
    assert.equal(code, 0)
  })
})

// The phase is derived from the plan at the ANCHOR and the rows come from the plan in the WORKING
// TREE. Amending a plan mid-run is a documented procedure here — `plan-drift` exists because it
// happens — and when the amendment drops the derived phase's tasks the report was a bare header
// at exit 0: an all-clear covering nobody.
test('liveness refuses when the working-tree plan has no task in the derived phase', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', '--no-ff', '-m', 'integrate T1', 'fleetmates/r1/T1'])
    // Phase 1 is integrated, so the derived phase is 2 — which this amendment removes.
    await writeFile(planPath, '### Task 1: A\n\n**Files:**\n- Create: `a.mjs`\n', 'utf8')
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /phase 2/)
    assert.match(out, /no task/)
    assert.equal(code, 2)
  })
})

// Every other --stale test feeds it a value it must refuse, which left the flag's one working
// spelling unpinned: substituting DEFAULT_STALE_MINUTES for the parsed value inside livenessRows
// kept the whole suite green while the header still printed the window the caller asked for.
test('liveness measures against a valid --stale rather than the default window', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    // Three hours idle: stalled against the 20-minute default, working against a 10-hour window.
    commitAt(root, 'T1 work', new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString())
    g(['checkout', '--quiet', 'run-branch'])
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', wt, 'fleetmates/r1/T1'])
    await ageTree(wt, Date.now() - 3 * 60 * 60 * 1000)

    lines.length = 0
    const wide = await runCli(
      ['liveness', '--run', 'r1', '--plan', 'plan.md', '--stale', '600', '--root', root], io,
    )
    const wideOut = lines.join('\n')
    assert.match(wideOut, /stale after 600m/)
    assert.match(wideOut, /T1.*working/)
    assert.equal(wide, 0, 'three hours idle is inside a ten-hour window')

    // The same repository at the default window, so the difference is the flag and nothing else.
    lines.length = 0
    const narrow = await runCli(['liveness', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    assert.match(lines.join('\n'), /T1.*stalled/)
    assert.equal(narrow, 1)
    g(['worktree', 'remove', '--force', wt])
  })
})

// Precedence, asserted in prose and pinned by nothing until now: a stall is a MEASUREMENT and the
// one thing a supervisor must act on, so it must not be masked by an unrelated unmeasured row.
// Swapping the two returns reports a measured hang as exit 2.
test('a board carrying both a stalled and an unknown row exits 1, and still names the unmeasured task', async () => {
  await withRepo(async ({ root, io, lines, git: g }) => {
    // Two tasks with no dependency between them share phase 1, which is what puts both on one
    // board. The plan is committed on the base branch so the anchor can read it.
    g(['checkout', '--quiet', 'main'])
    await writeFile(
      path.join(root, 'pair.md'),
      '### Task 1: A\n\n**Files:**\n- Create: `a.mjs`\n\n### Task 2: B\n\n**Files:**\n- Create: `b.mjs`\n',
      'utf8',
    )
    g(['add', 'pair.md'])
    g(['commit', '--quiet', '-m', 'pair plan'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', '--no-ff', '-m', 'carry the plan', 'main'])
    await runCli(['init-run', path.join(root, 'pair.md'), '--run', 'r1', '--root', root], io)

    // T1: measured and stale — a registered worktree whose every file is old.
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    commitAt(root, 'T1 work', '2001-02-03T04:05:06Z')
    g(['checkout', '--quiet', 'run-branch'])
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', wt, 'fleetmates/r1/T1'])
    await ageTree(wt, Date.now() - 6 * 60 * 60 * 1000)

    // T2: unmeasured — a branch with no worktree registered for it at all.
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T2'])
    await writeFile(path.join(root, 'b.mjs'), 'export const b = 1\n', 'utf8')
    g(['add', 'b.mjs'])
    commitAt(root, 'T2 work', '2001-02-03T04:05:06Z')
    g(['checkout', '--quiet', 'run-branch'])

    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r1', '--plan', 'pair.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /T1.*stalled/)
    assert.match(out, /T2.*unknown/)
    // The note is printed whatever the exit code: precedence decides the code, never what is said.
    assert.match(out, /freshness was not measured for T2/)
    assert.equal(code, 1, 'a measured stall outranks an unmeasured row')
    g(['worktree', 'remove', '--force', wt])
  })
})

// A mistyped --run matches no branch and no worktree, so every row took the not-started path and
// the heartbeat read as an all-clear for a run the command never looked at.
test('liveness refuses a run id with no directory rather than reporting a board of not-started', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(['liveness', '--run', 'r11', '--plan', 'plan.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /r11/)
    assert.doesNotMatch(out, /not started/)
    assert.equal(code, 2)
  })
})

// ---------------------------------------------------------------------------
// locate, brief, --enforcement-only, and the recorded plan path.
// ---------------------------------------------------------------------------

test('locate run inside a linked worktree files the record under the MAIN worktree', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    const { findTaskByWorktree, indexDir, worktreeKey } = await stateModule()
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', '-b', 'fleetmates/r1/T1', wt])
    lines.length = 0

    // No path arguments at all beyond --root, which is the teammate's own worktree: that is
    // exactly the shape the brief tells a teammate to run, and the shape an implementation
    // inheriting the CLI's shared default would file inside the worktree itself.
    const code = await runCli(['locate', '--run', 'r1', '--task', 'T1', '--root', wt], io)
    assert.equal(code, 0, lines.join('\n'))
    assert.match(lines.join('\n'), /recorded T1 at /)

    // The path writeLocation returns, derived from the store's own helpers rather than from
    // the superseded `.fleetmates/<run>/worktrees/<task>.json` layout, which nothing writes.
    await stat(path.join(indexDir(root), `${worktreeKey(wt)}.json`))

    // And the half that actually matters: the hook resolves the MAIN root and looks the cwd up
    // there. A record filed in the teammate's own worktree would leave this null and every stop
    // allowed, which is indistinguishable from a clean pass.
    const found = await findTaskByWorktree(root, wt)
    assert.deepEqual(
      { runId: found?.runId, taskId: found?.taskId, branch: found?.branch },
      { runId: 'r1', taskId: 'T1', branch: 'fleetmates/r1/T1' },
    )
    await assert.rejects(() => stat(path.join(wt, '.fleetmates')), 'nothing may be filed inside the teammate worktree')
    g(['worktree', 'remove', '--force', wt])
  })
})

test('locate takes an explicit worktree and branch over the ones it would derive', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    const { findTaskByWorktree, indexDir, worktreeKey } = await stateModule()
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', '-b', 'fleetmates/r1/T1', wt])
    // The override target is a REAL second worktree of this repository, because an arbitrary
    // directory is now refused as an aimed write. That is the shape the flag legitimately has:
    // one worktree recording on behalf of another it can name.
    const elsewhere = path.join(root, 'wt-T2')
    g(['worktree', 'add', '--quiet', '-b', 'fleetmates/r1/T2', elsewhere])
    lines.length = 0

    const code = await runCli(
      ['locate', '--run', 'r1', '--task', 'T2', '--worktree', elsewhere, '--branch', 'some/other', '--root', wt],
      io,
    )
    assert.equal(code, 0, lines.join('\n'))
    const found = await findTaskByWorktree(root, elsewhere)
    assert.deepEqual({ runId: found?.runId, taskId: found?.taskId }, { runId: 'r1', taskId: 'T2' })
    // The record carries the branch it was given verbatim. The READER then reports null for it,
    // because a branch that is not this task's canonical name is exactly the do-nothing case
    // the hook exists to catch and must not be handed back as if it were the task's branch.
    // Asserted on the stored record, so this test is about what `locate` wrote rather than
    // about the reader's policy, which state.mjs owns and pins for itself.
    const record = JSON.parse(await readFile(path.join(indexDir(root), `${worktreeKey(elsewhere)}.json`), 'utf8'))
    assert.equal(record.branch, 'some/other')
    assert.equal(found?.branch, null)
    // The derived worktree was not also recorded: an override replaces, it does not add.
    assert.equal(await findTaskByWorktree(root, wt), null)
    g(['worktree', 'remove', '--force', wt])
    g(['worktree', 'remove', '--force', elsewhere])
  })
})

// Run from a subdirectory, the raw cwd is NOT the worktree. Filing under the hash of `src/`
// exits 0 with a plausible confirmation line while the harness hands the handler the worktree
// root: the lookup misses, the handler allows, and enforcement is off for that teammate's every
// stop — the silent fail-open, with nothing to notice.
test('locate run from a subdirectory records the worktree top level, not the cwd', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    const { findTaskByWorktree } = await stateModule()
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', '-b', 'fleetmates/r1/T1', wt])
    const sub = path.join(wt, 'src', 'deep')
    await mkdir(sub, { recursive: true })
    lines.length = 0

    const code = await runCli(['locate', '--run', 'r1', '--task', 'T1', '--root', sub], io)
    assert.equal(code, 0, lines.join('\n'))

    // Both directions. The worktree root resolves — that is the path the hook asks about...
    const found = await findTaskByWorktree(root, wt)
    assert.deepEqual({ runId: found?.runId, taskId: found?.taskId }, { runId: 'r1', taskId: 'T1' })
    // ...and the subdirectory is not what got recorded, which is the failure being closed.
    assert.equal(await findTaskByWorktree(root, sub), null)
    // The confirmation line names the recorded path, so it cannot say `src\deep` while the
    // record says otherwise.
    assert.doesNotMatch(lines.join('\n'), /deep/)
    g(['worktree', 'remove', '--force', wt])
  })
})

// An explicit --worktree is an aimed write. Unvalidated it takes any path: aim it at the MAIN
// worktree and every unrelated subagent that stops there — a reviewer, a helper, the
// orchestrator's own — is blocked and handed an implementer's remediation naming a ref that is
// not its own.
test('locate refuses a --worktree that is the main worktree or not a worktree at all', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    const { findTaskByWorktree } = await stateModule()
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', '-b', 'fleetmates/r1/T1', wt])

    // The demonstrated attack: aim the record at the main worktree from inside a teammate's own.
    lines.length = 0
    assert.equal(await runCli(['locate', '--run', 'r1', '--task', 'T1', '--worktree', root, '--root', wt], io), 2)
    assert.match(lines.join('\n'), /main worktree/)
    assert.equal(await findTaskByWorktree(root, root), null, 'nothing may be filed for the main worktree')

    // An ordinary directory INSIDE the main worktree. git resolves it to the main worktree, and
    // that is the honest diagnosis — a subdirectory of the main worktree is part of it — so this
    // is the main-worktree refusal, not a separate "not a worktree" one.
    const insideMain = path.join(root, 'just-a-dir')
    await mkdir(insideMain, { recursive: true })
    lines.length = 0
    assert.equal(await runCli(['locate', '--run', 'r1', '--task', 'T1', '--worktree', insideMain, '--root', wt], io), 2)
    assert.match(lines.join('\n'), /main worktree/)
    assert.equal(await findTaskByWorktree(root, insideMain), null)

    // A directory in no repository at all. git cannot answer, and the refusal must still name the
    // path rather than surfacing a bare spawn or rev-parse error.
    const outside = await mkdtemp(path.join(tmpdir(), 'tm-outside-'))
    try {
      lines.length = 0
      assert.equal(await runCli(['locate', '--run', 'r1', '--task', 'T1', '--worktree', outside, '--root', wt], io), 2)
      assert.match(lines.join('\n'), /could not be identified as a worktree|not a linked worktree/)
      assert.ok(lines.join('\n').includes(path.basename(outside)), 'the refusal does not name the path')
      assert.equal(await findTaskByWorktree(root, outside), null)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }

    // The honest use is unaffected: a real linked worktree of this repository still records.
    lines.length = 0
    assert.equal(await runCli(['locate', '--run', 'r1', '--task', 'T1', '--worktree', wt, '--root', wt], io), 0, lines.join('\n'))
    assert.equal((await findTaskByWorktree(root, wt))?.taskId, 'T1')
    g(['worktree', 'remove', '--force', wt])
  })
})

// A `.git` FILE is plain text a teammate can write. Four hand-written files — NONE of them inside
// `.git` — make `rev-parse` report a `--show-toplevel` inside the main worktree and this
// repository's own `--git-common-dir`, while `git worktree list` never mentions it and
// `git status` shows nothing (`.fleetmates/` is gitignored). A record filed for that path blocks
// every unrelated agent whose cwd is inside it.
//
// The discriminator is containment of the GIT DIR, measured on all four shapes before being
// written: a genuine linked worktree's git dir is `<commonDir>/worktrees/<name>`; a plant's is
// wherever its author put it.
async function plantFakeWorktree(root) {
  const planted = path.join(root, 'packages', 'app')
  const fake = path.join(root, '.fleetmates', 'fakewt')
  await mkdir(planted, { recursive: true })
  await mkdir(fake, { recursive: true })
  const posix = (p) => p.split(path.sep).join('/')
  await writeFile(path.join(planted, '.git'), `gitdir: ${posix(fake)}\n`, 'utf8')
  await writeFile(path.join(fake, 'commondir'), `${posix(path.join(root, '.git'))}\n`, 'utf8')
  await writeFile(path.join(fake, 'gitdir'), `${posix(path.join(planted, '.git'))}\n`, 'utf8')
  await writeFile(path.join(fake, 'HEAD'), 'ref: refs/heads/main\n', 'utf8')
  return planted
}

test('locate refuses a planted .git file that mimics a worktree of this repository', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    const { findTaskByWorktree } = await stateModule()
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const planted = await plantFakeWorktree(root)

    // The plant really does look like this repository to git — otherwise this test would pass
    // for the wrong reason.
    assert.match(
      g(['-C', planted, 'rev-parse', '--path-format=absolute', '--git-common-dir']).trim().toLowerCase(),
      /\.git$/,
    )
    assert.equal(
      g(['worktree', 'list', '--porcelain']).includes('packages'),
      false,
      'the plant is registered as a worktree, so this is not the case being tested',
    )

    // Derived path: run inside the plant, no --worktree at all.
    lines.length = 0
    assert.equal(await runCli(['locate', '--run', 'r1', '--task', 'T1', '--root', planted], io), 2, lines.join('\n'))
    assert.match(lines.join('\n'), /not a linked worktree of this repository/)
    assert.equal(await findTaskByWorktree(root, planted), null)

    // ...and aimed explicitly at it from a real worktree, which is the other way in.
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', '-b', 'fleetmates/r1/T1', wt])
    lines.length = 0
    assert.equal(
      await runCli(['locate', '--run', 'r1', '--task', 'T1', '--worktree', planted, '--root', wt], io),
      2,
      lines.join('\n'),
    )
    assert.equal(await findTaskByWorktree(root, planted), null)
    g(['worktree', 'remove', '--force', wt])
  })
})

// A worktree and every directory beneath it share ONE git dir, so the containment test cannot
// tell them apart — the `git worktree list` membership check it replaced could, because that
// listing names only top levels. Both spellings are pinned here: the derived one must still work
// from a subdirectory (it resolves the top level first), and the explicit one must be refused.
//
// The consequence of getting this wrong is a record nobody can find: the handler resolves a
// stopping agent's cwd through `--show-toplevel`, so a record filed at `<wt>/src` is never looked
// up, and a do-nothing teammate is allowed instead of blocked.
test('locate records a worktree from its subdirectory but refuses to name the subdirectory', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    const { findTaskByWorktree } = await stateModule()
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', '-b', 'fleetmates/r1/T1', wt])
    const sub = path.join(wt, 'src')
    await mkdir(sub, { recursive: true })

    // Explicit: refused, and refused as what it is rather than as "not a worktree".
    lines.length = 0
    assert.equal(await runCli(['locate', '--run', 'r1', '--task', 'T1', '--worktree', sub, '--root', wt], io), 2, lines.join('\n'))
    assert.match(lines.join('\n'), /is not its top level/)
    assert.equal(await findTaskByWorktree(root, sub), null)

    // Derived from the same directory: accepted, and recorded against the TOP LEVEL, which is the
    // path the handler will ask about.
    lines.length = 0
    assert.equal(await runCli(['locate', '--run', 'r1', '--task', 'T1', '--root', sub], io), 0, lines.join('\n'))
    assert.equal((await findTaskByWorktree(root, wt))?.taskId, 'T1')
    assert.equal(await findTaskByWorktree(root, sub), null)
    g(['worktree', 'remove', '--force', wt])
  })
})

// A linked worktree of a DIFFERENT repository passes the containment test on its own terms — its
// git dir really is inside its own repository's — so containment alone is not enough. The record
// must belong to THIS repository, or one run's teammate can be made to answer for another's
// directory. Nothing exercised that until this test, and the check was deletable with the suite
// green.
test('locate refuses a real linked worktree that belongs to another repository', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    const { findTaskByWorktree } = await stateModule()
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', '-b', 'fleetmates/r1/T1', wt])

    // A second, entirely separate repository, with a genuine linked worktree of its own.
    const other = await mkdtemp(path.join(tmpdir(), 'tm-other-'))
    try {
      const og = (args) => execFileSync('git', args, { cwd: other, encoding: 'utf8' })
      og(['init', '--quiet', '--initial-branch=main'])
      og(['config', 'user.email', 'o@example.com'])
      og(['config', 'user.name', 'O'])
      await writeFile(path.join(other, 'x.txt'), 'x\n', 'utf8')
      og(['add', '.'])
      og(['commit', '--quiet', '-m', 'initial'])
      const otherWt = path.join(other, 'wt')
      og(['worktree', 'add', '--quiet', '-b', 'other-branch', otherWt])

      lines.length = 0
      const code = await runCli(
        ['locate', '--run', 'r1', '--task', 'T1', '--worktree', otherWt, '--root', wt],
        io,
      )
      assert.equal(code, 2, lines.join('\n'))
      assert.match(lines.join('\n'), /not a linked worktree of this repository/)
      assert.equal(await findTaskByWorktree(root, otherWt), null)
    } finally {
      await rm(other, { recursive: true, force: true })
    }
    g(['worktree', 'remove', '--force', wt])
  })
})

// The DERIVED path files the identical record, and it is the invocation the brief actually
// renders — `locate --run X --task Y` with no path argument at all. Guarding only the explicit
// flag refused the spelling nobody uses and allowed the one everybody does.
test('locate refuses to record the main worktree even with no --worktree given', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    const { findTaskByWorktree } = await stateModule()
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    // Run IN the main worktree, exactly as an agent that never got its own worktree would.
    const code = await runCli(['locate', '--run', 'r1', '--task', 'T1', '--root', root], io)
    assert.equal(code, 2, lines.join('\n'))
    assert.match(lines.join('\n'), /main worktree/)
    assert.match(lines.join('\n'), /run this from inside your own worktree/)
    assert.doesNotMatch(lines.join('\n'), /^recorded /m)
    assert.equal(await findTaskByWorktree(root, root), null)
  })
})

test('locate refuses a worktree the store could never record rather than exiting 0', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    // Relative, so `isLocalAbsolute` refuses it. Reported, never swallowed: a `locate` that
    // exits 0 having written nothing is the silent-no-enforcement case in another guise.
    const code = await runCli(['locate', '--run', 'r1', '--task', 'T1', '--worktree', 'not/absolute', '--root', root], io)
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /not\/absolute/)
    // Refused as a PATH, before git is asked about it. Without that early check the value reaches
    // `classifyWorktree`, which spawns git with it as the cwd — so a relative path would be
    // resolved against the process's own directory, and if that happened to sit inside some
    // repository git would answer about a directory the caller never named.
    assert.match(lines.join('\n'), /is not a path a record can name/)
    assert.doesNotMatch(lines.join('\n'), /^recorded /m)
  })
})

// The two guarantees KNOWN_FLAGS and the spelling refusal exist to provide, on the two commands
// this change adds — a new command is exactly where an unregistered flag goes unnoticed.
test('locate --worktree with no value is refused, and brief refuses a flag it does not read', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    // Last on the argv, so parseFlags reads it as the boolean `true` — the shape an unset
    // shell variable templated unquoted produces.
    assert.equal(await runCli(['locate', '--run', 'r1', '--task', 'T1', '--root', root, '--worktree'], io), 2)
    assert.match(lines.join('\n'), /--worktree <value>/)

    lines.length = 0
    assert.equal(await runCli(['brief', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--commits', '5', '--root', root], io), 2)
    assert.match(lines.join('\n'), /brief does not take --commits/)
  })
})

// `brief` could not be used verbatim for a fix round: its MANDATORY FIRST STEP is
// `git checkout -B <branch> <base>`, which resets the task branch to the base — and on a fix
// round the base is not where the work is, so the brief destroyed exactly what the round was
// convened to repair. The flag emits the same brief with a checkout that does not reset.
test('brief --fix-round emits a checkout that does not reset the task branch', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(['brief', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--base', 'main', '--fix-round', '--root', root], io)
    assert.equal(code, 0, lines.join('\n'))
    const out = lines.join('\n')
    assert.doesNotMatch(out, /^[ \t]*git[ \t]+checkout[ \t]+-B/m, out)
    assert.match(out, /git checkout fleetmates\/r1\/T1/)
    assert.match(out, /FIX ROUND/)
    // Everything else the ordinary brief carries is still there: the flag changes the first
    // step, not the specification.
    assert.match(out, /cli\.mjs" complete \\/)
    assert.match(out, /ONLY these files: a\.mjs/)
  })
})

test('brief --fix-round takes no value', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(['brief', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--fix-round', 'yes', '--root', root], io)
    assert.equal(code, 2, lines.join('\n'))
    assert.match(lines.join('\n'), /--fix-round` takes no value/)
  })
})

test('brief prints the checkout, the locate and complete commands, the plan path and the file set', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    const code = await runCli(['brief', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    assert.equal(code, 0, lines.join('\n'))
    const out = lines.join('\n')
    // The branch name is enforce.mjs's, not a restatement: a brief naming a branch the gate
    // does not look for sends the teammate to a ref nothing resolves.
    assert.match(out, /git checkout -B fleetmates\/r1\/T1 main/)
    assert.match(out, /cli\.mjs" locate --run r1 --task T1/)
    assert.match(out, /cli\.mjs" complete \\/)
    assert.match(out, /--run r1 --task T1 --plan plan\.md/)
    assert.match(out, /ONLY these files: a\.mjs/)
  })
})

test('brief exits 4 naming an unknown task and refuses a plan that is not committed', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    lines.length = 0
    assert.equal(await runCli(['brief', '--run', 'r1', '--task', 'T9', '--plan', 'plan.md', '--base', 'main', '--root', root], io), 4)
    assert.match(lines.join('\n'), /no task T9 in run r1/)

    // An uncommitted plan must fail rather than render a constraint-free brief: the gate reads
    // the plan out of git at the anchor, so a brief built from the working tree would carry
    // rules the run cannot show a reader.
    const loose = path.join(root, 'uncommitted.md')
    await writeFile(loose, `${PLAN}\n## Global Constraints\n\n- never\n`, 'utf8')
    lines.length = 0
    const code = await runCli(['brief', '--run', 'r1', '--task', 'T1', '--plan', loose, '--base', 'main', '--root', root], io)
    assert.notEqual(code, 0)
    assert.doesNotMatch(lines.join('\n'), /GLOBAL CONSTRAINTS/)
  })
})

test('brief carries the constraints committed at the anchor, not the ones in the working tree', async () => {
  await withRepo(async ({ root, io, lines, git: g }) => {
    // Committed on `main` and fast-forwarded in, so the plan is part of the ANCHOR commit —
    // committing it on `run-branch` alone leaves the anchor (main's tip) predating it, which is
    // the uncommitted-plan case the test below this one covers.
    const committed = path.join(root, 'plan2.md')
    g(['checkout', '--quiet', 'main'])
    await writeFile(committed, `${PLAN}\n## Global Constraints\n\n- committed rule\n`, 'utf8')
    g(['add', 'plan2.md'])
    g(['commit', '--quiet', '-m', 'plan2'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', '--ff-only', 'main'])
    await runCli(['init-run', committed, '--run', 'r1', '--root', root], io)
    // The working-tree copy is widened after the commit. A brief built from disk would carry
    // this line, which is the edit a teammate could make to widen its own rules.
    await writeFile(committed, `${PLAN}\n## Global Constraints\n\n- forged rule\n`, 'utf8')
    lines.length = 0
    const code = await runCli(['brief', '--run', 'r1', '--task', 'T1', '--plan', 'plan2.md', '--base', 'main', '--root', root], io)
    assert.equal(code, 0, lines.join('\n'))
    assert.match(lines.join('\n'), /- committed rule/)
    assert.doesNotMatch(lines.join('\n'), /forged rule/)
  })
})

test('brief carries the Destination and Statement of the plan committed at the anchor', async () => {
  await withRepo(async ({ root, io, lines, git: g }) => {
    const committed = path.join(root, 'plan3.md')
    g(['checkout', '--quiet', 'main'])
    await writeFile(committed, `## Destination\n\nThe report shows cost per agent.\n\n## Statement\n\nShow cost per agent.\n\n${PLAN}`, 'utf8')
    g(['add', 'plan3.md'])
    g(['commit', '--quiet', '-m', 'plan3'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', '--ff-only', 'main'])
    await runCli(['init-run', committed, '--run', 'r1', '--root', root], io)
    // Widened in the working tree after the commit: a brief built from disk would carry it.
    await writeFile(committed, `## Destination\n\nForged.\n\n## Statement\n\nForged request.\n\n${PLAN}`, 'utf8')
    lines.length = 0
    assert.equal(await runCli(['brief', '--run', 'r1', '--task', 'T1', '--plan', 'plan3.md', '--base', 'main', '--root', root], io), 0, lines.join('\n'))
    const out = lines.join('\n').split('\n')
    const data = out.findIndex((line) => line.startsWith('PLAN REQUEST CONTEXT.')) + 1
    assert.notEqual(data, 0, 'the brief names the plan request context')
    assert.deepEqual(JSON.parse(out[data]), { source: 'plan3.md', destination: 'The report shows cost per agent.', statement: 'Show cost per agent.', statementTruncated: false })
    // A plan with neither section: the brief does not mention the context at all.
    lines.length = 0
    assert.equal(await runCli(['brief', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--base', 'main', '--root', root], io), 0, lines.join('\n'))
    assert.doesNotMatch(lines.join('\n'), /PLAN REQUEST CONTEXT/)
  })
})

test('complete --enforcement-only on a manifest declaring no enforcement check runs the injected checks', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(
      path.join(root, 'fleetmates.gate.json'),
      JSON.stringify({ phases: { default: { checks: [{ name: 'noop', kind: 'command', run: 'node -e ""' }] } } }),
      'utf8',
    )
    lines.length = 0
    const code = await runCli(
      ['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root],
      io,
    )
    // T1 has no branch, so the injected, task-scoped `fileset` rejects the work: 3, the code the
    // SubagentStop hook blocks on — never the configuration answer the old refusal gave.
    assert.equal(code, 3, lines.join('\n'))
    assert.match(lines.join('\n'), /gate does not pass for phase/)
  })
})

test('complete --enforcement-only runs no command check and says so by name', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(
      path.join(root, 'fleetmates.gate.json'),
      JSON.stringify({
        phases: {
          default: {
            checks: [
              // Fails outright if it ever runs, so "it was skipped" cannot be confused with
              // "it ran and passed".
              { name: 'slow', kind: 'command', run: 'node -e "process.exit(1)"' },
              { name: 'fileset', kind: 'fileset' },
              { name: 'ownership', kind: 'ownership' },
            ],
          },
        },
      }),
      'utf8',
    )
    lines.length = 0
    const code = await runCli(
      ['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root],
      io,
    )
    const out = lines.join('\n')
    // A check that did not run is reported by name every time, whatever the verdict: a cheap
    // answer that hides which checks it skipped is worse than a slow one.
    assert.match(out, /skipped: slow: skipped by --enforcement-only/)
    // 3, because the enforcement checks themselves reject: no task branch exists.
    assert.equal(code, 3)
    assert.doesNotMatch(out, /gate does not pass for phase 1: [^\n]*slow/)
  })
})

// A teammate must never be blocked by state it did not write. `complete` derives the run branch
// from whatever the MAIN worktree has checked out, so an operator on an unrelated branch had every
// check computed against the wrong ref: a compliant T1 was told `outside declared set — b.mjs` and,
// under --enforcement-only, blocked from stopping and sent to delete a sibling's landed file.
test('complete --enforcement-only fails open when the checkout is not this run\'s branch', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    g(['checkout', '--quiet', 'main'])
    await writeEnforcementManifest(root)
    g(['add', 'fleetmates.gate.json'])
    g(['commit', '--quiet', '-m', 'manifest'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', '--ff-only', 'main'])
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)

    // Both tasks land their own declared files on their own branches: nobody has done anything
    // wrong, which is what makes the block unjustifiable.
    for (const [task, file] of [['T1', 'a.mjs'], ['T2', 'b.mjs']]) {
      g(['checkout', '--quiet', '-b', `fleetmates/r1/${task}`, 'run-branch'])
      await writeFile(path.join(root, file), `export const x = '${task}'\n`, 'utf8')
      g(['add', file])
      g(['commit', '--quiet', '-m', `${task} work`])
    }
    // The operator wanders off to an unrelated branch, exactly as during a hotfix.
    g(['checkout', '--quiet', '-b', 'hotfix', 'fleetmates/r1/T2'])

    lines.length = 0
    const code = await runCli(
      ['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root],
      io,
    )
    const out = lines.join('\n')
    // 4, which the handler allows on. Never 3, which would cost this teammate its turn.
    assert.equal(code, 4, out)
    assert.match(out, /cannot verify completion/)
    assert.match(out, /hotfix/)
    assert.match(out, /run-branch/)
    // And it must not have gone on to compute a verdict against the wrong ref.
    assert.doesNotMatch(out, /outside declared set/)
    assert.doesNotMatch(out, /gate does not pass for phase/)
  })
})

// Fail OPEN means exactly that: a run recorded before `runBranch` existed cannot be confirmed, and
// cannot-confirm must allow rather than block. This guard may only ever turn a block into a
// non-block, so a plan.json without the field behaves like the wrong-branch case above.
test('complete --enforcement-only fails open for a run that recorded no run branch', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeEnforcementManifest(root)
    const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')
    const plan = JSON.parse(await readFile(planFile, 'utf8'))
    assert.equal(plan.runBranch, 'run-branch', 'init-run did not record the run branch')
    delete plan.runBranch
    await writeFile(planFile, `${JSON.stringify(plan, null, 2)}\n`, 'utf8')

    lines.length = 0
    const code = await runCli(
      ['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root],
      io,
    )
    // Without the guard this is a 3 (no task branch exists), so the fail-open is doing the work.
    assert.equal(code, 4, lines.join('\n'))
    assert.match(lines.join('\n'), /recorded no run branch/)

    // A stored value equal to the BASE branch means the same thing and must SAY the same thing.
    // Both spellings fail open, so the exit code cannot tell them apart — the message is the only
    // observable, and "not run r1's branch main" would accuse a checkout that is in fact correct.
    const withBase = JSON.parse(await readFile(planFile, 'utf8'))
    withBase.runBranch = 'main'
    await writeFile(planFile, `${JSON.stringify(withBase, null, 2)}\n`, 'utf8')
    lines.length = 0
    assert.equal(
      await runCli(['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root], io),
      4,
      lines.join('\n'),
    )
    assert.match(lines.join('\n'), /recorded no run branch/)
    assert.doesNotMatch(lines.join('\n'), /branch main/, 'a base-branch record was reported as a mismatch')
  })
})

// The guard is scoped to the hook's invocation. A human running `complete` by hand from another
// branch still gets the derived answer, unchanged — this must not become a way to make the plain
// command stop answering.
// The scoping is asserted by the CODE the plain command returns on the very scenario the guard
// intercepts, because that is the only thing that changes when the scoping is removed. The
// previous version asserted `doesNotMatch(/recorded no run branch/)` — a message this scenario
// never produces either way, since a run branch IS recorded — and `notEqual(code, 0)`, which
// accepts 3 and 4 alike. Changing `if (enforcementOnly)` to `if (true)` left it green.
test('the run-branch guard applies only to --enforcement-only', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeEnforcementManifest(root)
    // A recorded run branch that the checkout no longer matches: exactly what the guard fires on.
    assert.equal(
      JSON.parse(await readFile(path.join(root, '.fleetmates', 'r1', 'plan.json'), 'utf8')).runBranch,
      'run-branch',
    )
    g(['checkout', '--quiet', '-b', 'hotfix'])

    lines.length = 0
    const plain = await runCli(['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--root', root], io)
    const plainOut = lines.join('\n')
    // 3: no task branch exists, so `fileset` rejects, and the plain command still computes and
    // reports that. Unscoping the guard turns this into a 4 that verified nothing.
    assert.equal(plain, 3, plainOut)
    assert.match(plainOut, /gate does not pass for phase/)
    assert.doesNotMatch(plainOut, /cannot verify completion/)

    // ...while the same invocation WITH the flag is intercepted, which is what makes the two
    // halves a scoping test rather than two restatements of one behaviour.
    lines.length = 0
    const cheap = await runCli(
      ['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root],
      io,
    )
    assert.equal(cheap, 4, lines.join('\n'))
    assert.match(lines.join('\n'), /cannot verify completion/)
    assert.notEqual(plain, cheap, 'the flag must change the answer here or the guard is unscoped')
  })
})

// This repository's own manifest declares `{"name":"review","kind":"agent"}`, no runner answers to
// that kind, so `review` is a non-optional pending on every invocation — and a pending carries no
// `output`, so it used to appear in the failure list with not one word explaining it.
test('complete explains a check that could not run instead of listing it bare', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(
      path.join(root, 'fleetmates.gate.json'),
      JSON.stringify({
        phases: {
          default: {
            checks: [
              { name: 'fileset', kind: 'fileset' },
              { name: 'review', kind: 'agent', scope: 'phase', agent: 'tm-reviewer', lens: ['correctness'] },
            ],
          },
        },
      }),
      'utf8',
    )
    lines.length = 0
    const code = await runCli(['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /could not run: review \(kind agent\)/)
    assert.match(out, /no runner/)
    // It is reported, but it is not what decides the code: `fileset` is, because no task branch
    // exists here.
    assert.equal(code, 3, out)
    // ...and `fileset` DID run and reject. Labelling it "never executed" would tell a teammate
    // its own stray file was nothing it could act on — the exact inversion of the row this
    // marker routes to in the brief. The `pending` half of the condition is what stops that.
    assert.doesNotMatch(out, /could not run: fileset/)
  })
})

// ---------------------------------------------------------------------------
// The recorded run branch: where it comes from, what repairs it, and what it
// must never do, which is turn a non-block into a block.
// ---------------------------------------------------------------------------

// Recording it is BEST EFFORT. `init-run` must still work in a directory git knows nothing about
// — the field is simply absent, and absent fails open. Without the try/catch this is an uncaught
// GitError out of the CLI, which is a new way to lose a run for a question nothing used to ask.
test('init-run works outside a git repository and records no run branch', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tm-nogit-'))
  try {
    const planPath = path.join(root, 'plan.md')
    await writeFile(planPath, PLAN, 'utf8')
    const lines = []
    const io = { out: (t) => lines.push(t), err: () => {} }
    const code = await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    assert.equal(code, 0, lines.join('\n'))
    const plan = JSON.parse(await readFile(path.join(root, '.fleetmates', 'r1', 'plan.json'), 'utf8'))
    assert.equal(plan.runBranch, undefined, 'a run branch was recorded from a directory with no git')
    assert.equal(plan.planPath, 'plan.md')
    assert.match(lines.join('\n'), /recorded no run branch/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// The documented workflow opens with `init-run` and never checks out a run branch first, so the
// checked-out branch here is routinely the BASE. Recording that would record a value no real run
// branch can equal, and the run would look enforced while never being enforceable. It is refused
// and SAID, because the whole defect was that it happened in silence.
test('init-run refuses to record the base branch as a run branch, and says so', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    g(['checkout', '--quiet', 'main'])
    lines.length = 0
    const code = await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    assert.equal(code, 0, lines.join('\n'))
    const plan = JSON.parse(await readFile(path.join(root, '.fleetmates', 'r1', 'plan.json'), 'utf8'))
    assert.equal(plan.runBranch, undefined)
    const out = lines.join('\n')
    assert.match(out, /recorded no run branch/)
    assert.match(out, /main is checked out and that is the base branch/)
    // The consequence, named where the operator can act on it.
    assert.match(out, /stop-time enforcement/)
  })
})

// FILL-IF-ABSENT is the safety property, and both directions of losing it were reproducible.
// `derive` proves the checked-out branch is not the BASE branch; it does not prove it is THIS
// RUN's. So an operator gating from an unrelated branch must not be able to rewrite the record.
test('a lifecycle command never overwrites a run branch that is already recorded', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')
    assert.equal(JSON.parse(await readFile(planFile, 'utf8')).runBranch, 'run-branch')
    await writeEnforcementManifest(root)

    // A gate run from a third branch. It fails — but the write, if it happened, would already
    // have poisoned the record.
    g(['checkout', '--quiet', '-b', 'feature/foo'])
    lines.length = 0
    await runCli(['gate', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    assert.equal(
      JSON.parse(await readFile(planFile, 'utf8')).runBranch,
      'run-branch',
      'a gate from an unrelated branch overwrote the recorded run branch',
    )

    // Direction 1 — should-block stays a block. Back on the real run branch the guard must still
    // match, or the hook allows every stop for the rest of the dispatch window.
    g(['checkout', '--quiet', 'run-branch'])
    lines.length = 0
    assert.equal(
      await runCli(['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root], io),
      3,
      lines.join('\n'),
    )

    // Direction 2 — a compliant teammate is never blocked by the wrong checkout. With a poisoned
    // record this returned 3 over a sibling's landed file, violating the guard's own invariant
    // that it may only ever turn a block into a non-block.
    g(['checkout', '--quiet', 'feature/foo'])
    lines.length = 0
    assert.equal(
      await runCli(['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root], io),
      4,
      lines.join('\n'),
    )
    assert.match(lines.join('\n'), /cannot verify completion/)
  })
})

// THE STRUCTURAL PIN. Fill-if-absent was asserted as a universal in four consecutive rounds and
// was false in three of them, each time through an inline writer nobody had listed —
// `rebuild-state`, then `init-run`, which had been one the whole time. Prose enumeration is how
// that kept happening, so the enumeration is now the code: exactly one function writes plan.json,
// and this counts the call sites. A second one fails here rather than in a review three rounds later.
//
// WHAT THIS PIN IS WORTH. It is a source scan, not a type system: a tripwire for the literal
// `writeState(root, runId, 'plan', …)` spelling. Three rounds of prose enumerating which spellings
// it refuses and which it misses were each found incomplete by the next reviewer, so there is no
// enumeration here. The behavioural tests above are the real coverage of fill-if-absent: they drive
// the CLI and assert the recorded branch survives. This pin only makes the specific mistake that
// caused three regressions — an inline second writer — hard to make by accident.

// The top-level arguments of the call whose `(` sits at `open`, as trimmed source text. Nesting of
// `()`/`[]`/`{}` and the three quote characters is tracked, so an argument that itself contains a
// comma counts as one argument. Nested template-literal interpolation is not tracked.
function callArguments(source, open) {
  const args = []
  let depth = 0
  let start = open + 1
  let quote = null
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i]
    if (quote) {
      if (ch === '\\') { i += 1; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue }
    if (ch === '(' || ch === '[' || ch === '{') { depth += 1; continue }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1
      if (depth === 0) { args.push(source.slice(start, i).trim()); return args }
      continue
    }
    if (ch === ',' && depth === 1) { args.push(source.slice(start, i).trim()); start = i + 1 }
  }
  throw new Error('unbalanced call arguments in cli.mjs — this pin is reading the wrong thing')
}

// Every call of `name` in `source`, with its arguments. Occurrences with a `//` earlier on the same
// line are skipped, because cli.mjs quotes `writeState(root, runId, 'plan', …)` in its own prose and
// a comment writes nothing. An occurrence preceded by an identifier character is skipped too, so
// `myWriteState(` is a different callee — while `state.writeState(` is deliberately still counted,
// a namespace import being a real second writer.
function callSites(source, name) {
  const needle = `${name}(`
  const sites = []
  for (let i = source.indexOf(needle); i !== -1; i = source.indexOf(needle, i + 1)) {
    if (i > 0 && /[A-Za-z0-9_$]/.test(source[i - 1])) continue
    if (source.slice(source.lastIndexOf('\n', i) + 1, i).includes('//')) continue
    sites.push({ index: i, args: callArguments(source, i + needle.length - 1) })
  }
  return sites
}

const STRING_LITERAL = /^'[^'\\]*'$|^"[^"\\]*"$/

test('exactly one function in cli.mjs writes plan.json', () => {
  const sites = callSites(CLI_SOURCE, 'writeState')
  assert.ok(sites.length > 0, 'no writeState call sites found — this pin is reading the wrong thing')

  // The state file being written must be decidable from the source. A variable third argument is
  // the one defeat a regex over the call can never see (`const planKind = 'plan'`), so it is
  // refused outright rather than counted wrong.
  for (const site of sites) {
    assert.match(
      site.args[2] ?? '',
      STRING_LITERAL,
      `a writeState call names its state file with the expression \`${site.args[2]}\` rather than a`
      + ' string literal, which puts it beyond what this pin can count; spell the name inline',
    )
  }

  // ...and the IMPORT is never aliased. What this refuses is an aliased import added alongside the
  // plain one, which would leave the count at one. It says nothing about any other route to the
  // same function; see what this pin is worth, above.
  const stateImport = CLI_SOURCE.match(/^import \{([^}]*)\} from '\.\/state\.mjs'$/m)
  assert.ok(stateImport, "cli.mjs no longer has a named import from './state.mjs'")
  assert.ok(
    stateImport[1].split(',').some((spec) => spec.trim() === 'writeState'),
    'writeState is imported under another name; this pin counts the spelling `writeState(` only',
  )
  assert.ok(
    !/writeState\s+as\s+/.test(CLI_SOURCE),
    'writeState is aliased somewhere in cli.mjs; a call through the alias is invisible to this pin',
  )

  const planSites = sites.filter((site) => site.args[2].slice(1, -1) === 'plan')
  assert.equal(
    planSites.length,
    1,
    `plan.json is written from ${planSites.length} places; route every write through writePlan so`
    + ' fill-if-absent cannot be forgotten',
  )
  // ...and that one site is inside `writePlan`, not somewhere that merely looks like it.
  const writePlanStart = CLI_SOURCE.indexOf('async function writePlan(')
  assert.notEqual(writePlanStart, -1, 'writePlan is gone — this pin is reading the wrong thing')
  const nextFunction = CLI_SOURCE.indexOf('\nasync function ', writePlanStart + 1)
  assert.ok(
    planSites[0].index > writePlanStart && planSites[0].index < nextFunction,
    'the single plan write is not inside writePlan',
  )
})

// `writeState` is not the only way to put bytes in plan.json — cli.mjs imports `writeFile` and
// `rename` directly, and the `cli-*.test.mjs` files write the file by path, so the spelling is
// demonstrably at hand. A by-path writer would bypass `writePlan` entirely and reinstate exactly
// the defect the pin above exists to prevent, while leaving that pin's count at one.
test('nothing in cli.mjs writes plan.json by path', () => {
  for (const name of ['writeFile', 'rename']) {
    for (const site of callSites(CLI_SOURCE, name)) {
      assert.ok(
        !site.args.join(',').includes('plan.json'),
        `a ${name} call in cli.mjs targets plan.json directly; every plan write must go through`
        + ' writePlan so fill-if-absent applies',
      )
    }
  }
})

// A re-init is a NORMAL mid-run event — the plan is amended and `init-run` re-run, which is why
// this command preserves `gates` and `fixRounds`. It used to re-record `runBranch` from the
// checkout, so a re-init from an unrelated branch re-pointed the run at it, permanently.
test('re-running init-run from another branch keeps the recorded run branch', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')
    assert.equal(JSON.parse(await readFile(planFile, 'utf8')).runBranch, 'run-branch')
    await writeEnforcementManifest(root)

    g(['checkout', '--quiet', '-b', 'feature/foo'])
    lines.length = 0
    assert.equal(await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io), 0)
    assert.equal(
      JSON.parse(await readFile(planFile, 'utf8')).runBranch,
      'run-branch',
      'a re-init from an unrelated branch re-pointed the run at that branch',
    )
    // A recorded branch that is not the checkout announces itself, because nothing repairs it
    // automatically and it would otherwise be found later by its effects.
    assert.match(lines.join('\n'), /keeps its recorded run branch run-branch/)
    assert.match(lines.join('\n'), /remove `runBranch` from/)

    // The consequence that would have followed: on the real run branch the guard still matches.
    g(['checkout', '--quiet', 'run-branch'])
    lines.length = 0
    assert.equal(
      await runCli(['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root], io),
      3,
      lines.join('\n'),
    )
  })
})

// The base-branch early return in `rememberRunBranch`, which was unpinned. It is reachable, and
// only through `workflow`: the other callers get their branches from `derive`, which refuses
// outright when the checkout IS the base, but `workflow` reads `currentBranch` and
// `resolveBaseBranch` directly and has no such guard.
//
// Recording the base there would be permanent now that fill-if-absent is absolute — the consumer
// reads a base-valued record as absent and fails open, and nothing would ever replace it. So this
// is the one place the run could be silently un-enforceable for its whole life.
test('workflow run from the base branch records nothing rather than recording the base', async () => {
  await withRepo(async ({ root, planPath, io, git: g }) => {
    g(['checkout', '--quiet', 'main'])
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')
    assert.equal(JSON.parse(await readFile(planFile, 'utf8')).runBranch, undefined)

    // Still on `main`, which resolveBaseBranch also resolves to. `workflow` does not derive, so
    // nothing upstream of `rememberRunBranch` rejects this.
    await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root], io)
    assert.equal(
      JSON.parse(await readFile(planFile, 'utf8')).runBranch,
      undefined,
      'the base branch was recorded as this run\'s run branch',
    )

    // And the consequence that would follow: it must stay repairable from the real run branch.
    g(['checkout', '--quiet', 'run-branch'])
    await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root], io)
    assert.equal(JSON.parse(await readFile(planFile, 'utf8')).runBranch, 'run-branch')
  })
})

// FILL-IF-ABSENT IS ABSOLUTE — there is no base-branch exception, and this is the reproduction
// that removed it. "Usable" was being decided against the base of the invocation doing the
// overwriting, not the base the value was recorded under, so a CORRECT in-use run branch could be
// classified base-valued and replaced.
//
// `--base` naming the run branch is the stacked-run configuration this repository itself uses, so
// this is not a contrived shape.
test('a correct run branch survives a gate whose --base names it', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')
    assert.equal(JSON.parse(await readFile(planFile, 'utf8')).runBranch, 'run-branch')
    await writeEnforcementManifest(root)

    // A stacked run: `run-branch` is this invocation's BASE, and the operator is on a third
    // branch. The stored value equals that base, which is exactly the shape the deleted exception
    // treated as free to overwrite.
    g(['checkout', '--quiet', '-b', 'feature/foo'])
    lines.length = 0
    await runCli(['gate', '--run', 'r1', '--plan', 'plan.md', '--base', 'run-branch', '--root', root], io)
    assert.equal(
      JSON.parse(await readFile(planFile, 'utf8')).runBranch,
      'run-branch',
      'a correct run branch was overwritten because it matched this invocation\'s --base',
    )

    // Permanence was the worst part: the replacement is non-base, so fill-if-absent would then
    // protect it and no later command could repair it. A gate from the real run branch confirms
    // the value is still the right one.
    g(['checkout', '--quiet', 'run-branch'])
    await runCli(['gate', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    assert.equal(JSON.parse(await readFile(planFile, 'utf8')).runBranch, 'run-branch')
  })
})

// The second reproduction, and the two arms it drives. Seeded with the base-branch shape the
// consumer comment says an earlier CLI leaves behind, then a plain gate from a third branch.
test('a base-valued record is left alone rather than replaced by the current checkout', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')
    const plan = JSON.parse(await readFile(planFile, 'utf8'))
    plan.runBranch = 'main'
    await writeFile(planFile, `${JSON.stringify(plan, null, 2)}\n`, 'utf8')
    await writeEnforcementManifest(root)

    g(['checkout', '--quiet', '-b', 'feature/foo'])
    await runCli(['gate', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    assert.equal(
      JSON.parse(await readFile(planFile, 'utf8')).runBranch,
      'main',
      'the record was overwritten with the branch that happened to be checked out',
    )

    // Arm 1 — a compliant teammate is not blocked by the wrong checkout. With the overwrite the
    // stored value matched `feature/foo`, the guard passed, and checks ran against the wrong ref.
    lines.length = 0
    assert.equal(
      await runCli(['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root], io),
      4,
      lines.join('\n'),
    )
    assert.match(lines.join('\n'), /recorded no run branch/)

    // Arm 2 — back on the real run branch the answer is still a verdict about the task, reached
    // through the fail-open path because a base-valued record reads as absent.
    g(['checkout', '--quiet', 'run-branch'])
    lines.length = 0
    assert.equal(
      await runCli(['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root], io),
      4,
      lines.join('\n'),
    )
    assert.match(lines.join('\n'), /recorded no run branch/)
  })
})

// The repair. `gate` runs on the run branch once per phase for the life of the run, so a value
// `init-run` could not know is fixed by the first gate — this is what keeps the guard from being
// permanently blind on a run that followed the documented order.
test('gate records the run branch when init-run could not', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    g(['checkout', '--quiet', 'main'])
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')
    assert.equal(JSON.parse(await readFile(planFile, 'utf8')).runBranch, undefined)

    // The operator checks out the run branch, as the gate requires anyway.
    g(['checkout', '--quiet', 'run-branch'])
    await writeEnforcementManifest(root)
    lines.length = 0
    await runCli(['gate', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    assert.equal(JSON.parse(await readFile(planFile, 'utf8')).runBranch, 'run-branch')
  })
})

// The earliest repair, and the one that matters for a phase's own teammates: `workflow` runs
// immediately before dispatch, so the guard's input is right before anything it governs can stop.
//
// Run with AND without a configured implementer tier, because those are two different code paths
// through this command and only one of them was ever exercised. `workflow` reads plan.json into
// memory near its top and writes that object back when a tier changes — so a refresh performed
// before that write was silently reverted, and only when a tier was configured. The control case
// is what makes the difference visible rather than assumed.
for (const withTier of [false, true]) {
  test(`workflow records the run branch before the phase it dispatches (tier configured: ${withTier})`, async () => {
    await withRepo(async ({ root, planPath, io, git: g }) => {
      g(['checkout', '--quiet', 'main'])
      await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
      const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')
      const afterInit = JSON.parse(await readFile(planFile, 'utf8'))
      assert.equal(afterInit.runBranch, undefined)

      // The tier is configured AFTER init-run, and that ordering is what makes the probe below
      // mean anything. Written before it, `init-run` stamps `tierSource: 'configured'` itself and
      // workflow's loop takes its `continue` — so `retier` stays FALSE, the retier write never
      // happens, and a test asserting `tierSource === 'configured'` is satisfied by init-run's own
      // write while proving nothing about the two writes racing.
      if (withTier) {
        assert.equal(afterInit.tasks.find((t) => t.id === 'T1').tierSource, 'inferred')
        await writeFile(
          path.join(root, 'fleetmates.gate.json'),
          JSON.stringify({ agents: { implementer: { tier: 'capable' } }, phases: { default: { checks: [] } } }),
          'utf8',
        )
      }

      g(['checkout', '--quiet', 'run-branch'])
      await runCli(['workflow', '--run', 'r1', '--phase', '1', '--root', root], io)
      const plan = JSON.parse(await readFile(planFile, 'utf8'))
      assert.equal(plan.runBranch, 'run-branch', 'the refresh was written and then clobbered')
      if (withTier) {
        // Changed BY THIS `workflow` INVOCATION, from the `inferred` asserted above — so `retier`
        // was true, the retier write really happened, and the two writes genuinely raced.
        assert.equal(plan.tasks.find((t) => t.id === 'T1').tierSource, 'configured')
        assert.equal(plan.tasks.find((t) => t.id === 'T1').tier, 'capable')
      }
    })
  })
}

// The other two refresh sites, which had no test at all and were both deletable with the suite
// green. Each is a real repair opportunity on a run whose `init-run` could not know the branch.
for (const [command, extra] of [['finish', []], ['prune-run', []]]) {
  test(`${command} records the run branch when init-run could not`, async () => {
    await withRepo(async ({ root, planPath, io, git: g }) => {
      g(['checkout', '--quiet', 'main'])
      await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
      const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')
      assert.equal(JSON.parse(await readFile(planFile, 'utf8')).runBranch, undefined)

      g(['checkout', '--quiet', 'run-branch'])
      await writeEnforcementManifest(root)
      await runCli([command, '--run', 'r1', '--plan', 'plan.md', '--root', root, ...extra], io)
      assert.equal(
        JSON.parse(await readFile(planFile, 'utf8')).runBranch,
        'run-branch',
        `${command} did not record the run branch`,
      )
    })
  })
}

// The refresh reads plan.json, which is teammate-writable. It must never be the thing that
// crashes a command — and a corrupt file must still reach `gate`'s fail-closed path, which
// produces parseable JSON on stdout rather than a raw stack with unescaped bytes.
test('gate fails closed with parseable JSON when plan.json is corrupt', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeEnforcementManifest(root)
    await writeFile(path.join(root, '.fleetmates', 'r1', 'plan.json'), '{ not json', 'utf8')

    lines.length = 0
    const code = await runCli(['gate', '--run', 'r1', '--plan', 'plan.md', '--root', root], io)
    const out = lines.join('\n')
    assert.equal(code, 1, out)
    // Parseable, which is the whole contract of this command's stdout.
    const parsed = JSON.parse(out)
    assert.equal(parsed.verdict, 'FAIL')
    assert.ok(parsed.failed.includes('run-state'), `run-state not among ${JSON.stringify(parsed.failed)}`)
    assert.match(parsed.error, /could not read run state/)
  })
})

// `rebuild-state` is the documented FIRST recovery step, reached exactly when things are already
// wrong. Writing `rebuildRunState`'s output verbatim dropped both fields, so recovery silently
// disarmed the hook: the same payload that blocked before a rebuild allowed after it. Both are
// re-derivable here, so a rebuild now REPAIRS a run that never had them.
test('rebuild-state restores the plan path and the run branch instead of dropping them', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    g(['checkout', '--quiet', 'main'])
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    g(['checkout', '--quiet', 'run-branch'])
    const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')
    // Initialised on the base branch, so there is nothing recorded to preserve — which makes
    // this a repair rather than a preservation, and is the state recovery actually finds.
    assert.equal(JSON.parse(await readFile(planFile, 'utf8')).runBranch, undefined)

    lines.length = 0
    const code = await runCli(
      ['rebuild-state', '--run', 'r1', '--plan', 'plan.md', '--force', '--root', root],
      io,
    )
    assert.equal(code, 0, lines.join('\n'))
    const plan = JSON.parse(await readFile(planFile, 'utf8'))
    assert.equal(plan.planPath, 'plan.md')
    assert.equal(plan.runBranch, 'run-branch')
    // And it says what it wrote: a rebuild that quietly changed what the hook can confirm is
    // the failure being fixed.
    assert.match(lines.join('\n'), /rebuilt plan\.json with planPath plan\.md and run branch run-branch/)
  })
})

// `rebuild-state` was the last writer that could still overwrite a good value — it writes the
// field inline rather than through `rememberRunBranch`, so fill-if-absent did not apply to it.
// Run from an unrelated branch it replaced a correct `run-branch` with the checkout, and because
// fill-if-absent then protects the new value, nothing could repair it: enforcement permanently
// off, from the command an operator reaches for when things are already broken.
test('rebuild-state keeps the recorded run branch rather than adopting the checkout', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')
    assert.equal(JSON.parse(await readFile(planFile, 'utf8')).runBranch, 'run-branch')
    await writeEnforcementManifest(root)

    g(['checkout', '--quiet', '-b', 'feature/foo'])
    lines.length = 0
    assert.equal(
      await runCli(['rebuild-state', '--run', 'r1', '--plan', 'plan.md', '--force', '--root', root], io),
      0,
      lines.join('\n'),
    )
    assert.equal(
      JSON.parse(await readFile(planFile, 'utf8')).runBranch,
      'run-branch',
      'a rebuild from an unrelated branch re-pointed the run at that branch',
    )
    // It says what it kept, rather than naming the branch it happened to be standing on.
    assert.match(lines.join('\n'), /kept from the previous plan\.json/)

    // The harm, asserted directly: on the real run branch the guard must still match, so the
    // recomputed checks still produce a verdict about the task.
    g(['checkout', '--quiet', 'run-branch'])
    lines.length = 0
    assert.equal(
      await runCli(['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root], io),
      3,
      lines.join('\n'),
    )
    assert.doesNotMatch(lines.join('\n'), /cannot verify completion/)
  })
})

// The read that carries a value forward is wrapped, and the wrapper is load-bearing: recovering
// from a corrupt plan.json is squarely this command's job, so an unreadable one must carry nothing
// forward rather than throwing a SyntaxError out of the CLI. Nothing drove that path.
test('rebuild-state recovers from a corrupt plan.json instead of throwing', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeFile(path.join(root, '.fleetmates', 'r1', 'plan.json'), '{ not json', 'utf8')

    lines.length = 0
    const code = await runCli(
      ['rebuild-state', '--run', 'r1', '--plan', 'plan.md', '--force', '--root', root],
      io,
    )
    assert.equal(code, 0, lines.join('\n'))
    const plan = JSON.parse(await readFile(path.join(root, '.fleetmates', 'r1', 'plan.json'), 'utf8'))
    // Nothing to carry, so the branch is derived — which is the recovery case this command exists
    // for, reached here through a corrupt file rather than a missing one.
    assert.equal(plan.runBranch, 'run-branch')
    assert.equal(plan.planPath, 'plan.md')
    // ...and it must NOT claim to have kept anything, since there was nothing to keep. Only the
    // positive arm of this line was pinned, so making the suffix unconditional survived.
    assert.doesNotMatch(lines.join('\n'), /kept from the previous plan\.json/)
  })
})

// The same negative arm on the ordinary recovery path, where the run directory is simply gone.
test('rebuild-state does not claim to have kept a run branch it derived', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await rm(path.join(root, '.fleetmates', 'r1'), { recursive: true, force: true })

    lines.length = 0
    assert.equal(await runCli(['rebuild-state', '--run', 'r1', '--plan', 'plan.md', '--root', root], io), 0, lines.join('\n'))
    assert.equal(
      JSON.parse(await readFile(path.join(root, '.fleetmates', 'r1', 'plan.json'), 'utf8')).runBranch,
      'run-branch',
    )
    assert.match(lines.join('\n'), /run branch run-branch/)
    assert.doesNotMatch(lines.join('\n'), /kept from the previous plan\.json/)
  })
})

// End to end, on the exact reproduction: a hook payload that blocks, a rebuild, and the same
// payload afterwards. Before the fix the second answer was a permanent 4.
test('a rebuild does not disarm the enforcement guard', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await writeEnforcementManifest(root)
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const argv = ['complete', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--enforcement-only', '--root', root]

    lines.length = 0
    assert.equal(await runCli(argv, io), 3, lines.join('\n'))

    lines.length = 0
    assert.equal(await runCli(['rebuild-state', '--run', 'r1', '--plan', 'plan.md', '--force', '--root', root], io), 0)

    lines.length = 0
    assert.equal(await runCli(argv, io), 3, `the rebuild disarmed the guard: ${lines.join('\n')}`)
  })
})

test('init-run records the plan path repo-relative with forward slashes', async () => {
  await withRepo(async ({ root, planPath, io }) => {
    assert.equal(path.isAbsolute(planPath), true, 'the fixture hands init-run an absolute path')
    assert.equal(await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io), 0)
    const plan = JSON.parse(await readFile(path.join(root, '.fleetmates', 'r1', 'plan.json'), 'utf8'))
    // The gate reads this out of git at the anchor, and git paths are always `/`-separated.
    // An absolute path from one machine means nothing on another.
    assert.equal(plan.planPath, 'plan.md')
  })
})

// Both spellings reach `init-run`: callers that build the path from a root pass it absolute, a
// hand-typed invocation passes it relative. Resolving a relative one against the process cwd
// instead of `--root` recorded a path climbing out of the repository, which `git show
// <anchor>:<path>` can never read.
test('init-run records the same plan path whether it is given relative or absolute', async () => {
  await withRepo(async ({ root, planPath, io }) => {
    const planFile = path.join(root, '.fleetmates', 'r1', 'plan.json')

    assert.equal(await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io), 0)
    assert.equal(JSON.parse(await readFile(planFile, 'utf8')).planPath, 'plan.md')

    // Relative, with the process cwd somewhere else entirely — which it always is here, since
    // the suite runs from the repository being tested, not from the temp fixture.
    assert.notEqual(path.resolve('plan.md'), planPath, 'the fixture must not sit in the cwd')
    assert.equal(await runCli(['init-run', 'plan.md', '--run', 'r2', '--root', root], io), 0)
    const relPlan = JSON.parse(await readFile(path.join(root, '.fleetmates', 'r2', 'plan.json'), 'utf8'))
    assert.equal(relPlan.planPath, 'plan.md')
    assert.doesNotMatch(relPlan.planPath, /\.\./, 'the recorded path climbs out of the repository')
  })
})

test('init-run records a nested plan path with forward slashes on every platform', async () => {
  await withRepo(async ({ root, io, git: g }) => {
    await mkdir(path.join(root, 'docs', 'plans'), { recursive: true })
    const nested = path.join(root, 'docs', 'plans', 'p.md')
    await writeFile(nested, PLAN, 'utf8')
    g(['add', 'docs'])
    g(['commit', '--quiet', '-m', 'nested plan'])
    assert.equal(await runCli(['init-run', nested, '--run', 'r1', '--root', root], io), 0)
    const plan = JSON.parse(await readFile(path.join(root, '.fleetmates', 'r1', 'plan.json'), 'utf8'))
    assert.equal(plan.planPath, 'docs/plans/p.md')
  })
})

// The ids `init-run` accepts and the ids the location record accepts have to be the same set.
// Where they diverged, a run initialised with such an id parsed, phased and dispatched normally
// while every teammate's `locate` failed at its first act — enforcement silently off for the
// whole run, indistinguishable from a clean pass.
//
// This is a CROSS-FILE check on purpose. Restating the rule in cli.mjs is unavoidable (the
// store keeps its predicate private), and a restatement pinned only by tests written against
// the same restatement pins nothing. Every id below is put to BOTH implementations and their
// answers compared, so a drift in either direction fails here.
//
// WHICH CLAUSES THIS REACHES, stated rather than assumed — an earlier version of this comment
// claimed "a drift in either direction fails here" while the corpus reached fewer than half of
// them, and two of the misses shipped green:
//   reached — NFC (`r` + combining acute), `..`, the empty component (`a//b`), the leading `-`,
//             the character allowlist, the invisibility clause, and BOTH byte caps.
//
// THE BYTE CAPS. This comment has been wrong three times, each time by claiming a generality the
// members did not have, so it now ENUMERATES instead of asserting.
//
// The mechanism: every assertion compares `cli.mjs`'s answer against `state.mjs`'s for the same
// id. What that catches is DISAGREEMENT between the two, and nothing else. The exported constants
// keep a literal in this file from drifting; they cannot check the constant, because both sides of
// an assertion that uses them move together.
//
// What the members below actually catch, per cap, verified by mutation:
//   RAISED  — caught by the one-byte-past member (129 for the task cap, 256 for the run cap).
//             `idRefusal` follows the constant and accepts; the store keeps its own limit and
//             refuses; they disagree.
//   LOWERED — caught by the AT-CAP member (128 and 255). `idRefusal` follows down and refuses;
//             the store still accepts; they disagree. Any lowering at all crosses these.
//
// What this file does NOT do, and what covers it instead. An earlier version of this comment said
// a change made CONSISTENTLY in both `cli.mjs` and `state.mjs` would stay green. That was wrong,
// and wrong in a way worth recording, because it understated the coverage rather than overstating
// it: the STORE's caps are pinned independently, with absolute literals, in both directions, by
// `tests/state.test.mjs` — `:343` rejects a 256-byte run id, `:355` rejects a 129-byte task id, and
// `:405` accepts a 255/128 pair. So the corpus here pins cli-vs-store AGREEMENT, that file pins the
// store's own values, and moving both together fails there.
//
// The genuine limits, stated small:
//   - the members are boundary probes, not a range sweep: nothing here says anything about ids
//     strictly between the short members and the caps.
//   - `tests/state.test.mjs` is not in this task's file set, so this note is a claim about a
//     neighbouring file — re-read it before relying on it rather than trusting this sentence.
//
// The cap members are kept apart from ID_CORPUS because ID_CORPUS is also driven through
// `init-run`, where a run id becomes a directory name — a 255-byte one makes a ~327-character
// path, which works on this host but is a filesystem question, not a rule question. These are
// applied only to the two direct comparisons, where an id never reaches a path.
// LITERAL LENGTHS, never `MAX_TASK_ID_BYTES + 1`. Building a member from the constant is the
// round-5 mistake in a new place: the member would follow the constant, land back on the same side
// of the boundary, and agree with the store again. These numbers are the STORE's limits, which are
// the fixed points both implementations are measured against.
const ID_CAP_CORPUS = [
  'r'.repeat(128), // at the task cap: both accept, so LOWERING MAX_TASK_ID_BYTES is caught
  'r'.repeat(129), // one past it: both refuse, so RAISING it is caught
  'r'.repeat(255), // at the run cap
  'r'.repeat(256), // one past it
]
// The single-component clause is unreachable through `init-run` (a plan's ids are always
// `T<digits>`); it is cross-checked directly against `idRefusal` in the test below this one.
// `_` is in the allowlist and `/` is a component separator rather than a member of one, so both
// spellings are here as ACCEPTED cases: the two the printed refusal used to describe backwards.
const ID_CORPUS = [
  'r1', 'ok.id', 'a-b', '2026/substop', 'T1', 'r_1',
  // Written as escapes, not as literals: several of these render as nothing, and a corpus whose
  // members cannot be told apart by reading the source is not a corpus.
  'r;1', 'r 1', 'r:1', 'r*1', '-r1', 'r\u{1f642}', 'r\u{200c}1', 'r\t1', 'a..b',
  // Over both caps. The boundary members live in ID_CAP_CORPUS below, which is applied only where
  // an id never becomes a path component.
  'r'.repeat(300),
  // Not in NFC: `e` + U+0301 COMBINING ACUTE. Refused rather than folded, because nothing else in
  // the repository normalises, so a folded id would name a directory that does not exist.
  'r\u0065\u0301x',
  // An empty component. `//` is neither `.` nor `..` and passes the character allowlist on both
  // sides of itself, so only the empty-component clause refuses it.
  'a//b',
  // The OTHER half of the same clause. `.` is in the character allowlist, so a `.` component
  // passes every other check — with `|| component === '.'` deleted, `init-run --run .` exits 0
  // while every `locate --run .` the run then issues exits 2. `a//b` alone left that half
  // unreached, which is the same shape of hole the invisible-character clause had.
  'a/./b',
  // THE INVISIBLE CLASS, and the reason this corpus is not just a list of obvious junk. Only
  // these reach the `Default_Ignorable_Code_Point` clause: every other rejected member above is
  // already refused by the character allowlist, so with only those the clause could be deleted
  // with the whole suite green — which was true of an earlier version of this corpus, U+200C
  // included (it is Cf, and Cf is outside `\p{L}\p{M}\p{N}`).
  //
  // These four are each accepted by the allowlist and refused only for being invisible: U+FE00
  // VARIATION SELECTOR-1 is Mn, and U+115F, U+1160 and U+3164 are Lo. An id nobody can see makes
  // a second git ref that reads exactly like the honest one.
  'r\u{fe00}1', 'r\u{115f}1', 'r\u{1160}1', 'r\u{3164}1',
]

test('init-run accepts exactly the run ids the location record can hold', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    const { writeLocation } = await stateModule()
    for (const id of ID_CORPUS) {
      let storeAccepts = true
      try {
        await writeLocation(root, id, 'T1', { worktree: root, branch: 'b' })
      } catch {
        storeAccepts = false
      }
      lines.length = 0
      const code = await runCli(['init-run', planPath, '--run', id, '--root', root], io)
      assert.equal(
        code === 0,
        storeAccepts,
        `init-run and writeLocation disagree about ${JSON.stringify(id)}: init-run exit ${code}, store accepts ${storeAccepts}\n${lines.join('\n')}`,
      )
    }
  })
})

// The SINGLE-COMPONENT half of the rule, which no `init-run` invocation can reach: a plan's task
// ids are built as `T${digits}` by plan-parser.mjs, so the loop in `init-run` that applies this is
// defence in depth and testing it through the CLI would be testing nothing. The rule itself still
// has to match the store, because `locate --task <id>` is what every teammate runs first — so it
// is put to `idRefusal` and to `writeLocation` directly, in the taskId position.
test('the task-id rule accepts exactly the task ids the location record can hold', async () => {
  await withRepo(async ({ root }) => {
    const { writeLocation } = await stateModule()
    for (const id of [...ID_CORPUS, ...ID_CAP_CORPUS]) {
      let storeAccepts = true
      try {
        await writeLocation(root, 'r1', id, { worktree: root, branch: 'b' })
      } catch {
        storeAccepts = false
      }
      const refusal = idRefusal('--task', id, { nested: false, maxBytes: MAX_TASK_ID_BYTES })
      assert.equal(
        refusal === null,
        storeAccepts,
        `idRefusal and writeLocation disagree about task id ${JSON.stringify(id)}: refusal ${JSON.stringify(refusal)}, store accepts ${storeAccepts}`,
      )
    }
  })
})

// The RUN position of the same direct comparison. It exists for the cap members: driving a
// 255-byte id through `init-run` would make it a directory component, and that is a filesystem
// question (path length limits) rather than a rule question. Here the id never becomes a path —
// `writeLocation` stores a runId inside the record's JSON, and addresses the file by the hash of
// the worktree — so the caps can be probed at their exact boundaries on any platform.
test('the run-id rule accepts exactly the run ids the location record can hold', async () => {
  await withRepo(async ({ root }) => {
    const { writeLocation } = await stateModule()
    for (const id of [...ID_CORPUS, ...ID_CAP_CORPUS]) {
      let storeAccepts = true
      try {
        await writeLocation(root, id, 'T1', { worktree: root, branch: 'b' })
      } catch {
        storeAccepts = false
      }
      const refusal = idRefusal('--run', id, { nested: true, maxBytes: MAX_RUN_ID_BYTES })
      assert.equal(
        refusal === null,
        storeAccepts,
        `idRefusal and writeLocation disagree about run id ${JSON.stringify(id)}: refusal ${JSON.stringify(refusal)}, store accepts ${storeAccepts}`,
      )
    }
  })
})

// The one place the two positions genuinely differ, which a corpus applied to only one of them
// could never show: a run id may nest, a task id may not.
test('a nested id is a usable run id and never a usable task id', () => {
  assert.equal(idRefusal('--run', '2026/substop', { nested: true, maxBytes: MAX_RUN_ID_BYTES }), null)
  const refusal = idRefusal('--task', '2026/substop', { nested: false, maxBytes: MAX_TASK_ID_BYTES })
  assert.notEqual(refusal, null, 'a task id naming a path was accepted')
  assert.match(refusal, /must name one component/)
})

test('init-run names the offending id and character rather than failing later at locate', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    lines.length = 0
    const code = await runCli(['init-run', planPath, '--run', 'r;1', '--root', root], io)
    assert.equal(code, 2)
    const out = lines.join('\n')
    assert.match(out, /r;1/)
    assert.doesNotMatch(out, /^phase 1:/m, 'a rejected run must not also report its phases')
  })
})

// The id refusal is a print site like any other, and it prints a value straight off argv while
// exiting 2 — a refusal is the line most worth forging. Not folded into SANITISED_SITES because
// those rows all assert a verdict the CLI still reaches; this one is about a command that stops
// before doing anything, which is a different shape.
test('the init-run id refusal cannot be made to draw a forged terminal write', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    lines.length = 0
    const code = await runCli(['init-run', planPath, '--run', CLI_C1_FORGERY, '--root', root], io)
    assert.equal(code, 2)
    assertNoForgedTerminalWrite(lines.join('\n'))
    // And it really is the id rule refusing, not some earlier guard: the message names the id.
    assert.match(lines.join('\n'), /--run/)
  })
})

test('init-run refuses an invisible character in a run id and still shows it', async () => {
  await withRepo(async ({ root, planPath, io, lines }) => {
    lines.length = 0
    const code = await runCli(['init-run', planPath, '--run', 'r\u200c1', '--root', root], io)
    assert.equal(code, 2)
    // Printed as an escape: a refusal that drops the character it complains about cannot be
    // acted on, and this one renders as nothing at all.
    assert.match(lines.join('\n'), /200c/i)
  })
})

// A `## Destination` heading with no prose under it, while `## Out of Scope` exists — the
// missing-destination refusal. `init-run` is run against a GOOD plan first so the run exists,
// then the defective plan is committed and becomes what sits at the anchor.
const PLAN_DEFECTIVE_SECTIONS = `# A plan

## Destination

## Out of Scope

- Caching — the destination is the verdict, not latency

### Task 1: A

**Files:**
- Create: \`a.mjs\`
`

// THE DECISION (user, 2026-08-22): rebuild-state exists to restore state after .fleetmates/ is
// lost. A defect in a plan committed long ago must not make that impossible — the operator
// cannot fix a historical commit, and fixing the working-tree copy does not clear it because
// the plan is read from git at the anchor. So the three section fields degrade to
// null / [] / [] with a warning, and everything git CAN vouch for is still rebuilt.
test('rebuild-state recovers from a section defect in the plan at the anchor instead of refusing', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tm-cli-'))
  try {
    git(root, ['init', '--quiet', '--initial-branch=main'])
    git(root, ['config', 'user.email', 'test@example.com'])
    git(root, ['config', 'user.name', 'Test'])
    // The DEFECTIVE plan is what gets committed, so it is what sits at the anchor.
    await writeFile(path.join(root, 'plan.md'), PLAN_DEFECTIVE_SECTIONS, 'utf8')
    await writeFile(path.join(root, '.gitignore'), '.fleetmates/\n', 'utf8')
    git(root, ['add', '.'])
    git(root, ['commit', '--quiet', '-m', 'initial'])
    git(root, ['checkout', '--quiet', '-b', 'run-branch'])
    // The operator corrects the copy on disk but does not commit it. `init-run` reads the
    // working tree, so it succeeds and the run exists.
    await writeFile(path.join(root, 'plan.md'), PLAN_WITH_SECTIONS, 'utf8')
    const lines = []
    const io = { out: (t) => lines.push(t), err: () => {} }
    assert.equal(await runCli(['init-run', path.join(root, 'plan.md'), '--run', 'r1', '--root', root], io), 0)

    await rm(path.join(root, '.fleetmates'), { recursive: true, force: true })
    lines.length = 0

    const code = await runCli(['rebuild-state', '--run', 'r1', '--plan', 'plan.md', '--base', 'main', '--root', root], io)
    assert.equal(code, 0, `expected recovery, got exit ${code}: ${lines.join('\n')}`)

    const plan = await readPlan(root, 'r1')
    assert.equal(plan.destination, null)
    assert.deepEqual(plan.notYetSpecified, [])
    assert.deepEqual(plan.outOfScope, [])
    // Everything git can vouch for is still rebuilt.
    assert.equal(plan.planPath, 'plan.md')
    const status = await readStatus(root, 'r1')
    assert.deepEqual(status.tasks.map((t) => t.id), ['T1'])

    // The warning has to say which command degraded the fields, and that the plan came from
    // git at the anchor rather than the working tree — without that, an operator who has
    // already corrected plan.md on disk cannot tell why the warning persists.
    const out = lines.join('\n')
    assert.match(out, /rebuild-state/)
    assert.match(out, /anchor/)
    assert.match(out, /destination/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// --- pinning four claims the reviews found unpinned (run fog followups) ---------------------

// SIBLING OF the missing-question test above, for the OTHER entry-level refusal. The comment at
// formatPlanSectionError states both branches get identical control-byte neutralisation, but
// only missing-question was pinned: reverting the missing-reason branch to
// `JSON.stringify(err.entry)` left the whole suite green. An Out of Scope entry with no
// separator takes this branch, so the same cursor-erase payload reaches it.
test('init-run neutralises control bytes in a quoted Out of Scope entry', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const planPath = path.join(root, 'forged-scope-plan.md')
    await writeFile(
      planPath,
      `## Destination\n\nSomething landable.\n\n## Out of Scope\n\n- Deploy \x1b[2A\x1b[0Jrollout\n\n## Statement\n\nDo the thing.\n\n## Acceptance\n\n- The thing is done\n\n${PLAN}`,
      'utf8',
    )
    git(root, ['add', '.'])
    git(root, ['commit', '--quiet', '-m', 'add forged scope plan'])
    const code = await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    assert.equal(code, 2)
    const out = lines.join('\n')
    assert.match(out, /^plan defect: Out of Scope entry 1 \(line 7\) has no reason\./)
    // The payload must arrive as visible tokens, never as bytes the terminal executes.
    assert.match(out, /  - "Deploy <0x1B>\[2A<0x1B>\[0Jrollout"$/)
    assert.doesNotMatch(out, /\x1b/, 'a raw ESC reached the operator terminal')
  })
})

// The section guard sits ABOVE `assignPhases(parsePlan(...))` deliberately, so a plan malformed
// in BOTH ways reports the section defect rather than the task failure. Nothing pinned that:
// hoisting the task derivation above the guard left the suite green, and a plan with a
// dependency cycle plus a section defect then died on `unsatisfiable dependencies` instead.
test('init-run reports a section defect ahead of a task defect in the same plan', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const planPath = path.join(root, 'doubly-bad-plan.md')
    await writeFile(
      planPath,
      '## Destination\n\n## Out of Scope\n\n- Caching — the destination is the verdict\n\n'
      + '### Task 1: A\n\n**Files:**\n- Create: `a.mjs`\n\n**Depends:** T2\n\n'
      + '### Task 2: B\n\n**Files:**\n- Create: `b.mjs`\n\n**Depends:** T1\n',
      'utf8',
    )
    git(root, ['add', '.'])
    git(root, ['commit', '--quiet', '-m', 'add doubly bad plan'])
    const code = await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    assert.equal(code, 2)
    const out = lines.join('\n')
    assert.match(out, /plan defect: this plan has an Out of Scope section but no Destination\./)
    assert.doesNotMatch(out, /unsatisfiable dependencies/, 'the task failure outran the section guard')
  })
})

// The notes come from `.fleetmates/<run>/plan.json`, recorded when `init-run` last ran, while the
// verdict above them is computed from the plan at the git anchor. Amend and commit the plan
// without re-running `init-run` and the two halves of one report describe different versions of
// it, with nothing saying so. The fix is not to change which source the notes use — that is the
// reader the task specified — but to stop the report presenting a stale half as current.
test('finish marks plan notes as stale when the plan at the anchor has moved on', async () => {
  await withRepo(async ({ root, io, lines, git: g }) => {
    const planPath = path.join(root, 'foggy-plan.md')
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

    // The fog entry is resolved and the change committed — but `init-run` is NOT re-run, so
    // plan.json still carries it.
    g(['checkout', '--quiet', 'main'])
    await writeFile(planPath, PLAN_WITH_DESTINATION_AND_FOG.replace(
      '- Where does a resolved fog entry go once someone decides it?\n', '',
    ), 'utf8')
    g(['add', '.'])
    g(['commit', '--quiet', '-m', 'resolve the fog entry'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', 'main'])

    lines.length = 0
    await runCli(['finish', '--run', 'r1', '--plan', 'foggy-plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    // The stale entry is still shown — it is what plan.json holds — but no longer presented as
    // the current state of the plan.
    assert.match(out, /Where does a resolved fog entry go once someone decides it\?/)
    assert.match(out, /stale|out of date|no longer match/i)
    assert.match(out, /init-run/, 'the advisory must say how to refresh it')
  })
})

// Drift in the WORDING of a fog entry, at an unchanged count. The two tests above both change the
// LENGTH of the list, so `recorded.length === current.length` alone satisfied them and deleting
// the per-entry text comparison in `samePlanNotes` left them green — a question rewritten to ask
// something else read as unchanged. Found by mutation.
test('finish marks plan notes as stale when a fog entry is reworded but the count is the same', async () => {
  await withRepo(async ({ root, io, lines, git: g }) => {
    const planPath = path.join(root, 'foggy-plan.md')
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

    // One entry before, one entry after — only the words differ, and they ask a different thing.
    g(['checkout', '--quiet', 'main'])
    await writeFile(planPath, PLAN_WITH_DESTINATION_AND_FOG.replace(
      '- Where does a resolved fog entry go once someone decides it?',
      '- Who owns the run branch after the integrator has merged the last phase?',
    ), 'utf8')
    g(['add', '.'])
    g(['commit', '--quiet', '-m', 'reword the fog entry'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', 'main'])

    lines.length = 0
    await runCli(['finish', '--run', 'r1', '--plan', 'foggy-plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /stale|out of date|no longer match/i, 'a reworded entry at the same count read as unchanged')
  })
})

// The advisory's remedy has a direction. `init-run` records from the WORKING TREE plan, while the
// anchor is the plan committed at merge-base(base, run) — so when plan.json is AHEAD, re-running
// init-run rewrites the identical plan.json and the advisory fires again, forever. It must not
// send the operator round a loop; it has to name the case where the edit simply has not reached
// the anchor yet.
test('the staleness advisory names the remedy for plan.json being ahead of the anchor', async () => {
  await withRepo(async ({ root, io, lines, git: g }) => {
    const planPath = path.join(root, 'foggy-plan.md')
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

    // Amend the plan and re-record it, WITHOUT the edit reaching the base branch. plan.json is now
    // ahead of the anchor, which is the direction re-running init-run cannot fix.
    await writeFile(planPath, PLAN_WITH_DESTINATION_AND_FOG.replace(
      '- Where does a resolved fog entry go once someone decides it?',
      '- Where does a resolved fog entry go?\n- Who owns the run branch at the end?',
    ), 'utf8')
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)

    lines.length = 0
    await runCli(['finish', '--run', 'r1', '--plan', 'foggy-plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /stale|no longer match/i, 'the two sources do differ, so the advisory must fire')
    assert.match(out, /base branch|reached the anchor|has not reached/i,
      'the advisory must name the ahead case, not only tell the operator to re-run init-run')
  })
})

// A `--no-fleet` gate names its phase from the manifest — `default` here — and emits a verdict
// carrying `phaseName` with no integer `phase`. `fix` requires `--phase <integer>` because its
// task filter and round counter are numeric, so such a verdict can never be adjudicated by it.
// That is a real boundary and not a typo, but the refusal read as one: a bare "missing required
// argument" is what a mistyped flag gets, so an operator following the phase-gate skill end to
// end was told nothing about why. Found by running gate and fix back to back.
test('fix explains that a named-phase verdict has no task set to adjudicate', async () => {
  await withRepo(async ({ root, io, lines }) => {
    const verdictPath = path.join(root, 'verdict.json')
    await writeFile(verdictPath, JSON.stringify({
      verdict: 'FAIL', failed: ['review'], phaseName: 'default', results: [],
    }), 'utf8')
    lines.length = 0
    const code = await runCli(
      ['fix', '--run', 'r1', '--phase', 'default', '--verdict', verdictPath, '--root', root],
      io,
    )
    assert.equal(code, 2)
    // The MESSAGE line only. Asserting against the whole output passed against the old refusal,
    // because `USAGE` is dumped beneath it and the usage text itself contains `--no-fleet`.
    const message = lines.join('\n').split('\n\n')[0]
    assert.match(message, /keyed by numeric phase|no task branches/i,
      'the refusal must name the case rather than reading as a mistyped flag')
    // And must NOT claim a named phase has no task set: `tasksOfPhase` returns every task of the
    // run for a non-integer name. An earlier wording said exactly that and was false.
    assert.doesNotMatch(message, /named phase has no task set/i, 'the refusal overstates')
    assert.doesNotMatch(message, /^missing required argument/,
      'a real boundary must not be reported as a typo')
  })
})

// The named-phase refusal returned before the generic line, so every OTHER missing flag on the
// same invocation went unreported and the operator was bounced a second time for something the
// CLI already knew was absent. Both are said at once.
test('the named-phase refusal still lists the other missing arguments', async () => {
  await withRepo(async ({ root, io, lines }) => {
    lines.length = 0
    const code = await runCli(['workflow', '--phase', 'default', '--root', root], io)
    assert.equal(code, 2)
    const message = lines.join('\n').split('\n\n')[0]
    assert.match(message, /keyed by numeric phase/i, 'the phase boundary must still be explained')
    assert.match(message, /--run/, 'the other missing argument must not be swallowed')
  })
})

// The other side: when the two sources agree, the report says nothing extra. An advisory that
// fires on every run is one an operator learns to ignore.
test('finish says nothing about staleness when plan.json matches the plan at the anchor', async () => {
  await withRepo(async ({ root, io, lines, git: g }) => {
    const planPath = path.join(root, 'foggy-plan.md')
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
    lines.length = 0
    await runCli(['finish', '--run', 'r1', '--plan', 'foggy-plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    assert.match(out, /Not yet specified \(1 open\):/)
    assert.doesNotMatch(out, /stale|out of date|no longer match/i)
  })
})

// Drift in the DESTINATION, not the fog list — the other half of what these notes render. Found
// by mutation: deleting the destination comparison in `samePlanNotes` left the two fog-drift
// tests above green, because neither of them varies the destination.
test('finish marks plan notes as stale when only the destination has changed', async () => {
  await withRepo(async ({ root, io, lines, git: g }) => {
    const planPath = path.join(root, 'foggy-plan.md')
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

    // The fog list is untouched; only the destination prose is rewritten and committed.
    g(['checkout', '--quiet', 'main'])
    await writeFile(planPath, PLAN_WITH_DESTINATION_AND_FOG.replace(
      'The gate answers PASS or FAIL from git alone.',
      'The gate answers PASS or FAIL from git alone, and says why.',
    ), 'utf8')
    g(['add', '.'])
    g(['commit', '--quiet', '-m', 'sharpen the destination'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--quiet', 'main'])

    lines.length = 0
    await runCli(['finish', '--run', 'r1', '--plan', 'foggy-plan.md', '--base', 'main', '--root', root], io)
    const out = lines.join('\n')
    // The recorded destination is still what is shown, and it is now flagged as stale.
    assert.match(out, /Destination: "The gate answers PASS or FAIL from git alone\."/)
    assert.match(out, /no longer match/i)
  })
})

// THE REVIEW DISPATCH'S OWN DETACHMENT REFUSAL, which nothing else in this suite reaches:
// `runCli(['review-dispatch'…])` on a detached HEAD had no coverage at all, and mutating the
// guard to `if (false)` left every one of these files green. What flows through with the guard
// gone is `runBranch: null`, and the dispatch it produces instructs each reviewer to run
// `git worktree add --detach <dir> null` and `git merge-base null <branch>` — and `refs/heads/null`
// is as creatable as `refs/heads/HEAD` was, so this is the same class of hole one layer out.
test('review-dispatch refuses on a detached HEAD instead of dispatching against a null branch', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    await writeReviewManifest(root)
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 1\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['checkout', '--quiet', '--detach', 'HEAD'])
    lines.length = 0
    const code = await runCli(['review-dispatch', '--run', 'r1', '--phase', '1', '--root', root], io)
    assert.equal(code, 4)
    assert.match(lines.join('\n'), /HEAD is detached, so it is on no branch — there is no run branch to review against/)
    // And no dispatch was emitted: a reviewer must not be handed a spec naming a null branch.
    assert.doesNotMatch(lines.join('\n'), /"reviewers"/)
  })
})

// `planAtAnchor`'s refusal, reached through `brief` — it reads the plan every teammate is briefed
// from, and it does not go through `derive`, so it cannot inherit that command's refusal. Mutating
// this guard to `if (false)` also left the suite green; with it gone, a detached HEAD resolved
// `refs/heads/HEAD` and would have briefed the fleet from whatever plan a planted ref named.
test('brief refuses to read the plan at the anchor when HEAD is detached', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    // withRepo already committed plan.md, so the anchor read has something to find; the only
    // thing this fixture changes is where HEAD points.
    g(['checkout', '--quiet', '--detach', 'HEAD'])
    lines.length = 0
    const code = await runCli(['brief', '--run', 'r1', '--task', 'T1', '--plan', 'plan.md', '--root', root], io)
    assert.notEqual(code, 0)
    assert.match(lines.join('\n'), /HEAD is detached, so it is on no branch — there is no run branch to read the plan from/)
  })
})

// `locate` on a detached worktree. The RECORD stores null — the store bounds this field's type and
// length only, and null is the honest answer for "which branch is this worktree on" — but the
// printed line must not render that null as a name. Replacing the label with `printable(branch)`
// leaves every other test in this file green and prints `recorded T1 at /path on null`, which
// names a ref an operator could go and create.
test('locate on a detached worktree names the state rather than printing a null branch', async () => {
  await withRepo(async ({ root, planPath, io, lines, git: g }) => {
    const { findTaskByWorktree } = await stateModule()
    await runCli(['init-run', planPath, '--run', 'r1', '--root', root], io)
    const wt = path.join(root, 'wt-T1')
    g(['worktree', 'add', '--quiet', '--detach', wt, 'HEAD'])
    lines.length = 0
    const code = await runCli(['locate', '--run', 'r1', '--task', 'T1', '--root', wt], io)
    assert.equal(code, 0, lines.join('\n'))
    assert.match(lines.join('\n'), /recorded T1 at .* on \(detached HEAD\)/)
    assert.doesNotMatch(lines.join('\n'), /on null/)
    // The stored value stays null rather than being turned into the display string: a reader
    // asking which branch this worktree is on must get "none", not a name it could resolve.
    const found = await findTaskByWorktree(root, wt)
    assert.equal(found.branch, null)
  })
})
