import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compare } from '../src/semver.mjs'
test('order', () => {
  const sorted = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.2.0', '1.10.0', '2.0.0']
  for (let i = 0; i < sorted.length - 1; i++) {
    assert.equal(compare(sorted[i], sorted[i + 1]), -1, `${sorted[i]} < ${sorted[i + 1]}`)
    assert.equal(compare(sorted[i + 1], sorted[i]), 1)
  }
  assert.equal(compare('1.2.3', '1.2.3'), 0)
})
