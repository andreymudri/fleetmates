import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unique } from '../src/unique.mjs'
test('keeps first occurrence order', () => { assert.deepEqual(unique(['b', 'a', 'b', 'c', 'a']), ['b', 'a', 'c']) })
test('keeps the first item for a key', () => {
  assert.deepEqual(unique([{ id: 2, v: 'x' }, { id: 1, v: 'y' }, { id: 2, v: 'z' }], (o) => o.id), [{ id: 2, v: 'x' }, { id: 1, v: 'y' }])
})
