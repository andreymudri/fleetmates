import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requestFromArgs } from '../src/args.mjs'
test('method and url', () => { const r = requestFromArgs(['--method', 'PUT', 'u']); assert.deepEqual([r.url, r.method], ['u', 'PUT']) })
