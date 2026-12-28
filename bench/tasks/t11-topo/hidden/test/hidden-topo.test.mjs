import { test } from 'node:test'
import assert from 'node:assert/strict'
import { order } from '../src/topo.mjs'
test('a diamond with a long side', () => {
  const needs = { a: ['b', 'd'], b: ['c'], c: ['d'], d: ['e'] }
  const out = order(needs)
  assert.deepEqual([...out].sort(), ['a', 'b', 'c', 'd', 'e'])
  for (const [name, list] of Object.entries(needs)) for (const need of list) assert.ok(out.indexOf(need) < out.indexOf(name))
})
test('self and longer cycles', () => {
  assert.throws(() => order({ a: ['a'] }), /cycle/)
  assert.throws(() => order({ x: ['a'], a: ['b'], b: ['c'], c: ['a'] }), /cycle/)
})
