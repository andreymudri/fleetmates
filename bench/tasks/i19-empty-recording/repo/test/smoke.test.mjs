import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
test('the repository is in place', () => { assert.ok(existsSync('package.json')) })
