import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseQuery } from '../src/query.mjs'
test('plain values', () => { assert.deepEqual(parseQuery('?a=1&b=x%20y'), { a: '1', b: 'x y' }) })
test('repeated names', () => { assert.deepEqual(parseQuery('t=a&t=b&t=c'), { t: ['a', 'b', 'c'] }) })
test('plus is a space', () => { assert.deepEqual(parseQuery('q=red+shoes'), { q: 'red shoes' }) })
test('a name alone', () => { assert.deepEqual(parseQuery('debug'), { debug: '' }) })
