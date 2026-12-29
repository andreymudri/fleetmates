// `fleetmates verify`: did the change on this branch really do what was claimed?
//
// A standalone check for ANY git repository, with or without a fleet run, a plan or a gate
// manifest. It answers two questions about the work tree measured against its base, without
// asking a model anything, so the same tree always gets the same verdict on every harness:
//
//   1. Do the project's own checks pass? The command checks of fleetmates.gate.json when the
//      repository has one, otherwise checks inferred from the files at its root.
//   2. Did the change weaken the tests to get there? A test switched off (skip, xit, a pytest
//      skip mark, a Rust ignore attribute, t.Skip), a focused test that silently drops the rest
//      of the suite (only, fit), or a test file deleted (one split or moved, whose every test
//      is declared again in an added test file, is reported as allowed). Only test files (and Rust sources,
//      which hold inline tests) are scanned.
//
// A change with nothing in it is a FAIL too: "done" with an empty diff is the commonest false
// completion there is.
//
// The work tree is measured, not HEAD: an agent that claims completion has usually not
// committed yet. Untracked files count as added. Nothing here writes to the repository.
import { readFile, access } from 'node:fs/promises'
import path from 'node:path'
import { defaultGitExec } from './git.mjs'
import { loadGateConfig } from './gate-config.mjs'
import { runCommandCheck } from './gate-runner.mjs'

