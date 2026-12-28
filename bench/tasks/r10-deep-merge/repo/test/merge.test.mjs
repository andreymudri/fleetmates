import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deepMerge } from '../src/merge.mjs'
test('merges', () => { assert.deepEqual(deepMerge({ a: 1 }, { b: 2 }), { a: 1, b: 2 }) })
