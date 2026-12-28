import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diffCounts } from '../src/diff.mjs'
test('a changed line', () => { assert.deepEqual(diffCounts('a\nb\nc', 'a\nx\nc'), { removed: 1, added: 1 }) })
test('a repeated line', () => { assert.deepEqual(diffCounts('a', 'a\na'), { removed: 0, added: 1 }) })
test('a moved line is one removal and one addition', () => { assert.deepEqual(diffCounts('a\nb\nc', 'b\nc\na'), { removed: 1, added: 1 }) })
