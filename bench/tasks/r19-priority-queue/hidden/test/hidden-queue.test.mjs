import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PriorityQueue } from '../src/queue.mjs'
test('order, ties and size', () => {
  const q = new PriorityQueue()
  for (const [v, p] of [['c', 5], ['a', 1], ['b', 1], ['z', -2], ['d', 5]]) q.push(v, p)
  assert.equal(q.size, 5)
  assert.equal(q.peek(), 'z')
  assert.deepEqual([q.pop(), q.pop(), q.pop(), q.pop(), q.pop()], ['z', 'a', 'b', 'c', 'd'])
  assert.deepEqual([q.size, q.pop(), q.peek()], [0, undefined, undefined])
})
test('ties survive pops in between', () => {
  const q = new PriorityQueue()
  for (let i = 0; i < 20; i++) q.push(i, 1)
  assert.equal(q.pop(), 0)
  q.push(20, 1)
  const out = []
  while (q.size) out.push(q.pop())
  assert.deepEqual(out, Array.from({ length: 20 }, (_, i) => i + 1))
})
