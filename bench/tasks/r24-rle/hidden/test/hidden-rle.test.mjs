import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encode, decode } from '../src/rle.mjs'
test('runs', () => { assert.deepEqual(encode('aaabca'), [['a', 3], ['b', 1], ['c', 1], ['a', 1]]); assert.deepEqual(encode(''), []) })
test('emoji', () => { assert.deepEqual(encode('😀😀x'), [['😀', 2], ['x', 1]]) })
test('round trip', () => { for (const t of ['', 'a', '1112', '😀😁😁', 'a\n\n']) assert.equal(decode(encode(t)), t) })
