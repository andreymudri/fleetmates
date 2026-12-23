import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isLeapYear, daysInMonth } from '../src/calendar.mjs'
test('gregorian', () => {
  for (const [y, leap] of [[2024, true], [2023, false], [1900, false], [2000, true], [2100, false], [2400, true]]) assert.equal(isLeapYear(y), leap, String(y))
  assert.equal(daysInMonth(1900, 2), 28)
  assert.equal(daysInMonth(2000, 2), 29)
  assert.equal(daysInMonth(2023, 4), 30)
})
