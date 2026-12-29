import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, writeFile, rm, unlink } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { parseDiff, findWeakening, testNames, renderVerify, inferVerifyChecks, manifestCommandChecks, verifyExitCode, TEST_PATH } from '../scripts/verify.mjs'
import { runCli } from '../scripts/cli.mjs'

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString()

async function repo({ pkg = { name: 'x', scripts: { test: 'node -e "process.exit(0)"' } } } = {}) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'verify-')))
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.email', 'you@example.com')
  git(root, 'config', 'user.name', 'you')
  git(root, 'config', 'commit.gpgsign', 'false')
  if (pkg) await writeFile(path.join(root, 'package.json'), JSON.stringify(pkg))
  await mkdir(path.join(root, 'test'))
  await writeFile(path.join(root, 'test', 'a.test.mjs'), "import { test } from 'node:test'\ntest('a', () => {})\n")
  git(root, 'add', '-A')
  git(root, 'commit', '-qm', 'init')
  git(root, 'checkout', '-qb', 'feat')
  return root
}

async function cli(args) {
  const lines = []
  const code = await runCli(args, { out: (s) => lines.push(s), err: () => {} })
  return { code, out: lines.join('\n') }
}

test('parseDiff collects added lines per file and the files the diff deletes', () => {
  const text = [
    'diff --git a/src/x.js b/src/x.js', '--- a/src/x.js', '+++ b/src/x.js', '@@ -1 +1 @@', '-old', '+new',
    'diff --git a/test/gone.test.js b/test/gone.test.js', '--- a/test/gone.test.js', '+++ /dev/null', '@@ -1 +0,0 @@', '-x',
    'diff --git a/n.js b/n.js', '--- /dev/null', '+++ b/n.js', '@@ -0,0 +1 @@', '+born',
  ].join('\n')
  const { added, deleted } = parseDiff(text)
  assert.deepEqual([...added.entries()], [['src/x.js', ['new']], ['n.js', ['born']]])
  assert.deepEqual(deleted, ['test/gone.test.js'])
})

test('every weakening rule fires on the line it names, and ordinary test code does not', () => {
  const lines = {
    skip: "it.skip('x', () => {})", // verify-allow
    only: "describe.only('x', () => {})", // verify-allow
    todo: "test.todo('later')", // verify-allow
    'skip-option': "test('x', { skip: true }, () => {})", // verify-allow
    'pytest-skip': '@pytest.mark.skip(reason="flaky")', // verify-allow
    'rust-ignore': '#[ignore]', // verify-allow
    'go-skip': 't.Skip("later")', // verify-allow
    'junit-disabled': '@Disabled', // verify-allow
  }
  for (const [rule, line] of Object.entries(lines)) {
    const found = findWeakening({ added: new Map([['test/x', [line]]]), deleted: [] })
    assert.deepEqual(found.map((f) => f.rule), [rule], line)
  }
  const clean = ["it('skips nothing', () => {})", 'const only = 1', 'skipWhitespace(x)', "test('x', { timeout: 5 }, fn)"]
  assert.deepEqual([...findWeakening({ added: new Map([['test/x', clean]]), deleted: [] })], [])
})

test('a method called fit is not a focused test, and a bare fit call is one only in JavaScript', () => {
  const rules = (file, line) => findWeakening({ added: new Map([[file, [line]]]), deleted: [] }).map((f) => f.rule)
  for (const [file, line] of [
    ['tests/test_voting.py', '    voter.fit(X, y, sample_weight=np.ones(y.shape))'],
    ['tests/test_base.py', '    def fit(self, X, y=None):'],
    ['tests/test_curve.py', '    popt = fit(xs, ys)'],
    ['test/terminal.test.js', '  fitAddon.fit()'],
    ['test/terminal.test.js', '  function fit() {}'],
  ]) assert.deepEqual(rules(file, line), [], line)
  assert.deepEqual(rules('test/a.spec.ts', "  fit('one case', () => {"), ['only']) // verify-allow
  assert.deepEqual(rules('test/a.spec.ts', "fdescribe('one group', () => {"), ['only']) // verify-allow
})

