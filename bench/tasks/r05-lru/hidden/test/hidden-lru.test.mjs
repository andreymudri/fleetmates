import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LRU } from '../src/lru.mjs'
test('eviction order', () => {
  const c = new LRU(2)
  c.set('a', 1); c.set('b', 2); c.get('a'); c.set('c', 3)
  assert.equal(c.get('b'), undefined)
  assert.equal(c.get('a'), 1)
  assert.equal(c.get('c'), 3)
  assert.equal(c.size, 2)
})
test('overwrite refreshes', () => {
  const c = new LRU(2)
  c.set('a', 1); c.set('b', 2); c.set('a', 9); c.set('c', 3)
  assert.equal(c.get('a'), 9)
  assert.equal(c.get('b'), undefined)
})
