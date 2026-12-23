import { test } from 'node:test'
import assert from 'node:assert/strict'
import { retry } from '../src/retry.mjs'
test('succeeds on the last allowed attempt', async () => {
  let calls = 0
  const v = await retry(async () => { calls++; if (calls < 3) throw new Error('no'); return 'ok' }, { attempts: 3 })
  assert.equal(v, 'ok'); assert.equal(calls, 3)
})
test('throws the last error after all attempts', async () => {
  let calls = 0
  await assert.rejects(retry(async () => { calls++; throw new Error(`e${calls}`) }, { attempts: 2 }), /e2/)
  assert.equal(calls, 2)
})
