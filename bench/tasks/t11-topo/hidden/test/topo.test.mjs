import { test } from 'node:test'
import assert from 'node:assert/strict'
import { order } from '../src/topo.mjs'
test('a chain', () => { assert.deepEqual(order({ c: ['b'], b: ['a'] }), ['a', 'b', 'c']) })
test('a shared need comes first', () => {
  const out = order({ app: ['ui', 'db'], ui: ['core'], db: ['core'], core: [] })
  for (const [a, b] of [['core', 'ui'], ['core', 'db'], ['ui', 'app'], ['db', 'app']]) assert.ok(out.indexOf(a) < out.indexOf(b), `${a} before ${b} in ${out}`)
})
test('a cycle is an error', () => { assert.throws(() => order({ a: ['b'], b: ['a'] }), /cycle/) })
