import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addMonths } from '../src/months.mjs'
test('leap years, other lengths and going back', () => {
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29')
  assert.equal(addMonths('2026-05-31', 1), '2026-06-30')
  assert.equal(addMonths('2026-03-31', -1), '2026-02-28')
  assert.equal(addMonths('2026-12-31', 2), '2027-02-28')
})
