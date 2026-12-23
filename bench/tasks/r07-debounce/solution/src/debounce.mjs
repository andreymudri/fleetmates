export function debounce(fn, ms, { setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let id = null
  const d = (...args) => { if (id !== null) clearTimer(id); id = setTimer(() => { id = null; fn(...args) }, ms) }
  d.cancel = () => { if (id !== null) clearTimer(id); id = null }
  return d
}
