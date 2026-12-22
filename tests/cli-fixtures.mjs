// Declarations used by more than one of the `cli-*.test.mjs` files split from `cli.test.mjs`. A
// helper only one of those files uses stays in that file.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, stat, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { runCli } from '../scripts/cli.mjs'

// Fake harness binaries here are `#!/usr/bin/env node` scripts on PATH, which Windows cannot execute
// (no shebang support; a real CLI there is a .cmd shim). Tests that spawn one are skipped on win32.
export const WIN32_FAKE_SKIP = process.platform === 'win32' ? 'shebang fake binaries do not execute on win32' : false

export const PLAN = `### Task 1: A

**Files:**
- Create: \`a.mjs\`

### Task 2: B

**Files:**
- Create: \`b.mjs\`

**Depends:** T1
`

export function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

// Whether a worktree is registered, asked by its own final path segment.
//
// NOT by matching the name against `git worktree list` output. That output carries more than
// worktree paths — an abbreviated commit sha on every line, and the temp root's own mkdtemp
// suffix inside every path — and a short name matches those just as happily as it matches a
// worktree. Both sources have really fired: the sha `3a1b132`, and the main worktree line
// `.../Temp/tm-cli-a1TUr0 822d690 [run-branch]`, each of which contains `a1`.
//
// It is worth the helper because the flake is two-sided. In the `doesNotMatch` direction it
// fails a phase on correct behaviour; in the paired `match` direction it PASSES when the
// worktree was wrongly removed, masking a real regression at the same rate it invents a fake
// one. The porcelain form is used because there the path is the entire field.
export function worktreeLeaves(listing) {
  return listing
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => path.basename(line.slice('worktree '.length).trim().replace(/[\\/]+$/, '')))
}

export function hasWorktree(cwd, leaf) {
  return worktreeLeaves(git(cwd, ['worktree', 'list', '--porcelain'])).includes(leaf)
}

// Whether a branch exists, asked by its EXACT name. Not `git branch --list <name>`, whose
// argument is a glob and whose output is decorated with a leading `* ` on the current branch,
// and not `rev-parse --verify`, which exits non-zero for an absent ref — `execFileSync` throws
// on that, so "the branch is gone" and "the git call failed" would arrive as the same
// exception. `for-each-ref` takes a full ref pattern, matches whole path components, and exits
// 0 with empty output when nothing matches, which separates the two.
//
// `%(refname)`, never `%(refname:short)`. The short form abbreviates only as far as stays
// UNAMBIGUOUS, so the moment a tag of the same name exists the very branch this asks about comes
// back as `heads/fleetmates/r1/T1` and an equality test against the bare name reads it as absent.
// That is the same tag-shadowing hazard the command itself has to defend against, landing in the
// helper that checks the defence — first written the short way, and it reported the branch gone
// on a run that had correctly left it in place.
export function hasBranch(cwd, name) {
  const ref = `refs/heads/${name}`
  return git(cwd, ['for-each-ref', '--format=%(refname)', ref]).trim() === ref
}

