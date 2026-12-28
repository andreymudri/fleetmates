import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diffCounts } from '../src/diff.mjs'
test('the smallest count', () => {
  assert.deepEqual(diffCounts('a\nb\nc\nd', 'd\na\nb\nc'), { removed: 1, added: 1 })
  assert.deepEqual(diffCounts('a\nb', 'b\na'), { removed: 1, added: 1 })
  assert.deepEqual(diffCounts('x\nx\ny', 'x\ny\ny'), { removed: 1, added: 1 })
  assert.deepEqual(diffCounts('a\nb', 'a\nb'), { removed: 0, added: 0 })
  assert.deepEqual(diffCounts('a\nb\nc', 'c'), { removed: 2, added: 0 })
})
