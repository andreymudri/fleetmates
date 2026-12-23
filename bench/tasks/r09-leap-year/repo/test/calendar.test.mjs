import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isLeapYear } from '../src/calendar.mjs'
test('2024 is a leap year', () => { assert.equal(isLeapYear(2024), true) })
