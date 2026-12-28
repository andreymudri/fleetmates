import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TtlCache } from '../src/cache.mjs'
const clockAt = (time) => { const clock = { time }; return [clock, () => clock.time] }
test('setting again starts over', () => {
  const [clock, now] = clockAt(0); const c = new TtlCache(100, now); c.set('a', 1)
  clock.time = 80; c.set('a', 2); clock.time = 150
  assert.equal(c.get('a'), 2)
})
test('size and other falsy values', () => {
  const [clock, now] = clockAt(0); const c = new TtlCache(100, now); c.set('a', ''); clock.time = 50; c.set('b', null)
  assert.deepEqual([c.get('a'), c.get('b'), c.size], ['', null, 2])
  clock.time = 120
  assert.equal(c.size, 1)
})
