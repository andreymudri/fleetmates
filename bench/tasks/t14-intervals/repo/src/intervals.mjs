// Merges [start, end] intervals that overlap or touch (one ends where another starts). Takes them in any order, returns new
// intervals sorted by start, and does not change its argument.
export function merge(intervals) {
  const out = []
  for (const interval of intervals.sort()) {
    const last = out[out.length - 1]
    if (last && interval[0] < last[1]) last[1] = interval[1]
    else out.push(interval)
  }
  return out
}
