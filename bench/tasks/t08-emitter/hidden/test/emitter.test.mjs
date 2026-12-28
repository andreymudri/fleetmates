import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Emitter } from '../src/emitter.mjs'
test('calls listeners in order', () => {
  const e = new Emitter(); const seen = []
  e.on((x) => seen.push('a' + x)); e.on((x) => seen.push('b' + x)); e.emit(1)
  assert.deepEqual(seen, ['a1', 'b1'])
})
test('a listener can remove itself while it runs', () => {
  const e = new Emitter(); const seen = []
  const first = () => { seen.push('first'); e.off(first) }
  e.on(first); e.on(() => seen.push('second')); e.emit()
  assert.deepEqual(seen, ['first', 'second'])
})
test('off removes a listener added by once', () => {
  const e = new Emitter(); let calls = 0
  const fn = () => { calls++ }
  e.once(fn); e.off(fn); e.emit()
  assert.equal(calls, 0)
})
