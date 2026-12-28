import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/pack.mjs'
test('module loads', () => { assert.ok(m) })
