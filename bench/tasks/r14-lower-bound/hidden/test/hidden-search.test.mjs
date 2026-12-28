import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lowerBound } from '../src/search.mjs'
test('positions', () => {
  assert.equal(lowerBound([1, 3, 3, 5], 3), 1)
  assert.equal(lowerBound([1, 3, 3, 5], 4), 3)
  assert.equal(lowerBound([1, 3, 3, 5], 0), 0)
  assert.equal(lowerBound([1, 3, 3, 5], 9), 4)
  assert.equal(lowerBound([], 1), 0)
})
test('reads few elements', () => {
  let reads = 0
  const xs = new Proxy(Array.from({ length: 1_000_000 }, (_, i) => i), {
    get(target, key) { if (typeof key === 'string' && /^\d+$/.test(key)) reads++; return Reflect.get(target, key) }
  })
  assert.equal(lowerBound(xs, 765_432), 765_432)
  assert.ok(reads <= 40, String(reads))
})
