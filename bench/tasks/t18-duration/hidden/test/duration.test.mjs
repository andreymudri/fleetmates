import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatDuration } from '../src/duration.mjs'
test('all units', () => { assert.equal(formatDuration(3723000), '1h 2m 3s') })
test('zeros after the first unit stay', () => { assert.equal(formatDuration(3600000), '1h 0m 0s') })
test('rounding carries', () => { assert.equal(formatDuration(59999), '1m 0s') })
