import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toRoman, fromRoman } from '../src/roman.mjs'
test('round trip', () => {
  for (const [n, s] of [[1, 'I'], [4, 'IV'], [9, 'IX'], [14, 'XIV'], [40, 'XL'], [90, 'XC'], [400, 'CD'], [1994, 'MCMXCIV'], [3999, 'MMMCMXCIX']]) {
    assert.equal(toRoman(n), s); assert.equal(fromRoman(s), n)
  }
  for (let n = 1; n <= 3999; n++) assert.equal(fromRoman(toRoman(n)), n)
})
test('errors', () => {
  assert.throws(() => toRoman(0), RangeError)
  assert.throws(() => toRoman(4000), RangeError)
  for (const bad of ['IIII', 'IC', 'VV', '', 'ABC']) assert.throws(() => fromRoman(bad), Error, bad)
})
