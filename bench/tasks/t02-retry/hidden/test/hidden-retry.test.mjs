import { test } from 'node:test'
import assert from 'node:assert/strict'
import { retry } from '../src/retry.mjs'
test('one attempt', async () => {
  let calls = 0
  await assert.rejects(retry(async () => { calls++; throw new Error('x') }, { attempts: 1 }), /x/)
  assert.equal(calls, 1)
})
