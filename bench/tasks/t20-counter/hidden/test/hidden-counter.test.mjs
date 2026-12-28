import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Counter } from '../src/counter.mjs'
const store = (fail = () => false) => {
  const map = new Map()
  const wait = () => new Promise((resolve) => setTimeout(resolve, 1))
  return { map, async get(key) { await wait(); return map.get(key) }, async set(key, value) { await wait(); if (fail()) throw new Error('store down'); map.set(key, value) } }
}
test('each increment gets its own count, per key', async () => {
  const s = store(); const c = new Counter(s)
  const a = Promise.all([c.increment('a'), c.increment('a'), c.increment('a')])
  const b = Promise.all([c.increment('b'), c.increment('b')])
  assert.deepEqual((await a).sort(), [1, 2, 3])
  assert.deepEqual((await b).sort(), [1, 2])
})
test('a failure does not stop later increments', async () => {
  let calls = 0
  const c = new Counter(store(() => ++calls === 1))
  await assert.rejects(c.increment('a'), /store down/)
  assert.equal(await c.increment('a'), 1)
})
