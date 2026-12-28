import { test } from 'node:test'
import assert from 'node:assert/strict'
import { flatten, unflatten } from '../src/flatten.mjs'
test('flatten', () => { assert.deepEqual(flatten({ a: { b: { c: 1 } }, d: [1, { e: 2 }], f: null }), { 'a.b.c': 1, d: [1, { e: 2 }], f: null }) })
test('round trip', () => {
  const x = { a: { b: 1, c: { d: [] } }, e: {}, f: { g: {} }, h: null, i: '' }
  const copy = structuredClone(x)
  assert.deepEqual(unflatten(flatten(x)), x)
  assert.deepEqual(x, copy)
})
test('unflatten joins siblings', () => { assert.deepEqual(unflatten({ 'a.b': 1, 'a.c': 2 }), { a: { b: 1, c: 2 } }) })
