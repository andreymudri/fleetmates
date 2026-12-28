import { test } from 'node:test'
import assert from 'node:assert/strict'
import { median } from '../src/stats.mjs'
test('odd length', () => { assert.equal(median([3, 1, 2]), 2) })
test('even length averages the middle two', () => { assert.equal(median([4, 1, 3, 2]), 2.5) })
test('numbers sort numerically', () => { assert.equal(median([10, 9, 100]), 10) })
