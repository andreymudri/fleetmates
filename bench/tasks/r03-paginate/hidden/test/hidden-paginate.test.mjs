import { test } from 'node:test'
import assert from 'node:assert/strict'
import { paginate } from '../src/paginate.mjs'
const items = [1, 2, 3, 4, 5]
test('pages', () => {
  assert.deepEqual(paginate(items, 1, 2), [1, 2])
  assert.deepEqual(paginate(items, 3, 2), [5])
  assert.deepEqual(paginate(items, 4, 2), [])
})
test('range', () => {
  assert.throws(() => paginate(items, 0, 2), RangeError)
  assert.throws(() => paginate(items, 1, 0), RangeError)
})
