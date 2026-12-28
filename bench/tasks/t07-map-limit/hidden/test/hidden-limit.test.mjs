import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapLimit } from '../src/limit.mjs'
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
test('uses a free slot at once', async () => {
  const started = []
  let release
  const slow = new Promise((resolve) => { release = resolve })
  const all = mapLimit(['slow', 'a', 'b', 'c'], 2, async (item) => { started.push(item); if (item === 'slow') await slow; else await pause(1); return item })
  for (let i = 0; i < 200 && started.length < 4; i++) await pause(10)
  const before = [...started]
  release()
  assert.deepEqual(before, ['slow', 'a', 'b', 'c'])
  assert.deepEqual(await all, ['slow', 'a', 'b', 'c'])
})
test('errors and no items', async () => {
  await assert.rejects(mapLimit([1, 2], 1, async () => { throw new Error('boom') }), /boom/)
  assert.deepEqual(await mapLimit([], 2, async (x) => x), [])
})
