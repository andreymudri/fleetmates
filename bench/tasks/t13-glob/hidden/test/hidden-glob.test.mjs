import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matches } from '../src/glob.mjs'
test('question marks and special characters', () => {
  assert.equal(matches('a?c', 'abc'), true)
  assert.equal(matches('a?c', 'a/c'), false)
  assert.equal(matches('a?c', 'ac'), false)
  assert.equal(matches('*.js', '.js'), true)
  assert.equal(matches('a+b(1)[x].js', 'a+b(1)[x].js'), true)
  assert.equal(matches('a+b', 'aab'), false)
  assert.equal(matches('**', 'a/b/c'), true)
  assert.equal(matches('a/**/d', 'a/b/c/d'), true)
})
