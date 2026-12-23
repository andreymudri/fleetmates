import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLimiter } from '../src/limiter.mjs'
test('bucket', () => {
  let t = 0
  const l = createLimiter({ capacity: 2, refillPerSecond: 1, now: () => t })
  assert.equal(l.tryTake(), true); assert.equal(l.tryTake(), true); assert.equal(l.tryTake(), false)
  t = 500; assert.equal(l.tryTake(), false)
  t = 1000; assert.equal(l.tryTake(), true); assert.equal(l.tryTake(), false)
  t = 10000; assert.equal(l.tryTake(), true); assert.equal(l.tryTake(), true); assert.equal(l.tryTake(), false)
})
