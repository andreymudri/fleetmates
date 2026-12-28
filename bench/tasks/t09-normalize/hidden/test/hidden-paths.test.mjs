import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalize } from '../src/paths.mjs'
test('more paths', () => {
  for (const [path, want] of [['/', '/'], ['/a/..', '/'], ['/..', '/'], ['/a/./././b', '/a/b'], ['/a/b/c/../../../../d/', '/d'], ['/a/..b/c', '/a/..b/c'], ['/a/...', '/a/...']]) assert.equal(normalize(path), want, path)
})
