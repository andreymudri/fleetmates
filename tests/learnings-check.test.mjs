import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { runCli } from '../scripts/cli.mjs'
import { staleLearnings } from '../scripts/learnings-check.mjs'

const LEARNINGS = [
  'Preface the owner wrote.',
  '',
  '## 2026-11-01 run: r1 scope: src/a.mjs, src/gone.mjs',
  '- half of this scope was renamed away',
  '',
  '## 2026-11-02 run: r2 scope: lib/**',
  '- the whole directory is gone',
  '',
  '## 2026-11-03 run: r3',
  '- a global entry has no scope to lose',
  '',
  '## 2026-11-04 run: r4 scope: src/*.mjs',
  '- a glob that still matches',
  '',
].join('\n')

test('an entry is stale when no glob of its scope matches a tracked file, partly stale when some do not', () => {
  const found = staleLearnings(LEARNINGS, ['src/a.mjs', 'README.md'])
  assert.deepEqual(found, [
    { line: 3, heading: '## 2026-11-01 run: r1 scope: src/a.mjs, src/gone.mjs', state: 'partly-stale', dead: ['src/gone.mjs'] },
    { line: 6, heading: '## 2026-11-02 run: r2 scope: lib/**', state: 'stale', dead: ['lib/**'] },
  ])
})

test('nothing is listed when every scope still matches, and a file of free text has no entries', () => {
  assert.deepEqual(staleLearnings(LEARNINGS, ['src/a.mjs', 'src/gone.mjs', 'lib/x/y.mjs']), [])
  assert.deepEqual(staleLearnings('just some advice\n', []), [])
})

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=you@example.com', '-c', 'user.name=you', ...args], { cwd })

test('learnings-check lists the stale entries and changes nothing', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tm-learn-'))
  try {
    git(root, 'init', '-q')
    await mkdir(path.join(root, 'src'))
    await writeFile(path.join(root, 'src', 'a.mjs'), 'export {}\n')
    await writeFile(path.join(root, 'fleetmates.learnings.md'), LEARNINGS)
    git(root, 'add', '.')
    git(root, 'commit', '-qm', 'init')
    const before = (await readdir(root, { recursive: true })).sort()

    const lines = []
    assert.equal(await runCli(['learnings-check', '--root', root], { out: (t) => lines.push(t) }), 0)
    const out = lines.join('\n')
    assert.match(out, /1 entry matches no tracked file and 1 only partly\. Nothing was changed\./)
    assert.match(out, /line 3 \(partly-stale\): ## 2026-11-01 run: r1[^\n]*\n {2}no tracked file matches: src\/gone\.mjs/)
    assert.match(out, /line 6 \(stale\)[^\n]*\n {2}no tracked file matches: lib\/\*\*/)
    assert.doesNotMatch(out, /r3|r4/)

    const json = []
    assert.equal(await runCli(['learnings-check', '--json', '--root', root], { out: (t) => json.push(t) }), 0)
    assert.deepEqual(JSON.parse(json.join('\n')).entries.map((e) => [e.line, e.state]), [[3, 'partly-stale'], [6, 'stale']])

    assert.deepEqual((await readdir(root, { recursive: true })).sort(), before)
    assert.equal(await readFile(path.join(root, 'fleetmates.learnings.md'), 'utf8'), LEARNINGS)

    // Once the file comes back, the entry is no longer stale.
    await mkdir(path.join(root, 'lib'))
    await writeFile(path.join(root, 'lib', 'b.mjs'), 'export {}\n')
    await writeFile(path.join(root, 'src', 'gone.mjs'), 'export {}\n')
    git(root, 'add', '.')
    const clean = []
    assert.equal(await runCli(['learnings-check', '--root', root], { out: (t) => clean.push(t) }), 0)
    assert.match(clean.join('\n'), /every scoped entry matches a tracked file/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('learnings-check says so when there is no learnings file', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tm-learn-'))
  try {
    git(root, 'init', '-q')
    const lines = []
    assert.equal(await runCli(['learnings-check', '--root', root], { out: (t) => lines.push(t) }), 0)
    assert.match(lines.join('\n'), /no fleetmates\.learnings\.md at the root; nothing to check/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
