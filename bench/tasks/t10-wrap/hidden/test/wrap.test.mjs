import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wrap } from '../src/wrap.mjs'
test('breaks at spaces', () => { assert.deepEqual(wrap('the quick brown fox', 10), ['the quick', 'brown fox']) })
test('a long word gets its own line', () => { assert.deepEqual(wrap('extraordinary day', 5), ['extraordinary', 'day']) })
test('no words, no lines', () => { assert.deepEqual(wrap('', 5), []) })
