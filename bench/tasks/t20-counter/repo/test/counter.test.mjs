import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Counter } from '../src/counter.mjs'
const slowStore = () => {
  const map = new Map()
  const wait = () => new Promise((resolve) => setTimeout(resolve, Math.random() * 4))
  return { map, async get(key) { await wait(); return map.get(key) }, async set(key, value) { await wait(); map.set(key, value) } }
}
test('counts one by one', async () => { const c = new Counter(slowStore()); await c.increment('a'); assert.equal(await c.increment('a'), 2) })
test('loses nothing under load', async () => {
  const store = slowStore(); const c = new Counter(store)
  await Promise.all(Array.from({ length: 20 }, () => c.increment('a')))
  assert.equal(store.map.get('a'), 20)
})
