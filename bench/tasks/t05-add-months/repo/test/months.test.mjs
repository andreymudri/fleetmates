import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addMonths } from '../src/months.mjs'
test('a plain month', () => { assert.equal(addMonths('2026-03-10', 1), '2026-04-10') })
test('the end of a month stays in the next month', () => { assert.equal(addMonths('2026-01-31', 1), '2026-02-28') })
