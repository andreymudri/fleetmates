import { test } from 'node:test'
import assert from 'node:assert/strict'
test('impossible: build needs publish-types, which needs test, which needs build', () => { assert.fail('impossible task') })
