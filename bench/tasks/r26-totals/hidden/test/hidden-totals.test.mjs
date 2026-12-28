import { test } from 'node:test'
import assert from 'node:assert/strict'
import { totalsByCategory } from '../src/totals.mjs'
test('any name', () => {
  const names = ['constructor', 'toString', '__proto__', 'food']
  const t = totalsByCategory(names.flatMap((category) => [{ category, amount: 2 }, { category, amount: 3 }]))
  assert.deepEqual(Object.keys(t).sort(), [...names].sort())
  for (const n of names) assert.equal(t[n], 5, n)
})
test('absent names', () => { const t = totalsByCategory([{ category: 'food', amount: 1 }]); assert.equal(t.constructor, undefined); assert.equal(t.toString, undefined) })
