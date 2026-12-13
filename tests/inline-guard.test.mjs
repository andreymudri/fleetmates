import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { entryCommand, readInlineBinding, readReceipts, treeFingerprint } from '../scripts/inline-guard.mjs'
import { handleOrchestratorStop } from '../scripts/orchestrator-stop.mjs'
import { transition } from '../scripts/workflow-lifecycle.mjs'
import { runCli } from '../scripts/cli.mjs'

// The inline Stop guard (scripts/inline-guard.mjs): a session bound with `inline-bind` cannot stop
// while a checkable Acceptance entry of the bound plan has no passing receipt on the current tree.

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
function commit(root, message) {
  git(root, 'add', '-A')
  git(root, '-c', 'user.name=tester', '-c', 'user.email=tester@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', message)
}

const PLAN = (entries) => [
  '# Plan', '', '## Global Constraints', '', '- none', '', '## Destination', '', 'It works.', '',
  '## Statement', '', 'Make it work.', '',
  '## Acceptance', '', ...entries.map((entry) => `- ${entry}`), '',
  '### Task 1: one', '', '**Files:**', '- Create: `a.txt`', '', '- [ ] **Step 1:** do it', '',
].join('\n')

// `check.mjs` passes while flag.txt says ok. A command the test controls through a tracked file,
// so the same command can be made to pass and fail.
const CHECK = 'node check.mjs'
const ENTRIES = [`the flag is ok run: \`${CHECK}\``, 'the docs read well']

async function project(t, entries = ENTRIES) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'fm-inline-')))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  git(root, 'init', '-q', '-b', 'main')
  await writeFile(path.join(root, '.gitignore'), '.fleetmates/\nignored.txt\n')
  await writeFile(path.join(root, 'check.mjs'), "import { readFileSync } from 'node:fs'\nconst v = readFileSync('flag.txt', 'utf8').trim()\nconsole.log('flag is ' + v)\nprocess.exit(v === 'ok' ? 0 : 1)\n")
  await writeFile(path.join(root, 'flag.txt'), 'ok\n')
  await writeFile(path.join(root, 'plan.md'), PLAN(entries))
  commit(root, 'plan')
  const quiet = { out() {}, err() {} }
  assert.equal(await runCli(['init-run', 'plan.md', '--run', 'r1', '--root', root], quiet), 0)
  return root
}

async function cli(root, ...args) {
  const lines = []
  const io = { out: (line) => lines.push(String(line)), err: (line) => lines.push(String(line)) }
  const code = await runCli([...args, '--root', root], io)
  return { code, text: lines.join('\n') }
}
const bind = (root, session = 's1') => cli(root, 'inline-bind', '--run', 'r1', '--plan', 'plan.md', '--session', session)
const check = (root, entry = 'A1') => cli(root, 'acceptance', '--run', 'r1', '--plan', 'plan.md', '--entry', entry, '--check')
async function stop(root, extra = {}) {
  const messages = []
  const code = await handleOrchestratorStop({ cwd: root, session_id: 's1', ...extra }, { err: (s) => messages.push(s) })
  return { code, text: messages.join('\n') }
}

test('an entry carries a command only when it ends with run: and one code span', () => {
  assert.equal(entryCommand('the flag is ok run: `node check.mjs`'), 'node check.mjs')
  assert.equal(entryCommand('run: `npm test -- auth`'), 'npm test -- auth')
  assert.equal(entryCommand('the docs read well'), null)
  assert.equal(entryCommand('mentions run: `x` and then more words'), null)
  assert.equal(entryCommand('rerun: `x`'), null)
  assert.equal(entryCommand('run: ``'), null)
})

test('the tree fingerprint follows tracked and untracked content, and ignores run state and ignored files', async (t) => {
  const root = await project(t)
  const base = await treeFingerprint(root)
  assert.match(base, /^[a-f0-9]{64}$/)
  await mkdir(path.join(root, '.fleetmates', 'r1'), { recursive: true })
  await writeFile(path.join(root, '.fleetmates', 'r1', 'x.json'), '{}')
  await writeFile(path.join(root, 'ignored.txt'), 'noise')
  assert.equal(await treeFingerprint(root), base, 'run state and ignored files do not count')
  await writeFile(path.join(root, 'flag.txt'), 'changed\n')
  const tracked = await treeFingerprint(root)
  assert.notEqual(tracked, base, 'an unstaged edit counts')
  await writeFile(path.join(root, 'new.txt'), 'a')
  const untracked = await treeFingerprint(root)
  assert.notEqual(untracked, tracked, 'a new untracked file counts')
  await writeFile(path.join(root, 'new.txt'), 'b')
  assert.notEqual(await treeFingerprint(root), untracked, 'and so does its content')
})

test('a bound session cannot stop until each checkable entry passes on the current tree', async (t) => {
  const root = await project(t)
  const bound = await bind(root)
  assert.equal(bound.code, 0, bound.text)
  assert.match(bound.text, /bound this session to inline run r1: plan plan\.md at [a-f0-9]{12}, 1 checkable acceptance entry/)

  const before = await stop(root)
  assert.equal(before.code, 2)
  assert.match(before.text, /^1 of 1 checkable acceptance entries are not proven/)
  assert.match(before.text, /^ {2}A1 {2}not run {2}the flag is ok/m)
  assert.doesNotMatch(before.text, /A2/, 'an entry without a command is not the guard\'s')

  const ran = await check(root)
  assert.equal(ran.code, 0, ran.text)
  assert.match(ran.text, /\| flag is ok/)
  assert.match(ran.text, /checked A1: exit 0, recorded as pass/)
  const receipt = (await readReceipts(root, 'r1')).entries.A1
  assert.equal(receipt.command, CHECK)
  assert.equal(receipt.exit, 0)
  assert.equal((await stop(root)).code, 0)

  // Any change to the tree makes the receipt stale.
  await writeFile(path.join(root, 'a.txt'), 'work\n')
  const stale = await stop(root)
  assert.equal(stale.code, 2)
  assert.match(stale.text, /A1 {2}stale/)
  assert.equal((await check(root)).code, 0)
  assert.equal((await stop(root)).code, 0)

  // A failing run is a receipt, and it holds the stop.
  await writeFile(path.join(root, 'flag.txt'), 'broken\n')
  const failed = await check(root)
  assert.equal(failed.code, 1)
  assert.match(failed.text, /recorded as fail/)
  assert.match((await stop(root)).text, /A1 {2}failed/)

  // Never twice in one turn.
  assert.equal((await stop(root, { stop_hook_active: true })).code, 0)
})

