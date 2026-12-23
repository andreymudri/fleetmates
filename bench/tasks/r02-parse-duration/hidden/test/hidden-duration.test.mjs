import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseDuration } from '../src/duration.mjs'
test('valid', () => {
  assert.equal(parseDuration('1h30m'), 5400)
  assert.equal(parseDuration('45s'), 45)
  assert.equal(parseDuration('2h'), 7200)
  assert.equal(parseDuration('1h0m5s'), 3605)
})
test('invalid', () => {
  for (const bad of ['', '5x', '1m1h', 'h', '1h1h', ' 1h']) assert.throws(() => parseDuration(bad), Error, bad)
})
