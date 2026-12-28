import { test } from 'node:test'
import assert from 'node:assert/strict'
import { slugify } from '../src/slug.mjs'
test('slugify', () => {
  assert.equal(slugify('Hello World'), 'hello-world')
  assert.equal(slugify('  Ação & Reação!  '), 'acao-reacao')
  assert.equal(slugify('a--b__c'), 'a-b-c')
  assert.equal(slugify('Ünïcödé 2027'), 'unicode-2027')
  assert.equal(slugify('---'), '')
})
