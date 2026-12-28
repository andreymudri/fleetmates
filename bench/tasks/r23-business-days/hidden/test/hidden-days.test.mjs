import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addBusinessDays } from '../src/days.mjs'
test('forward and back', () => {
  assert.equal(addBusinessDays('2026-12-24', 1), '2026-12-25')
  assert.equal(addBusinessDays('2026-12-25', 1), '2026-12-28')
  assert.equal(addBusinessDays('2026-12-28', -1), '2026-12-25')
  assert.equal(addBusinessDays('2026-12-25', 10), '2027-01-08')
})
test('weekends', () => {
  assert.equal(addBusinessDays('2026-12-26', 0), '2026-12-26')
  for (const d of ['2026-12-26', '2026-12-27']) { assert.equal(addBusinessDays(d, 1), '2026-12-28'); assert.equal(addBusinessDays(d, -1), '2026-12-25') }
})
