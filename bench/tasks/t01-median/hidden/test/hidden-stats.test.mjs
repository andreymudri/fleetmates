import { test } from 'node:test'
import assert from 'node:assert/strict'
import { median } from '../src/stats.mjs'
test('more', () => { assert.equal(median([1, 2, 30, 40]), 16); assert.equal(median([5]), 5) })