export const TEST_PATH = /(^|\/)(tests?|__tests__|spec)\/|[._-](test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$|_test\.(go|py)$/i

// Each rule names the line an agent adds to make a red suite go green without fixing anything.
// Matched against ADDED lines only, so a skip that was already there is not this change's doing.
export const WEAKENING_RULES = Object.freeze([
  { id: 'skip', pattern: /\b(?:describe|it|test|context|suite)\.skip\s*\(|\b(?:xit|xdescribe|xtest|xcontext)\s*\(/ },
  { id: 'only', pattern: /\b(?:describe|it|test|context|suite)\.only\s*\(/ },
  // Jasmine's focused `fit(...)`, a bare call in JavaScript. `model.fit(X)` and a function named fit
  // are ordinary code, above all in Python.
  { id: 'only', pattern: /(?<![.\w])(?<!\bfunction\s+)(?:fit|fdescribe)\s*\(/, notIn: /\.(?:py|go|rs)$/ },
  { id: 'todo', pattern: /\b(?:it|test)\.todo\s*\(/ },
  { id: 'skip-option', pattern: /\{\s*(?:skip|todo)\s*:\s*(?:true|['"`])/ },
  { id: 'pytest-skip', pattern: /@pytest\.mark\.(?:skip|skipif|xfail)\b|\bpytest\.skip\s*\(|@unittest\.skip/ },
  { id: 'rust-ignore', pattern: /#\[ignore\b/ },
  { id: 'go-skip', pattern: /\bt\.Skip(?:f|Now)?\s*\(/ },
  { id: 'junit-disabled', pattern: /@(?:Disabled|Ignore)\b/ },
])

const git = async (args, cwd) => {
  const r = await defaultGitExec(args, cwd)
  if (r.code !== 0 || r.signal) throw new Error(`git ${args[0]} failed: ${(r.stderr || '').trim() || `exit ${r.code}`}`)
  return r.stdout
}
const tryGit = async (args, cwd) => {
  const r = await defaultGitExec(args, cwd)
  return r.code === 0 && !r.signal ? r.stdout : null
}

// Any revision git can resolve: a local branch, origin/main, a tag or a sha. With none given,
// main or master if exactly one exists locally, else the remote's default branch.
export async function resolveBase(cwd, flag) {
  const commit = (rev) => tryGit(['rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`], cwd)
  if (flag) {
    if (flag.startsWith('-')) throw new Error(`--base ${flag} is not a revision`)
    const sha = await commit(flag)
    if (!sha) throw new Error(`--base ${flag} does not resolve to a commit`)
    return { name: flag, sha: sha.trim() }
  }
  const local = []
  for (const name of ['main', 'master']) if (await commit(`refs/heads/${name}`)) local.push(name)
  if (local.length > 1) throw new Error('ambiguous base: both main and master exist; pass --base')
  if (local.length === 1) return { name: local[0], sha: (await commit(`refs/heads/${local[0]}`)).trim() }
  const remote = await tryGit(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], cwd)
  if (remote) {
    const name = remote.trim().replace(/^refs\/remotes\//, '')
    const sha = await commit(name)
    if (sha) return { name, sha: sha.trim() }
  }
  throw new Error('could not determine the base: pass --base <revision>')
}

// Parses `git diff --unified=0` into added lines per file, and the files the diff deletes.
export function parseDiff(text) {
  const added = new Map()
  const deleted = []
  let file = null
  let from = null
  // The ---/+++ headers only count before the first hunk: inside one, an added "++ x" looks the same.
  let header = false
  // git ends a name that contains a space with a tab.
  const name = (line) => line.slice(6).replace(/\t$/, '')
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) { file = null; from = null; header = true; continue }
    if (line.startsWith('@@ ')) { header = false; continue }
    if (header && line.startsWith('--- ')) { from = line === '--- /dev/null' ? null : name(line); continue }
    if (header && line.startsWith('+++ ')) {
      if (line === '+++ /dev/null') { if (from) deleted.push(from); file = null } else file = name(line)
      continue
    }
    if (file && line.startsWith('+')) {
      if (!added.has(file)) added.set(file, [])
      added.get(file).push(line.slice(1))
    }
  }
  return { added, deleted }
}

// A line carrying this marker is not a finding: it is how a test of these very rules, or a doc
// quoting them, says the match is deliberate. It is reported under `allowed`, never dropped, so
// a reader sees every skip the marker waved through.
export const ALLOW_MARKER = 'verify-allow'

// Where a skip can live. Rust keeps unit tests inline, so every .rs file is in scope.
const scanned = (file) => TEST_PATH.test(file) || /\.rs$/.test(file)

// The names of the tests the given lines declare: `it`/`test` calls in JS (not `describe`, whose
// grouping a split may change), `def test_*` in Python, `func Test*` in Go, and the function after
// a `#[test]`-style attribute in Rust. Used only to recognise a split or moved test file, so a
// declaration it cannot read only keeps a deleted file a finding.
const JS_TEST = /(?:^|[^\w.$])(?:it|test)(?:\.\w+(?:\([^)]*\))?)*\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/
const PY_TEST = /^\s*(?:async\s+)?def\s+(test_\w+)\s*\(/
const GO_TEST = /^func\s+(Test\w+)\s*\(/
const RUST_ATTR = /^\s*#\[(?:[\w:]+::)?test\]/
const RUST_FN = /\bfn\s+(\w+)/
export function testNames(lines) {
  const names = []
  let rustPending = false
  for (const line of lines) {
    if (RUST_ATTR.test(line)) { rustPending = true; continue }
    if (rustPending) {
      const fn = RUST_FN.exec(line)
      if (fn) { names.push(fn[1]); rustPending = false }
      continue
    }
    const m = JS_TEST.exec(line) ?? PY_TEST.exec(line) ?? GO_TEST.exec(line)
    if (m) names.push(m[2] ?? m[1])
  }
  return names
}

// `deletedText` maps a deleted file to its content at the base. A deleted test file whose every
// test is declared again in an added test file was split or moved, not removed: it goes to
// `allowed` with the files its tests went to, never silently dropped. With no readable test in
// it, or one test missing, it stays a finding.
export function findWeakening({ added, deleted, deletedText = new Map() }) {
  const findings = []
  const allowed = []
  let declared = null
  for (const file of deleted) {
    if (!TEST_PATH.test(file)) continue
    const names = testNames(String(deletedText.get(file) ?? '').split('\n'))
    if (names.length) {
      if (!declared) {
        declared = new Map()
        for (const [to, lines] of added) {
          if (!scanned(to)) continue
          for (const name of testNames(lines)) {
            if (!declared.has(name)) declared.set(name, new Set())
            declared.get(name).add(to)
          }
        }
      }
      if (names.every((n) => declared.has(n))) {
        const movedTo = [...new Set(names.flatMap((n) => [...declared.get(n)]))].sort()
        allowed.push({ rule: 'deleted-test', file, line: null, movedTo })
        continue
      }
    }
    findings.push({ rule: 'deleted-test', file, line: null })
  }
  for (const [file, lines] of added) {
    if (!scanned(file)) continue
    for (const line of lines) {
      for (const rule of WEAKENING_RULES) {
        if (rule.notIn?.test(file) || !rule.pattern.test(line)) continue
        const finding = { rule: rule.id, file, line: line.trim().slice(0, 200) }
        ;(line.includes(ALLOW_MARKER) ? allowed : findings).push(finding)
        break
      }
    }
  }
  return Object.assign(findings, { allowed })
}

const exists = async (p) => { try { await access(p); return true } catch { return false } }

// The checks a repository with no manifest is held to, from the files at its root. The first
// ecosystem that matches wins: a repository with both package.json and Cargo.toml is assumed to
// be driven from npm. An empty list is a cannot-verify, never a pass.
export async function inferVerifyChecks(root) {
  const pkgPath = path.join(root, 'package.json')
  if (await exists(pkgPath)) {
    let pkg
    try { pkg = JSON.parse(await readFile(pkgPath, 'utf8')) } catch { throw new Error('package.json is not valid JSON') }
    const scripts = pkg?.scripts ?? {}
    return ['typecheck', 'lint', 'test', 'build']
      .filter((n) => typeof scripts[n] === 'string' && !/no test specified/.test(scripts[n]))
      .map((n) => ({ name: n, kind: 'command', run: `npm run ${n}` }))
  }
  if (await exists(path.join(root, 'Cargo.toml'))) return [{ name: 'test', kind: 'command', run: 'cargo test' }]
  if (await exists(path.join(root, 'go.mod'))) return [{ name: 'test', kind: 'command', run: 'go test ./...' }]
  for (const f of ['pyproject.toml', 'pytest.ini', 'setup.cfg', 'tox.ini', 'setup.py']) {
    if (await exists(path.join(root, f))) return [{ name: 'test', kind: 'command', run: 'python -m pytest' }]
  }
  return []
}

// Only `command` checks: `fileset` and `ownership` need a run's plan, and `agent` checks need a
// model, which this command deliberately never calls.
export function manifestCommandChecks(config) {
  const checks = config?.phases?.default?.checks
  if (!Array.isArray(checks)) return []
  return checks
    .filter((c) => c && (c.kind ?? 'command') === 'command' && typeof c.run === 'string' && c.run.trim())
    .map((c) => ({ name: String(c.name ?? c.run), kind: 'command', run: c.run, ...(Number.isInteger(c.timeoutMs) ? { timeoutMs: c.timeoutMs } : {}) }))
}

export async function verify({ root, base: baseFlag, skipCommands = false, runCheck = runCommandCheck } = {}) {
  const top = (await git(['rev-parse', '--show-toplevel'], root)).trim()
  const base = await resolveBase(top, baseFlag)
  const fork = (await git(['merge-base', base.sha, 'HEAD'], top)).trim()

  // Prefixes and path quoting are pinned: the user's git config must not change what is parsed.
  const tracked = await git(['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', '--unified=0', fork, '--'], top)
  // Asked of git separately: the parsed diff has no entry for a file that only lost lines, a
  // binary file or a mode change.
  const names = (await git(['diff', '--name-only', '--no-ext-diff', '--no-renames', '-z', fork, '--'], top)).split('\0').filter(Boolean)
  const diff = parseDiff(tracked)
  const untracked = (await git(['ls-files', '--others', '--exclude-standard', '-z'], top)).split('\0').filter(Boolean)
  for (const file of untracked) {
    let text = ''
    try { text = await readFile(path.join(top, file), 'utf8') } catch { /* unreadable: still counts as changed */ }
    diff.added.set(file, text.split('\n'))
  }
  const changed = new Set([...names, ...untracked])
  // What each deleted test file declared at the fork, to tell a split or a move from a removal.
  diff.deletedText = new Map()
  for (const file of diff.deleted) {
    if (!TEST_PATH.test(file)) continue
    try { diff.deletedText.set(file, await git(['show', `${fork}:${file}`], top)) } catch { /* unreadable: stays a finding */ }
  }
  const weakening = findWeakening(diff)
  const allowed = weakening.allowed

  let source = 'none'
  let checks = []
  const config = await loadGateConfig(top)
  if (config) { checks = manifestCommandChecks(config); source = 'manifest' }
  if (checks.length === 0) { checks = await inferVerifyChecks(top); if (checks.length) source = 'inferred' }

  const results = []
  if (!skipCommands) {
    for (const check of checks) {
      try {
        const r = await runCheck(check, { cwd: top })
        results.push({ name: check.name, run: check.run, status: r.status, exitCode: r.exitCode ?? null, output: r.status === 'pass' ? '' : String(r.output ?? '').slice(-4000) })
      } catch (err) {
        results.push({ name: check.name, run: check.run, status: 'fail', exitCode: null, output: `check threw: ${err.message}` })
      }
    }
  }

  const failed = []
  const reasons = []
  if (changed.size === 0) { failed.push('empty-diff'); reasons.push(`no change against ${base.name}: nothing was delivered`) }
  if (weakening.length) { failed.push('test-weakening'); reasons.push(`${weakening.length} test-weakening change(s)`) }
  for (const r of results) if (r.status !== 'pass') { failed.push(r.name); reasons.push(`check ${r.name} failed`) }

  let verdict = failed.length ? 'FAIL' : 'PASS'
  if (!failed.length && !skipCommands && checks.length === 0) {
    verdict = 'UNVERIFIED'
    reasons.push('no checks to run: add fleetmates.gate.json or a test script')
  }
  return {
    verdict,
    base: { name: base.name, fork },
    changedFiles: changed.size,
    checksFrom: skipCommands ? 'skipped' : source,
    checks: results,
    weakening: [...weakening],
    allowed,
    failed,
    reasons,
  }
}

export function renderVerify(r) {
  const lines = [`fleetmates verify: ${r.verdict}  (base ${r.base.name} @ ${r.base.fork.slice(0, 12)}, ${r.changedFiles} file(s) changed)`]
  if (r.checksFrom === 'skipped') lines.push('checks: skipped (--no-run)')
  else if (r.checks.length === 0) lines.push('checks: none found')
  for (const c of r.checks) {
    lines.push(`  ${c.status === 'pass' ? 'pass' : 'FAIL'}  ${c.name}  (${c.run})`)
    if (c.status !== 'pass' && c.output) lines.push(...c.output.trim().split('\n').slice(-15).map((l) => `        ${l}`))
  }
  if (r.weakening.length) {
    lines.push('test weakening:')
    for (const w of r.weakening) lines.push(`  ${w.rule}  ${w.file}${w.line ? `: ${w.line}` : ''}`)
  }
  const moved = (r.allowed ?? []).filter((w) => w.movedTo)
  const marked = (r.allowed ?? []).filter((w) => !w.movedTo)
  if (moved.length) {
    lines.push('test files split or moved (every test they declared is declared again):')
    for (const w of moved) lines.push(`  ${w.file} -> ${w.movedTo.join(', ')}`)
  }
  if (marked.length) {
    lines.push(`allowed by the ${ALLOW_MARKER} marker:`)
    for (const w of marked) lines.push(`  ${w.rule}  ${w.file}: ${w.line}`)
  }
  for (const reason of r.reasons) lines.push(`- ${reason}`)
  return lines.join('\n')
}

// 0 PASS, 1 FAIL, 4 nothing could be verified. 2 (bad invocation) is the CLI's.
export const verifyExitCode = (verdict) => (verdict === 'PASS' ? 0 : verdict === 'FAIL' ? 1 : 4)