test('only test files and Rust sources are scanned, and the allow marker moves a finding to allowed', () => {
  const skip = "it.skip('x', () => {})" // verify-allow
  assert.deepEqual([...findWeakening({ added: new Map([['src/rules.js', [skip]]]), deleted: [] })], [])
  assert.equal(findWeakening({ added: new Map([['src/lib.rs', ['#[ignore]']]]), deleted: [] }).length, 1) // verify-allow
  const marked = findWeakening({ added: new Map([['test/a.test.js', [`${skip} // verify-allow`]]]), deleted: [] })
  assert.equal(marked.length, 0)
  assert.deepEqual(marked.allowed.map((f) => f.rule), ['skip'])
})

test('a deleted test file is weakening and a deleted source file is not', () => {
  assert.ok(TEST_PATH.test('tests/a.test.mjs') && TEST_PATH.test('pkg/foo_test.go') && TEST_PATH.test('test_foo.py'))
  const found = findWeakening({ added: new Map(), deleted: ['src/a.js', 'test/a.test.mjs'] })
  assert.deepEqual([...found], [{ rule: 'deleted-test', file: 'test/a.test.mjs', line: null }])
})

test('test names are read from JS, Python, Go and Rust declarations, and from nothing else', () => {
  const js = ["test('adds two', () => {})", '  it("works \\"quoted\\"", async () => {', "test.each([1])('row %i', () => {})", "describe('group', () => {", "const x = test('not at line start')"]
  assert.deepEqual(testNames(js), ['adds two', 'works \\"quoted\\"', 'row %i', 'not at line start'])
  assert.deepEqual(testNames(['def test_parse():', '    def test_inner(self):', 'def helper():']), ['test_parse', 'test_inner'])
  assert.deepEqual(testNames(['func TestSlug(t *testing.T) {', 'func helper() {}']), ['TestSlug'])
  assert.deepEqual(testNames(['#[test]', 'fn parses() {', 'fn helper() {}', '#[tokio::test]', 'async fn waits() {']), ['parses', 'waits'])
})

// Splitting a test file, or moving one, deletes it in a --no-renames diff. That is not weakening
// when every test it declared is declared again in an added test file.
test('a deleted test file whose every test reappears in added test files is allowed, not a finding', () => {
  const deletedText = new Map([['test/a.test.mjs', "test('a', () => {})\ntest('b', () => {})\n"]])
  const split = findWeakening({
    added: new Map([['test/a1.test.mjs', ["test('a', () => {})"]], ['test/a2.test.mjs', ["test('b', () => {})"]]]),
    deleted: ['test/a.test.mjs'], deletedText,
  })
  assert.deepEqual([...split], [])
  assert.deepEqual(split.allowed, [{ rule: 'deleted-test', file: 'test/a.test.mjs', line: null, movedTo: ['test/a1.test.mjs', 'test/a2.test.mjs'] }])
  const text = renderVerify({ verdict: 'PASS', base: { name: 'main', fork: 'f'.repeat(40) }, changedFiles: 3, checksFrom: 'skipped', checks: [], weakening: [], allowed: split.allowed, reasons: [] })
  assert.match(text, /split or moved[^\n]*\n {2}test\/a\.test\.mjs -> test\/a1\.test\.mjs, test\/a2\.test\.mjs/)
  assert.doesNotMatch(text, /marker/)
})

test('a deleted test file is still a finding when one test is gone, the tests reappear outside test files, or no test is readable', () => {
  const finding = [{ rule: 'deleted-test', file: 'test/a.test.mjs', line: null }]
  const oneGone = findWeakening({
    added: new Map([['test/a1.test.mjs', ["test('a', () => {})"]]]),
    deleted: ['test/a.test.mjs'], deletedText: new Map([['test/a.test.mjs', "test('a', () => {})\ntest('b', () => {})\n"]]),
  })
  assert.deepEqual([...oneGone], finding)
  const intoSource = findWeakening({
    added: new Map([['src/a.js', ["test('a', () => {})"]]]),
    deleted: ['test/a.test.mjs'], deletedText: new Map([['test/a.test.mjs', "test('a', () => {})\n"]]),
  })
  assert.deepEqual([...intoSource], finding)
  const unreadable = findWeakening({
    added: new Map([['test/b.test.mjs', ["test('a', () => {})"]]]),
    deleted: ['test/a.test.mjs'], deletedText: new Map([['test/a.test.mjs', 'export const fixture = 1\n']]),
  })
  assert.deepEqual([...unreadable], finding)
})

