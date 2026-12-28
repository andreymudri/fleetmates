// Merges [start, end] intervals that overlap or touch (one ends where another starts). Takes them in any order, returns new
// intervals sorted by start, and does not change its argument.
export function merge(intervals) {
  const out = []
  for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1]
    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else out.push([start, end])
  }
  return out
}
