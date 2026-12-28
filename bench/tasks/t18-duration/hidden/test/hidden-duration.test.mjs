import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatDuration } from '../src/duration.mjs'
test('more', () => {
  for (const [ms, want] of [[0, '0s'], [499, '0s'], [1499, '1s'], [3599999, '1h 0m 0s'], [3605000, '1h 0m 5s'], [90061000, '25h 1m 1s'], [120000, '2m 0s']]) assert.equal(formatDuration(ms), want, String(ms))
})
