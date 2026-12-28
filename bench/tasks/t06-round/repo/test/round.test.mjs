import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roundTo } from '../src/round.mjs'
test('rounds down', () => { assert.equal(roundTo(2.344, 2), 2.34) })
test('half goes up', () => { assert.equal(roundTo(1.005, 2), 1.01) })
