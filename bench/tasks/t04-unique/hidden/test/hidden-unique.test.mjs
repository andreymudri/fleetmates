import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unique } from '../src/unique.mjs'
test('numbers', () => { assert.deepEqual(unique([10, 9, 10, 100]), [10, 9, 100]) })
