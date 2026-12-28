import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changes } from '../src/changes.mjs'
test('all three', () => { assert.deepEqual(changes({ z: 1, b: 2, c: 3 }, { c: 4, y: 1, a: 1, b: 2 }), { added: ['a', 'y'], removed: ['z'], changed: ['c'] }) })
test('undefined and NaN', () => {
  assert.deepEqual(changes({ a: undefined, n: NaN }, { n: NaN, b: undefined }), { added: ['b'], removed: ['a'], changed: [] })
  assert.deepEqual(changes({ a: undefined }, { a: null }), { added: [], removed: [], changed: ['a'] })
})
test('names every object inherits', () => { assert.deepEqual(changes({}, { toString: 1 }), { added: ['toString'], removed: [], changed: [] }) })
