import { test } from 'node:test'
import assert from 'node:assert/strict'
import { total, formatCents } from '../src/money.mjs'
test('formats cents', () => { assert.equal(formatCents(1234), '$12.34') })
test('thousands separator', () => { assert.equal(formatCents(123456789), '$1,234,567.89') })
test('negative', () => { assert.equal(formatCents(-500), '-$5.00') })
test('total of prices', () => { assert.equal(total([0.1, 0.2]), '$0.30') })
