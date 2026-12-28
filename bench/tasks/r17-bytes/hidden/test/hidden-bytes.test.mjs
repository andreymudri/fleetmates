import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatBytes } from '../src/bytes.mjs'
test('units', () => {
  const cases = { 0: '0 B', 1023: '1023 B', 1024: '1 KB', 1536: '1.5 KB', 1048576: '1 MB', 5368709120: '5 GB' }
  for (const [n, want] of Object.entries(cases)) assert.equal(formatBytes(Number(n)), want)
})
test('rounding carries into the next unit', () => { assert.equal(formatBytes(1048575), '1 MB'); assert.equal(formatBytes(1024 ** 3 - 1), '1 GB') })
test('TB is the last unit', () => { assert.equal(formatBytes(2048 * 1024 ** 4), '2048 TB') })
