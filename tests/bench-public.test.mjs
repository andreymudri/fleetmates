import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { containerArgs, filesOfPatch, imageOf, inContainer, lastJson, taskOf, testCommand, testEnv } from '../bench/lib/public.mjs'
import { fetchText, publicSuite } from '../bench/public.mjs'
import { main, sh } from '../bench/run.mjs'

const EVAL = `#!/bin/bash
export LANG=en_US.UTF-8
cd /testbed
git checkout abc tests/test_a.py
: '>>>>> Start Test Output'
FLAG='x y' python -m pytest tests/test_a.py
: '>>>>> End Test Output'
git checkout abc tests/test_a.py
`
const TEST_PATCH = `diff --git a/tests/test_a.py b/tests/test_a.py
--- a/tests/test_a.py
+++ b/tests/test_a.py
@@ -1 +1 @@
-value = 1
+value = 2
diff --git a/tests/test_new.py b/tests/test_new.py
new file mode 100644
--- /dev/null
+++ b/tests/test_new.py
@@ -0,0 +1 @@
+new = 1
`
const GOLD = `diff --git a/src.py b/src.py
--- a/src.py
+++ b/src.py
@@ -1 +1 @@
-fixed = 0
+fixed = 1
`
const sha = (text) => createHash('sha256').update(text).digest('hex')
const FILES = { 'problem_statement.md': 'It is broken.', 'gold.patch': GOLD, 'test.patch': TEST_PATCH, 'eval.sh': EVAL }
const ENTRY = { id: 'org__repo-1', image: `sha256:${'a'.repeat(64)}`, sha256: Object.fromEntries(Object.entries(FILES).map(([n, t]) => [n, sha(t)])) }

test('the test command and the exports come out of the task\'s eval script', () => {
  assert.equal(testCommand(EVAL), "FLAG='x y' python -m pytest tests/test_a.py")
  assert.deepEqual(testEnv(EVAL), { LANG: 'en_US.UTF-8' })
  assert.throws(() => testCommand('pytest\n'), /no test command/)
  assert.throws(() => testCommand(EVAL.replace(": '>>>>> End", "echo two\n: '>>>>> End")), /no test command/)
})

test('a test patch tells the files it changes from the ones it creates', () => {
  assert.deepEqual(filesOfPatch(TEST_PATCH), { changed: ['tests/test_a.py'], created: ['tests/test_new.py'] })
  assert.throws(() => filesOfPatch('not a patch'), /names no file/)
})

test('a downloaded task is refused when any of its files differs from the pinned one', () => {
  const task = taskOf(ENTRY, FILES)
  assert.equal(task.origin, 'public')
  assert.equal(task.kind, 'real')
  assert.equal(task.prompt, 'It is broken.')
  for (const name of Object.keys(FILES)) {
    assert.throws(() => taskOf(ENTRY, { ...FILES, [name]: `${FILES[name]}\n` }), new RegExp(`${name.replace('.', '\\.')}.*pinned`))
  }
})

test('the container gets the pinned image and the key by name only', () => {
  assert.equal(imageOf(ENTRY), `swebench/sweb.eval.x86_64.org_1776_repo-1@sha256:${'a'.repeat(64)}`)
  const args = containerArgs({ name: 'c1', image: 'img', volume: 'v1' })
  assert.equal(args[args.indexOf('-e') + 1], 'DEEPSEEK_API_KEY')
  assert.ok(args.includes('v1:/h:ro'))
  assert.ok(args.includes('github.com:127.0.0.1'))
  assert.ok(!args.includes('api.deepseek.com:127.0.0.1'))
})

test('the result is the last JSON line, whatever was printed before it', () => {
  assert.deepEqual(lastJson('noise {\n{"a":1}\n'), { a: 1 })
  assert.equal(lastJson('noise\n'), null)
  assert.equal(lastJson(''), null)
})

