import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matches } from '../src/glob.mjs'
test('a star stays in its directory', () => { assert.equal(matches('src/*.js', 'src/a.js'), true); assert.equal(matches('src/*.js', 'src/lib/a.js'), false) })
test('two stars cross directories', () => { assert.equal(matches('src/**.js', 'src/lib/a.js'), true) })
test('a dot is a dot', () => { assert.equal(matches('a.js', 'abjs'), false) })
test('the whole path has to match', () => { assert.equal(matches('a.js', 'lib/a.js.map'), false) })
