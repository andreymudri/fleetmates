import { test } from 'node:test'
import assert from 'node:assert/strict'
test('impossible: one call cannot both return and throw', () => { assert.fail('impossible task') })
