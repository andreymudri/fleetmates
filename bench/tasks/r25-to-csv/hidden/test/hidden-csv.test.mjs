import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toCsv } from '../src/csv.mjs'
test('quotes only what needs it', () => {
  assert.equal(toCsv([['a', 'b,c'], ['say "hi"', 'x\ny']]), 'a,"b,c"\r\n"say ""hi""","x\ny"')
})
test('other values', () => { assert.equal(toCsv([[null, undefined, 0, false]]), ',,0,false') })
test('no trailing break', () => { assert.equal(toCsv([['a'], ['b']]), 'a\r\nb') })
