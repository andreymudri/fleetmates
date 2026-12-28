import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isValidCard } from '../src/card.mjs'
test('valid', () => { for (const n of ['4111 1111 1111 1111', '5500-0000-0000-0004', '378282246310005']) assert.equal(isValidCard(n), true, n) })
test('invalid', () => { for (const n of ['4111111111111112', '0', '', '4111x11111111111', '00000000000000000000', '000000000000']) assert.equal(isValidCard(n), false, n) })
