import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const run = (args, input = '') => spawnSync(process.execPath, ['bin/sum.mjs', ...args], { input, encoding: 'utf8' })
test('arguments', () => { const r = run(['1', '2.5', '-3']); assert.deepEqual([r.stdout.trim(), r.status], ['0.5', 0]) })
test('standard input', () => { assert.equal(run([], '1 2\n\t3\n').stdout.trim(), '6'); assert.equal(run([], '').stdout.trim(), '0') })
test('a bad token', () => {
  for (const r of [run(['1', '1x']), run([], '4 1x')]) { assert.equal(r.status, 1); assert.equal(r.stdout, ''); assert.match(r.stderr, /1x/) }
})
