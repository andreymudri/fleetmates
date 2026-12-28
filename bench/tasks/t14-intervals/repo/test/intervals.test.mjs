import { test } from 'node:test'
import assert from 'node:assert/strict'
import { merge } from '../src/intervals.mjs'
test('overlapping', () => { assert.deepEqual(merge([[1, 3], [2, 5], [7, 8]]), [[1, 5], [7, 8]]) })
test('one inside another', () => { assert.deepEqual(merge([[1, 9], [2, 3]]), [[1, 9]]) })
test('does not change its argument', () => {
  const input = [[2, 4], [1, 3]]
  assert.deepEqual(merge(input), [[1, 4]])
  assert.deepEqual(input, [[2, 4], [1, 3]])
})
