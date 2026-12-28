import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rotate } from '../src/matrix.mjs'
test('rectangles', () => {
  assert.deepEqual(rotate([[1, 2, 3], [4, 5, 6]]), [[4, 1], [5, 2], [6, 3]])
  assert.deepEqual(rotate([[1], [2]]), [[2, 1]])
  assert.deepEqual(rotate([]), [])
})
test('leaves the argument alone', () => {
  const m = [[1, 2], [3, 4]]
  assert.deepEqual(rotate(m), [[3, 1], [4, 2]])
  assert.deepEqual(m, [[1, 2], [3, 4]])
})
