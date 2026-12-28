import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encode, decode } from '../src/base62.mjs'
test('small ids', () => { assert.equal(encode('61'), 'z'); assert.equal(encode('62'), '10'); assert.equal(decode('10'), '62') })
test('a 64-bit id survives', () => { assert.equal(decode(encode('18446744073709551615')), '18446744073709551615') })
test('zero', () => { assert.equal(encode('0'), '0') })
