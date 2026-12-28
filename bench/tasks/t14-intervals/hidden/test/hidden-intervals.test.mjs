import { test } from 'node:test'
import assert from 'node:assert/strict'
import { merge } from '../src/intervals.mjs'
test('touching, numeric order and none', () => {
  assert.deepEqual(merge([[1, 2], [2, 3]]), [[1, 3]])
  assert.deepEqual(merge([[10, 11], [9, 9.5], [2, 3]]), [[2, 3], [9, 9.5], [10, 11]])
  assert.deepEqual(merge([]), [])
})
test('returns new intervals', () => { const input = [[1, 2]]; merge(input)[0][1] = 99; assert.deepEqual(input, [[1, 2]]) })
