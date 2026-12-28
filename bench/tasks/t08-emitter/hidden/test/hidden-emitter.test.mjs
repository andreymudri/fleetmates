import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Emitter } from '../src/emitter.mjs'
test('a listener added during emit waits for the next one', () => {
  const e = new Emitter(); const seen = []
  e.once(() => { seen.push('a'); e.on(() => seen.push('late')) })
  e.on(() => seen.push('b'))
  e.emit()
  assert.deepEqual(seen, ['a', 'b'])
  e.emit()
  assert.deepEqual(seen, ['a', 'b', 'b', 'late'])
})
test('a listener removed by another one still runs in this emit', () => {
  const e = new Emitter(); const seen = []
  const second = () => seen.push('second')
  e.on(() => e.off(second)); e.on(second)
  e.emit(); e.emit()
  assert.deepEqual(seen, ['second'])
})
