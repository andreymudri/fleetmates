import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalize } from '../src/paths.mjs'
test('one step up', () => { assert.equal(normalize('/a/b/../c'), '/a/c') })
test('two steps up', () => { assert.equal(normalize('/a/b/../../c'), '/c') })
test('cannot leave the root', () => { assert.equal(normalize('/../../etc'), '/etc') })
test('empty parts and the last slash', () => { assert.equal(normalize('/a//b/./'), '/a/b') })
