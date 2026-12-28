import { test } from 'node:test'
import assert from 'node:assert/strict'
import { paginate } from '../src/paginate.mjs'
test('returns an array', () => { assert.ok(Array.isArray(paginate([1, 2, 3], 1, 2))) })