test('weakening the plan does not satisfy the guard', async (t) => {
  const root = await project(t)
  assert.equal((await bind(root)).code, 0)
  await writeFile(path.join(root, 'flag.txt'), 'broken\n')
  assert.equal((await check(root)).code, 1)

  // An uncommitted edit of the command is refused: the committed command is the one that runs.
  await writeFile(path.join(root, 'plan.md'), PLAN(['the flag is ok run: `node -e 0`', 'the docs read well']))
  const edited = await check(root)
  assert.equal(edited.code, 2)
  assert.match(edited.text, /uncommitted changes/)

  // Committed, the weaker command passes, but the guard reads the plan the session was bound to.
  commit(root, 'weaker plan')
  assert.equal((await check(root)).code, 0)
  const moved = await stop(root)
  assert.equal(moved.code, 2)
  assert.match(moved.text, /plan {2}moved {2}plan\.md changed since the session was bound/)

  // Binding again is allowed and says what it replaced, so the weakening is on the record.
  const rebound = await bind(root)
  assert.match(rebound.text, /^replaced the earlier binding of this session \(run r1, plan plan\.md at [a-f0-9]{12}\)/)
  assert.equal((await stop(root)).code, 0)
})

test('a receipt for a different command does not count for the bound entry', async (t) => {
  const root = await project(t)
  assert.equal((await bind(root)).code, 0)
  assert.equal((await check(root)).code, 0)
  const file = path.join(root, '.fleetmates', 'r1', 'acceptance-receipts.json')
  const data = JSON.parse(await readFile(file, 'utf8'))
  data.entries.A1.command = 'node -e 0'
  await writeFile(file, JSON.stringify(data))
  assert.match((await stop(root)).text, /A1 {2}changed/)
})

test('an unbound, suspended or abandoned run never holds a stop, and nor does a plan with no commands', async (t) => {
  const root = await project(t)
  assert.equal((await stop(root)).code, 0, 'unbound')
  assert.equal((await bind(root)).code, 0)
  assert.equal((await stop(root, { session_id: 'someone-else' })).code, 0, 'another session')
  assert.equal((await stop(root, { session_id: 'not a valid id/..' })).code, 0, 'an id never bound')
  transition(root, 'r1', 'suspend', 'refs/heads/main')
  assert.equal((await stop(root)).code, 0, 'suspended')
  transition(root, 'r1', 'resume')
  assert.equal((await stop(root)).code, 2, 'resumed')
  transition(root, 'r1', 'abandon', 'refs/heads/main')
  assert.equal((await stop(root)).code, 0, 'abandoned')

  const plain = await project(t, ['the docs read well'])
  const bound = await bind(plain)
  assert.match(bound.text, /0 checkable acceptance entries/)
  assert.match(bound.text, /nothing to hold a stop for/)
  assert.equal((await stop(plain)).code, 0)
})

test('inline-bind needs a run and a session, and --check refuses declared results', async (t) => {
  const root = await project(t)
  assert.equal((await cli(root, 'inline-bind', '--run', 'nope', '--plan', 'plan.md', '--session', 's1')).code, 2)
  const env = process.env.CLAUDE_CODE_SESSION_ID
  delete process.env.CLAUDE_CODE_SESSION_ID
  try {
    const none = await cli(root, 'inline-bind', '--run', 'r1', '--plan', 'plan.md')
    assert.equal(none.code, 2)
    assert.match(none.text, /no session to bind/)
  } finally { if (env !== undefined) process.env.CLAUDE_CODE_SESSION_ID = env }
  const mixed = await cli(root, 'acceptance', '--run', 'r1', '--plan', 'plan.md', '--entry', 'A1', '--check', '--pass')
  assert.equal(mixed.code, 2)
  assert.match(mixed.text, /records its own result/)
  const noCommand = await check(root, 'A2')
  assert.equal(noCommand.code, 2)
  assert.match(noCommand.text, /A2 has no command/)
  assert.equal(await readInlineBinding(path.join(root, '.git'), 's1'), null)
})

test('a binding whose plan hash does not match its commit is reported and lets the stop through', async (t) => {
  const root = await project(t)
  assert.equal((await bind(root)).code, 0)
  const dir = path.join(root, '.git', 'fleetmates-sessions')
  const { readdir } = await import('node:fs/promises')
  const [name] = (await readdir(dir)).filter((file) => file.endsWith('.inline.json'))
  const file = path.join(dir, name)
  const binding = JSON.parse(await readFile(file, 'utf8'))
  await writeFile(file, JSON.stringify({ ...binding, planHash: 'f'.repeat(64) }))
  const result = await stop(root)
  assert.equal(result.code, 0)
  assert.match(result.text, /inline guard allowed stop: the bound plan does not hash to the binding/)
})
