import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../src/cidr.mjs'
test('module loads', () => { assert.ok(m) })
