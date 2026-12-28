import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
test('counts words', () => {
  const f = path.join(mkdtempSync(path.join(tmpdir(), 'c-')), 'a.txt')
  writeFileSync(f, 'one two\nthree\n')
  assert.equal(execFileSync('node', ['bin/count.mjs', f]).toString().trim(), '3')
})
