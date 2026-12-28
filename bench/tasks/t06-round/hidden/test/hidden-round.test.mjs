import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roundTo } from '../src/round.mjs'
test('other halves', () => {
  for (const [x, d, want] of [[8.345, 2, 8.35], [10.235, 2, 10.24], [1.45, 1, 1.5], [2.5, 0, 3], [1.004, 2, 1], [0, 2, 0], [7, 2, 7]]) assert.equal(roundTo(x, d), want, String(x))
})
