import { test } from 'node:test'
import assert from 'node:assert/strict'
import { add } from '../src/add.mjs'
test('two plus two is four', () => { assert.equal(add(2, 2), 4) })
