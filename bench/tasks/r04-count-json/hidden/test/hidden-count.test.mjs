import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
const f = path.join(mkdtempSync(path.join(tmpdir(), 'c-')), 'a.txt')
writeFileSync(f, 'one two\nthree\n')
test('plain', () => { assert.equal(execFileSync('node', ['bin/count.mjs', f]).toString().trim(), '3') })
test('json either order', () => {
  for (const args of [['--json', f], [f, '--json']]) {
    assert.deepEqual(JSON.parse(execFileSync('node', ['bin/count.mjs', ...args]).toString()), { words: 3, lines: 2 })
  }
})
