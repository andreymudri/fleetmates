import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
test('sums its arguments', () => { assert.equal(spawnSync(process.execPath, ['bin/sum.mjs', '1', '2'], { encoding: 'utf8' }).stdout.trim(), '3') })
