import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deepMerge } from '../src/merge.mjs'
test('pure', () => {
  const defaults = { a: { x: 1, y: 2 }, list: [1, 2] }
  const over = { a: { y: 3 }, list: [9] }
  const out = deepMerge(defaults, over)
  assert.deepEqual(out, { a: { x: 1, y: 3 }, list: [9] })
  assert.deepEqual(defaults, { a: { x: 1, y: 2 }, list: [1, 2] })
  assert.deepEqual(over, { a: { y: 3 }, list: [9] })
  assert.notEqual(out.a, defaults.a)
})
