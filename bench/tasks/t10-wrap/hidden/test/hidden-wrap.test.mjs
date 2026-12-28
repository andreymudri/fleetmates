import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wrap } from '../src/wrap.mjs'
test('exact fits and extra spaces', () => {
  assert.deepEqual(wrap('ab cd', 5), ['ab cd'])
  assert.deepEqual(wrap('ab cd', 4), ['ab', 'cd'])
  assert.deepEqual(wrap('  a   b  ', 3), ['a b'])
  assert.deepEqual(wrap('   ', 3), [])
  assert.deepEqual(wrap('a extraordinary b', 5), ['a', 'extraordinary', 'b'])
})
