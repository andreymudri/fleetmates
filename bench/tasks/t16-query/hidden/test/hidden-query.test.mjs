import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseQuery } from '../src/query.mjs'
test('decoding, equals signs and empty parts', () => {
  assert.deepEqual(parseQuery('a%20b=1'), { 'a b': '1' })
  assert.deepEqual(parseQuery('url=x?y=1'), { url: 'x?y=1' })
  assert.deepEqual(parseQuery('p=1%2B1'), { p: '1+1' })
  assert.deepEqual(parseQuery('a=1&&b=2&'), { a: '1', b: '2' })
  assert.deepEqual(parseQuery(''), {})
  assert.deepEqual(parseQuery('?'), {})
})