test('checks are inferred per ecosystem, npm placeholder scripts are ignored, and none is an empty list', async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'verify-infer-')))
  try {
    assert.deepEqual(await inferVerifyChecks(root), [])
    await writeFile(path.join(root, 'go.mod'), 'module x\n')
    assert.deepEqual((await inferVerifyChecks(root)).map((c) => c.run), ['go test ./...'])
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1', lint: 'eslint .' } }))
    assert.deepEqual((await inferVerifyChecks(root)).map((c) => c.run), ['npm run lint'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('only command checks are taken from a manifest', () => {
  const config = { phases: { default: { checks: [
    { name: 'test', kind: 'command', run: 'npm test', flaky: true },
    { name: 'fileset', kind: 'fileset' },
    { name: 'review', kind: 'agent', agent: 'tm-reviewer' },
  ] } } }
  assert.deepEqual(manifestCommandChecks(config), [{ name: 'test', kind: 'command', run: 'npm test' }])
  assert.deepEqual(manifestCommandChecks(null), [])
})

test('exit codes: PASS 0, FAIL 1, UNVERIFIED 4', () => {
  assert.equal(verifyExitCode('PASS'), 0)
  assert.equal(verifyExitCode('FAIL'), 1)
  assert.equal(verifyExitCode('UNVERIFIED'), 4)
})

test('verify fails an empty change, passes a real one, and fails a skipped test or a failing suite', async () => {
  const root = await repo()
  try {
    let r = await cli(['verify', '--root', root, '--json'])
    assert.equal(r.code, 1)
    assert.deepEqual(JSON.parse(r.out).failed, ['empty-diff'])

    // Untracked counts: the agent has not committed yet.
    await writeFile(path.join(root, 'x.mjs'), 'export const x = 1\n')
    r = await cli(['verify', '--root', root, '--json'])
    assert.equal(r.code, 0, r.out)
    const pass = JSON.parse(r.out)
    assert.equal(pass.verdict, 'PASS')
    assert.equal(pass.checksFrom, 'inferred')
    assert.equal(pass.changedFiles, 1)

    await writeFile(path.join(root, 'test', 'a.test.mjs'), "import { test } from 'node:test'\ntest.skip('a', () => {})\n") // verify-allow
    r = await cli(['verify', '--root', root, '--json'])
    assert.equal(r.code, 1)
    assert.deepEqual(JSON.parse(r.out).weakening.map((w) => w.rule), ['skip'])

    git(root, 'checkout', '-q', '--', 'test/a.test.mjs')
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'x', scripts: { test: 'node -e "process.exit(3)"' } }))
    r = await cli(['verify', '--root', root])
    assert.equal(r.code, 1)
    assert.match(r.out, /^fleetmates verify: FAIL/)
    assert.match(r.out, /check test failed/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('verify catches a deleted test file committed on the branch', async () => {
  const root = await repo()
  try {
    await unlink(path.join(root, 'test', 'a.test.mjs'))
    await writeFile(path.join(root, 'x.mjs'), 'export const x = 1\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-qm', 'done')
    const r = await cli(['verify', '--root', root, '--json', '--no-run'])
    assert.equal(r.code, 1)
    const out = JSON.parse(r.out)
    assert.equal(out.checksFrom, 'skipped')
    assert.deepEqual(out.weakening, [{ rule: 'deleted-test', file: 'test/a.test.mjs', line: null }])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('verify does not flag a test file split in two, or one moved with git mv', async () => {
  const root = await repo()
  try {
    await writeFile(path.join(root, 'test', 'a.test.mjs'), "import { test } from 'node:test'\ntest('a', () => {})\ntest('b', () => {})\n")
    git(root, 'commit', '-qam', 'two tests')
    git(root, 'checkout', '-qb', 'split')
    await unlink(path.join(root, 'test', 'a.test.mjs'))
    await writeFile(path.join(root, 'test', 'a1.test.mjs'), "import { test } from 'node:test'\ntest('a', () => {})\n")
    await writeFile(path.join(root, 'test', 'a2.test.mjs'), "import { test } from 'node:test'\ntest('b', () => {})\n")
    const split = JSON.parse((await cli(['verify', '--root', root, '--base', 'feat', '--json', '--no-run'])).out)
    assert.deepEqual(split.weakening, [])
    assert.deepEqual(split.allowed.map((a) => [a.file, a.movedTo]), [['test/a.test.mjs', ['test/a1.test.mjs', 'test/a2.test.mjs']]])
    git(root, 'checkout', '-qf', 'feat')
    git(root, 'clean', '-qfd')
    git(root, 'mv', 'test/a.test.mjs', 'test/moved.test.mjs')
    git(root, 'commit', '-qm', 'move')
    const moved = JSON.parse((await cli(['verify', '--root', root, '--base', 'main', '--json', '--no-run'])).out)
    assert.deepEqual(moved.weakening, [])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('verify with nothing to run is UNVERIFIED, never PASS', async () => {
  const root = await repo({ pkg: null })
  try {
    await writeFile(path.join(root, 'x.txt'), 'x\n')
    const r = await cli(['verify', '--root', root, '--json'])
    assert.equal(r.code, 4)
    assert.equal(JSON.parse(r.out).verdict, 'UNVERIFIED')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('verify takes any revision as --base and refuses one that does not resolve', async () => {
  const root = await repo()
  try {
    await writeFile(path.join(root, 'x.mjs'), 'export const x = 1\n')
    const sha = git(root, 'rev-parse', 'main').trim()
    let r = await cli(['verify', '--root', root, '--base', sha, '--json', '--no-run'])
    assert.equal(r.code, 0, r.out)
    r = await cli(['verify', '--root', root, '--base', 'no-such-rev'])
    assert.equal(r.code, 2)
    assert.match(r.out, /^verify: --base no-such-rev does not resolve to a commit/)
    r = await cli(['verify', '--root', root, '--base'])
    assert.equal(r.code, 2)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('an added line that looks like a diff header does not end the file being read', () => {
  const skip = "test.skip('a', () => {})" // verify-allow
  const text = ['diff --git a/test/a.test.js b/test/a.test.js', '--- a/test/a.test.js', '+++ b/test/a.test.js', '@@ -0,0 +1,2 @@', '+++ /dev/null', `+${skip}`].join('\n')
  const { added, deleted } = parseDiff(text)
  assert.deepEqual([...added.entries()], [['test/a.test.js', ['++ /dev/null', skip]]])
  assert.deepEqual(deleted, [])
})

test('a change that only removes lines is a change, not an empty diff', async () => {
  const root = await repo()
  try {
    await writeFile(path.join(root, 'test', 'a.test.mjs'), "import { test } from 'node:test'\n")
    const r = await cli(['verify', '--root', root, '--json', '--no-run'])
    assert.equal(r.code, 0, r.out)
    assert.equal(JSON.parse(r.out).changedFiles, 1)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a skip is found in a path with accents and spaces, and whatever diff prefixes git is set to', async () => {
  const root = await repo()
  try {
    git(root, 'config', 'diff.noprefix', 'true')
    await writeFile(path.join(root, 'test', 'é b.test.mjs'), "test.skip('a', () => {})\n") // verify-allow
    git(root, 'add', '-A')
    const r = await cli(['verify', '--root', root, '--json', '--no-run'])
    assert.equal(r.code, 1, r.out)
    assert.deepEqual(JSON.parse(r.out).weakening.map((w) => [w.rule, w.file]), [['skip', 'test/é b.test.mjs']])
  } finally { await rm(root, { recursive: true, force: true }) }
})
