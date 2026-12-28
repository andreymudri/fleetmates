import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TtlCache } from '../src/cache.mjs'
const at = (time) => { const clock = { time }; return [clock, () => clock.time] }
test('expires at the ttl', () => {
  const [clock, now] = at(0); const c = new TtlCache(100, now); c.set('a', 1)
  clock.time = 99; assert.equal(c.get('a'), 1)
  clock.time = 100; assert.equal(c.get('a'), undefined)
})
test('keeps falsy values', () => { const c = new TtlCache(100, () => 0); c.set('a', 0); assert.equal(c.get('a'), 0) })
