import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calc } from '../src/calc.mjs'
test('more', () => {
  for (const [text, want] of [['2*(3+(4-1))*2', 24], ['-(2+3)', -5], ['2*-3', -6], ['12/3/2', 2], ['10-2*3+1', 5], ['1.5*4', 6], ['7', 7], ['8/(4-2)', 4]]) assert.equal(calc(text), want, text)
})