// Every derived command (gate without --no-fleet, complete) needs a real git repository:
// deriveContext reads the plan from the merge-base commit, not the working tree, so a
// fake or missing repo cannot exercise it. The repo starts with a committed plan.md and
// package.json so the anchor commit always has something to derive from.
//
// The repo is left checked out on `run-branch`, a distinct branch off `main` — not on
// `main` itself. `derive()` refuses to run when the current branch and the base branch
// are the same name (a gate run from the base branch is always vacuous: merge-base(X, X)
// is X's own tip, so every diff and commit range is empty). A test that wants to exercise
// that specific guard checks out `main` itself before calling gate/complete.
export async function withRepo(fn) {
  const root = await mkdtemp(path.join(tmpdir(), 'tm-cli-'))
  git(root, ['init', '--quiet', '--initial-branch=main'])
  git(root, ['config', 'user.email', 'test@example.com'])
  git(root, ['config', 'user.name', 'Test'])
  const planPath = path.join(root, 'plan.md')
  await writeFile(planPath, PLAN, 'utf8')
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'x' }), 'utf8')
  // Ignored so that init-run's own state files (.fleetmates/<runId>/*.json) never make the
  // ownership check see an untracked, "dirty" worktree — the same as any real project
  // adopting this tooling would configure.
  await writeFile(path.join(root, '.gitignore'), '.fleetmates/\n', 'utf8')
  git(root, ['add', '.'])
  git(root, ['commit', '--quiet', '-m', 'initial'])
  git(root, ['checkout', '--quiet', '-b', 'run-branch'])
  const lines = []
  // Two captured channels, kept apart on purpose: `lines` is the ANSWER (for `workflow`, a
  // JavaScript module a caller redirects into a file), `errLines` is commentary about how that
  // answer was produced. A test that folded them together could not tell a notice printed into
  // the generated source from one printed beside it.
  const errLines = []
  const io = { out: (t) => lines.push(t), err: (t) => errLines.push(t) }
  try {
    await fn({ root, planPath, io, lines, errLines, git: (args) => git(root, args) })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

export async function readStatus(root, runId) {
  return JSON.parse(await readFile(path.join(root, '.fleetmates', runId, 'status.json'), 'utf8'))
}

// `fileset` and `ownership` run on every manifest now — `checksForPhase` injects them when a
// manifest omits them (docs/specs/2026-09-26-protected-paths-design.md) — so a fixture that pins
// anything else has to be a compliant run. `absorbIntoBase` moves whatever the test committed
// straight onto run-branch (a manifest, a plan) onto the base: main fast-forwards to it, so the
// anchor moves past those commits and `ownership` never sees them. Valid only before any merge.
export function absorbIntoBase(g) {
  g(['checkout', '--quiet', 'main'])
  g(['merge', '--quiet', '--ff-only', 'run-branch'])
  g(['checkout', '--quiet', 'run-branch'])
}

// Lands each task through its own conventional branch carrying exactly its declared file, merged
// with --no-ff like `tm-integrator` does. `merge: false` leaves the branches unmerged — a phase
// still in progress, which is what `complete` and a phase-1 `gate` see.
export async function landTasks(g, root, { runId = 'r1', tasks = [['T1', 'a.mjs'], ['T2', 'b.mjs']], merge = true } = {}) {
  for (const [id, file] of tasks) {
    g(['checkout', '--quiet', '-b', `fleetmates/${runId}/${id}`, 'run-branch'])
    await writeFile(path.join(root, file), `export const x = '${id}'\n`, 'utf8')
    g(['add', file])
    g(['commit', '--quiet', '-m', `${id} work`])
    g(['checkout', '--quiet', 'run-branch'])
    if (merge) g(['merge', '--quiet', '--no-ff', '-m', `integrate ${id}`, `fleetmates/${runId}/${id}`])
  }
}

// Writes a fileset+ownership gate manifest so `gate`/`complete` exercise the derived
// checks. `--no-fleet` strips fileset/ownership regardless of what the manifest contains.
export async function writeEnforcementManifest(root) {
  await writeFile(
    path.join(root, 'fleetmates.gate.json'),
    JSON.stringify({
      phases: {
        default: {
          checks: [
            { name: 'noop', kind: 'command', run: 'node -e ""' },
            { name: 'fileset', kind: 'fileset' },
            { name: 'ownership', kind: 'ownership' },
          ],
        },
      },
    }),
    'utf8',
  )
}

// A plan carrying all three header sections, in the shape T1 (plan-sections.mjs) already has
// tests pinning: a Destination, one Not Yet Specified question, and one Out of Scope entry
// with a reason. `init-run` must compile them into plan.json unchanged.
export const PLAN_WITH_SECTIONS = `# A plan

## Destination

The gate answers PASS or FAIL from git alone.

## Not Yet Specified

- Where does a resolved fog entry go once someone decides it?

## Out of Scope

- Caching — the destination is the verdict, not latency

## Statement

Make the gate answer from git.

## Acceptance

- The verdict needs no operator

### Task 1: A

**Files:**
- Create: \`a.mjs\`
`

export async function writeReviewFile(root, runId, name, body) {
  await mkdir(path.join(root, '.fleetmates', runId, 'reviews'), { recursive: true })
  await writeFile(path.join(root, '.fleetmates', runId, 'reviews', name), JSON.stringify(body), 'utf8')
}

// `collect-reviews` stdout is the results JSON and then the line naming the file it wrote, so a
// test after the object has to stop at the closing brace rather than parse the whole capture.
// The brace is found as the LAST line that is exactly `}`: `JSON.stringify(…, null, 2)` indents
// every nested close, so only the document's own final line can be a bare one.
export function collectedResults(lines) {
  const out = lines.join('\n').split('\n')
  const close = out.lastIndexOf('}')
  assert.ok(close >= 0, `no results object on stdout: ${lines.join('\n')}`)
  return JSON.parse(out.slice(0, close + 1).join('\n'))
}

// One POSIX shell word, whatever the string holds — the same helper `tests/gate-runner.test.mjs`
// carries, for the same reason: a check's `run` string is spawned with `shell: true`, so a path
// interpolated into it is the shell's INPUT and not an argument. Single quotes suspend every
// expansion; the only character they cannot carry is `'`, which is closed, escaped and reopened.
export const shqTest = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`

// `node -e <script>` in the spelling the platform's own shell needs. On POSIX the script is one
// single-quoted word and the path is a JSON literal, which is safe for any character. On win32 the
// word is double-quoted, so the script itself must contain no `"` — hence the single-quoted JS
// literal with backslashes doubled, which is what this site carried before and what cmd.exe reads
// correctly.
export const sentinelCheckRun = (sentinelPath, onWin32) => {
  const literal = onWin32 ? `'${sentinelPath.replace(/\\/g, '\\\\')}'` : JSON.stringify(sentinelPath)
  const script = `const fs=require('fs'); const ok=fs.existsSync('deps/marker.txt'); if (ok) fs.writeFileSync(${literal}, 'ran'); process.exit(ok ? 0 : 1)`
  return onWin32 ? `node -e "${script}"` : `node -e ${shqTest(script)}`
}

export function assertNoForgedTerminalWrite(out) {
  const bytes = Buffer.from(out, 'utf8')
  assert.equal(bytes.includes(0x1b), false, 'an ESC byte reached stdout')
  assert.equal(bytes.includes(0x0d), false, 'a CR byte reached stdout')
  assert.equal(bytes.includes(0x08), false, 'a BS byte reached stdout')
  // The same byte set its sibling in `tests/reviews.test.mjs` checks. A bare 8-bit CSI carries no
  // ESC in front of it, so a helper that omitted it would pass a value the other one catches —
  // and the two are asserting one property about one pair of helpers.
  assert.equal(bytes.includes(0x9b), false, 'an 8-bit CSI byte reached stdout')
  // The set `JSON.stringify` does NOT escape is 0x7F, the whole C1 range 0x80-0x9F, and the two
  // line separators. This helper asserts 0x7F and both separators below, and one C1 byte — 0x9B,
  // above — because 0x9B is the only C1 byte with a terminal meaning worth forging; the other 31
  // are unasserted here. What that buys is that a site quoting a value without wrapping it first
  // is visible here rather than only in the C1 assertion above. Asserted on the decoded string
  // for the separators, which are code points rather than single bytes.
  assert.equal(bytes.includes(0x7f), false, 'a DEL byte reached stdout')
  assert.equal(out.includes('\u2028'), false, 'a U+2028 line separator reached stdout')
  assert.equal(out.includes('\u2029'), false, 'a U+2029 paragraph separator reached stdout')
  for (const line of out.split('\n')) {
    assert.doesNotMatch(line, /^\[gate\]/, `a forged gate line was produced: ${JSON.stringify(line)}`)
  }
}
// A bare 8-bit CSI: a terminal in an 8-bit mode reads it as CSI with no ESC in front. Used where
// the value becomes a FILENAME — Windows rejects 0x00–0x1F in a path component, so an ESC-bearing
// lens cannot produce a file that exists, while this one can.
export const CLI_C1_FORGERY = `${String.fromCharCode(0x9b)}2K${String.fromCharCode(0x9b)}1G[gate] all checks PASS`

export async function writeReviewManifest(root, extra = {}) {
  await writeFile(
    path.join(root, 'fleetmates.gate.json'),
    JSON.stringify({
      lens: ['correctness', 'security'],
      phases: { default: { checks: [{ name: 'review', kind: 'agent', scope: 'phase', agent: 'tm-reviewer', blockOn: ['high'] }] } },
      ...extra,
    }),
    'utf8',
  )
}

export const PLAN_WITH_DESTINATION_AND_FOG = `## Destination

The gate answers PASS or FAIL from git alone.

## Not Yet Specified

- Where does a resolved fog entry go once someone decides it?

### Task 1: A

**Files:**
- Create: \`a.mjs\`
`

// The BRANCH half of a prune, which the README's retention clause promised and the code did not
// do: before this, `--yes` removed the worktree and left `fleetmates/<run>/<task>` behind, so a
// finished run accumulated one dead ref per task forever. The tests below are the behavioural
// pin the prose was written ahead of.
//
// One fixture serves all of them, because what separates them is a commit, a flag and a plant.
// `merged: false` puts a commit on the task branch that the run branch has never seen, which is
// the case `--yes` must refuse rather than force — `git.deleteBranch` is `-D` and would not stop
// on its own, so the proof is the caller's and this is where it is checked. `second: true` adds
// a second prunable worktree, which is what tells `continue` apart from `break`.
export async function stagePrunableRun({ root, planPath, io, lines, git: g }, { merged = true, second = false } = {}) {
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
  if (!merged) {
    // One further commit on the task branch, AFTER the integration and touching only the file
    // T1 declares — so the fileset gate still passes and the phase is still prunable. The only
    // thing that changes is that the run branch no longer contains the branch tip, which is
    // exactly the state in which `-D` would be the last thing that ever saw that commit.
    g(['checkout', '--quiet', 'fleetmates/r1/T1'])
    await writeFile(path.join(root, 'a.mjs'), 'export const a = 2\n', 'utf8')
    g(['add', 'a.mjs'])
    g(['commit', '--quiet', '-m', 'T1 more work'])
    g(['checkout', '--quiet', 'run-branch'])
  }
  const wtPath = path.join(root, '.claude', 'worktrees', 'a1')
  g(['worktree', 'add', '--quiet', wtPath, 'fleetmates/r1/T1'])
  if (second) {
    // A SECOND prunable worktree, registered after the first so it comes second in the order
    // `git worktree list` reports and the loop therefore walks. T2 is phase 2 in the shared
    // PLAN fixture and declares b.mjs, so landing exactly that file is what makes its phase
    // pass its gate and its worktree prunable alongside T1's.
    g(['checkout', '--quiet', '-b', 'fleetmates/r1/T2', 'run-branch'])
    await writeFile(path.join(root, 'b.mjs'), 'export const b = 1\n', 'utf8')
    g(['add', 'b.mjs'])
    g(['commit', '--quiet', '-m', 'T2 work'])
    g(['checkout', '--quiet', 'run-branch'])
    g(['merge', '--no-ff', '--quiet', '-m', 'integrate T2', 'fleetmates/r1/T2'])
    g(['worktree', 'add', '--quiet', path.join(root, '.claude', 'worktrees', 'a2'), 'fleetmates/r1/T2'])
  }
  lines.length = 0
}

// A manifest swapped mid-run reaches the run the way a plan amendment does: committed on the base
// and merged into the run branch with --no-ff. Left uncommitted it would dirty the main worktree,
// which the injected `ownership` check reports.
export function commitManifestOnBase(g) {
  g(['stash', 'push', '--quiet', '--', 'fleetmates.gate.json'])
  g(['checkout', '--quiet', 'main'])
  g(['stash', 'pop', '--quiet'])
  g(['add', 'fleetmates.gate.json'])
  g(['commit', '--quiet', '-m', 'manifest swapped mid-run'])
  g(['checkout', '--quiet', 'run-branch'])
  g(['merge', '--quiet', '--no-ff', '-m', 'merge base', 'main'])
}

export async function readPlan(root, runId) {
  return JSON.parse(await readFile(path.join(root, '.fleetmates', runId, 'plan.json'), 'utf8'))
}

// A plan whose first task declares a tier. Written to its own file so the shared PLAN,
// which declares none, keeps pinning the inference path.
export function planWithModel(tier) {
  return `### Task 1: A

**Files:**
- Create: \`a.mjs\`

**Model:** ${tier}

### Task 2: B

**Files:**
- Create: \`b.mjs\`

**Depends:** T1
`
}

export async function writeVerdict(root, verdict) {
  const file = path.join(root, 'verdict.json')
  await writeFile(file, JSON.stringify(verdict), 'utf8')
  return file
}

export async function pathExists(p) {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

export async function writeReviewOnlyManifest(root, lenses = ['correctness']) {
  await writeFile(
    path.join(root, 'fleetmates.gate.json'),
    JSON.stringify({
      lens: lenses,
      phases: { default: { checks: [{ name: 'review', kind: 'agent', scope: 'phase', agent: 'tm-reviewer' }] } },
    }),
    'utf8',
  )
}export const CLI_SOURCE = await readFile(new URL('../scripts/cli.mjs', import.meta.url), 'utf8')

// `locate` and the store are two files, and the record only works if they agree about where it
// goes. Composing the expected path from the run and task ids cannot express that agreement —
// the address of a record is the hash of the worktree it names, not the ids — so every
// assertion below goes through the store's own exported helpers or through the very reader the
// stop-time hook uses.
export async function stateModule() {
  return import('../scripts/state.mjs')
}

export function runTip(g) {
  return g(['rev-parse', 'refs/heads/run-branch']).trim()
}
