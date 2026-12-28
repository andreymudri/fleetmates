import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calc } from '../src/calc.mjs'
test('left to right', () => { assert.equal(calc('8 - 3 - 2'), 3) })
test('times before plus', () => { assert.equal(calc('1 + 2 * 3'), 7) })
test('parentheses', () => { assert.equal(calc('(1 + 2) * 3'), 9) })
test('a leading minus', () => { assert.equal(calc('-4 + 6'), 2) })
