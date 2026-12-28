import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from '../src/pointer.mjs'
test('steps', () => {
  const d = { a: [10, { b: null }], '': { '': 1 }, 'x/y': 2, 'm~n': 3, '~1': 4 }
  assert.equal(resolve(d, ''), d)
  assert.equal(resolve(d, '/a/0'), 10)
  assert.equal(resolve(d, '/a/1/b'), null)
  assert.equal(resolve(d, '//'), 1)
  assert.equal(resolve(d, '/x~1y'), 2)
  assert.equal(resolve(d, '/m~0n'), 3)
  assert.equal(resolve(d, '/~01'), 4)
})
test('missing', () => { for (const p of ['/z', '/a/9', '/a/0/b', '/a/1/b/c', '/constructor', '/z/z']) assert.equal(resolve({ a: [10, { b: null }] }, p), undefined, p) })
test('malformed', () => { assert.throws(() => resolve({}, 'a')) })
