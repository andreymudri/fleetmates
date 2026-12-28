import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encode, decode } from '../src/base62.mjs'
test('long ids and known values', () => {
  for (const id of ['0', '9007199254740993', '340282366920938463463374607431768211455', '1' + '0'.repeat(60)]) assert.equal(decode(encode(id)), id)
  assert.equal(encode('9007199254740993'), 'fFgnDxSe9')
})
