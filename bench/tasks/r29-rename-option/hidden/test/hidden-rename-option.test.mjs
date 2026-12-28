import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from '../src/client.mjs'
import { defaults } from '../src/defaults.mjs'
import { parseArgs, requestFromArgs } from '../src/args.mjs'
test('request', () => {
  assert.deepEqual(request('u'), { url: 'u', method: 'GET', timeoutMs: 5000 })
  assert.deepEqual(request('u', { timeoutMs: 10 }), { url: 'u', method: 'GET', timeoutMs: 10 })
  assert.throws(() => request('u', { timeout: 1 }), (e) => e instanceof TypeError && /timeoutMs/.test(e.message))
})
test('defaults', () => { assert.deepEqual(defaults, { method: 'GET', timeoutMs: 5000 }) })
test('arguments', () => {
  assert.deepEqual(parseArgs(['--timeout-ms', '20', 'u']), { timeoutMs: 20, url: 'u' })
  assert.equal(requestFromArgs(['u', '--timeout-ms', '20']).timeoutMs, 20)
  assert.throws(() => parseArgs(['--timeout', '1', 'u']), (e) => e instanceof TypeError && /timeout-ms/.test(e.message))
})
