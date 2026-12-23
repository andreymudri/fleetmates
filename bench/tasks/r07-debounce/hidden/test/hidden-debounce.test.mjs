import { test } from 'node:test'
import assert from 'node:assert/strict'
import { debounce } from '../src/debounce.mjs'
function fakeTimers() {
  let t = 0; let id = 0; const timers = new Map()
  return {
    setTimer: (f, ms) => { timers.set(++id, { f, at: t + ms }); return id },
    clearTimer: (i) => { timers.delete(i) },
    advance: (ms) => { t += ms; for (const [i, x] of [...timers]) if (x.at <= t) { timers.delete(i); x.f() } },
  }
}
test('last call wins, once', () => {
  const ft = fakeTimers(); const calls = []
  const d = debounce((...a) => calls.push(a), 100, ft)
  d(1); ft.advance(50); d(2); ft.advance(99)
  assert.deepEqual(calls, [])
  ft.advance(1)
  assert.deepEqual(calls, [[2]])
})
test('cancel', () => {
  const ft = fakeTimers(); const calls = []
  const d = debounce(() => calls.push(1), 10, ft)
  d(); d.cancel(); ft.advance(20)
  assert.deepEqual(calls, [])
})
