import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapLimit } from '../src/limit.mjs'
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
test('keeps the order of the items', async () => {
  assert.deepEqual(await mapLimit([30, 5, 15], 3, async (ms) => { await wait(ms); return ms }), [30, 5, 15])
})
test('never runs more than the limit', async () => {
  let now = 0
  let most = 0
  await mapLimit([1, 2, 3, 4, 5, 6], 2, async () => { most = Math.max(most, ++now); await wait(5); now-- })
  assert.equal(most, 2)
})