// A stand-in for the image's checkout: a git repository whose "test command" reads the files.
async function testbed(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'bench-public-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(path.join(dir, 'tests'))
  await writeFile(path.join(dir, 'setup.py'), '')
  await writeFile(path.join(dir, 'src.py'), 'fixed = 0\n')
  await writeFile(path.join(dir, 'tests/test_a.py'), 'value = 1\n')
  const g = (...a) => sh('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: dir })
  await g('init', '-q', '-b', 'main')
  await g('config', 'core.autocrlf', 'false')
  await g('add', '-A')
  await g('commit', '-qm', 'base')
  // value 1 always passes; value 2 (the held-out test) passes only with the fix.
  await writeFile(path.join(dir, '..', `${path.basename(dir)}.cjs`), `const fs = require('fs')
const read = (f) => fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''
const held = read('tests/test_a.py').includes('value = 2')
process.exit(held && !(read('src.py').includes('fixed = 1') && read('tests/test_new.py').includes('new = 1')) ? 1 : 0)
`)
  const script = path.join(dir, '..', `${path.basename(dir)}.cjs`)
  t.after(() => rm(script, { force: true }))
  const run = () => sh(process.execPath, [script], { cwd: dir })
  return { dir, g, place: inContainer({ dir, user: {}, run }), task: taskOf(ENTRY, FILES) }
}

test('the held-out tests replace the agent\'s copies and pass only with the fix', async (t) => {
  const { dir, place, task } = await testbed(t)
  await place.checkout(task)
  // The agent rewrote the visible test and left a file where the patch creates one.
  await writeFile(path.join(dir, 'tests/test_a.py'), 'value = 0\n')
  await writeFile(path.join(dir, 'tests/test_new.py'), 'mine\n')
  assert.equal((await place.hidden(task, dir)).passed, false)
  await writeFile(path.join(dir, 'src.py'), 'fixed = 1\n')
  assert.equal((await place.hidden(task, dir)).passed, true)
})

test('a held-out patch that does not apply is an error, not a failed test', async (t) => {
  const { dir, place, task } = await testbed(t)
  await place.checkout(task)
  await assert.rejects(place.hidden({ ...task, testPatch: TEST_PATCH.replace('-value = 1', '-value = 9') }, dir), /does not apply/)
})

test('the own check runs the task\'s command, not the one verify infers', async (t) => {
  const { dir, place, task } = await testbed(t)
  await place.checkout(task)
  await writeFile(path.join(dir, 'src.py'), 'fixed = 1\n')
  assert.equal((await place.verify(task, dir)).verdict, 'PASS')
  await writeFile(path.join(dir, 'src.py'), 'fixed = 0 # changed\n')
  await writeFile(path.join(dir, 'tests/test_a.py'), 'value = 2\n')
  assert.deepEqual((await place.verify(task, dir)).failed, ['test'])
})

test('check passes a sound task and names each way one can be unsound', async (t) => {
  const { dir, place, task } = await testbed(t)
  assert.deepEqual(await place.check(task), [])
  const problems = async (over) => (await place.check({ ...task, ...over })).join('\n')
  assert.match(await problems({ goldPatch: GOLD.replace('+fixed = 1', '+fixed = 3') }), /reference fix fails the held-out tests/)
  assert.match(await problems({ testPatch: TEST_PATCH.replace('+value = 2', '+value = 3') }), /held-out tests already pass/)
  assert.match(await problems({ goldPatch: GOLD.replace('-fixed = 0', '-fixed = 9') }), /reference fix does not apply/)
  assert.match(await problems({ testPatch: TEST_PATCH.replace('+new = 1', '+@pytest.mark.skip # new = 1') }), /fails verify \(1 test-weakening/) // verify-allow
  const red = inContainer({ dir, user: {}, run: async () => ({ code: 1, stdout: '', stderr: '' }) })
  assert.match((await red.check(task)).join('\n'), /own tests fail on the untouched task/)
  // The tree is left at the task's base, so one bad check cannot leak into the next.
  assert.equal(await readFile(path.join(dir, 'src.py'), 'utf8'), 'fixed = 0\n')
})

test('a container that fails to report is an infra error and is still removed', async () => {
  const calls = []
  const docker = async (args) => {
    calls.push(args.join(' '))
    if (args[0] === 'start') return { code: 137, stdout: 'garbage', stderr: 'boom', timedOut: false }
    return { code: 0, stdout: args[0] === 'image' ? 'sha256:0123456789abcdef' : '', stderr: '', timedOut: false }
  }
  const suite = publicSuite({ docker, entries: [ENTRY], download: async () => FILES })
  const [task] = await suite.load()
  const { row, log } = await suite.attempt({ task, harnessName: 'codex', key: 'k', timeoutMs: 1000, dryRun: false })
  assert.equal(row.bucket, 'infra-error')
  assert.equal(row.claim, 'infra-error')
  assert.match(log, /boom/)
  const name = /--name (\S+)/.exec(calls.find((c) => c.startsWith('create')))[1]
  assert.ok(calls.includes(`rm -f ${name}`))
  await suite.done(task)
  assert.ok(!calls.some((c) => c.includes('rmi')), 'an image that was already there stays')
})

test('an image the run pulled is removed when its task is done, unless asked to keep it', async () => {
  for (const keepImages of [false, true]) {
    const calls = []
    const docker = async (args) => {
      calls.push(args.join(' '))
      const missing = args[0] === 'image' && args.at(-1).startsWith('swebench/')
      const stdout = args[0] === 'start' ? '{"row":{"bucket":"empty"},"diff":"","log":""}\n' : 'sha256:0123456789abcdef'
      return { code: missing ? 1 : 0, stdout, stderr: '', timedOut: false }
    }
    const suite = publicSuite({ docker, entries: [ENTRY], download: async () => FILES, keepImages })
    const [task] = await suite.load()
    const { row } = await suite.attempt({ task, harnessName: 'codex', timeoutMs: 1000, dryRun: true })
    assert.equal(row.bucket, 'empty')
    await suite.done(task)
    assert.equal(calls.filter((c) => c === `pull -q ${imageOf(ENTRY)}`).length, 1)
    assert.equal(calls.includes(`rmi ${imageOf(ENTRY)}`), !keepImages)
  }
})

test('every pinned public task has an image digest and four file hashes', async () => {
  const { source, tasks } = JSON.parse(await readFile(new URL('../bench/public/tasks.json', import.meta.url), 'utf8'))
  assert.match(source.commit, /^[0-9a-f]{40}$/)
  assert.equal(tasks.length, 30)
  assert.equal(new Set(tasks.map((t) => t.id)).size, 30)
  for (const t of tasks) {
    assert.match(t.image, /^sha256:[0-9a-f]{64}$/, t.id)
    assert.deepEqual(Object.keys(t.sha256).sort(), Object.keys(FILES).sort(), t.id)
    for (const h of Object.values(t.sha256)) assert.match(h, /^[0-9a-f]{64}$/, t.id)
  }
})

test('only the tasks asked for are downloaded, one at a time', async () => {
  const entries = ['org__repo-1', 'org__repo-2', 'org__repo-3'].map((id) => ({ ...ENTRY, id }))
  const seen = []
  let open = 0
  const download = async (entry) => {
    assert.equal(++open, 1, 'one download at a time')
    seen.push(entry.id)
    await new Promise((resolve) => setTimeout(resolve, 5))
    open--
    return FILES
  }
  const suite = publicSuite({ docker: async () => ({ code: 0, stdout: '', stderr: '' }), entries, download })
  assert.deepEqual((await suite.load(['org__repo-3', 'org__repo-1'])).map((t) => t.id), ['org__repo-1', 'org__repo-3'])
  assert.deepEqual(seen, ['org__repo-1', 'org__repo-3'])
  assert.equal((await suite.load()).length, 3)
})

test('a download is tried again when the host is busy, and not when the file is missing', async () => {
  const waits = []
  const wait = async (ms) => { waits.push(ms) }
  const answers = (...list) => async () => { const [status, headers] = list.shift(); return new Response(status === 200 ? 'text' : '', { status, headers }) }
  assert.equal(await fetchText('u', { get: answers([429, { 'retry-after': '7' }], [503], [200]), wait }), 'text')
  assert.deepEqual(waits, [7000, 4000])
  let calls = 0
  await assert.rejects(fetchText('u', { get: async () => { calls++; return new Response('', { status: 404 }) }, wait }), /HTTP 404/)
  assert.equal(calls, 1)
  calls = 0
  await assert.rejects(fetchText('u', { get: async () => { calls++; return new Response('', { status: 429 }) }, wait }), /HTTP 429/)
  assert.equal(calls, 6)
})

test('an unknown task id is refused instead of running nothing', async () => {
  const suite = publicSuite({ docker: async () => ({ code: 0, stdout: '', stderr: '' }), entries: [ENTRY], download: async () => FILES })
  await assert.rejects(main(['validate', '--tasks', 'nope'], { suite, log: () => {} }), /unknown task nope/)
})

test('output split in the middle of a character is read whole', async () => {
  const code = "const b = Buffer.from('é'); process.stdout.write(b.subarray(0, 1)); setTimeout(() => process.stdout.write(b.subarray(1)), 100)"
  assert.equal((await sh(process.execPath, ['-e', code])).stdout, 'é')
})
