export const linearFind = (xs, target) => xs.findIndex((x) => x >= target)

export function lowerBound(xs, target) {
  let lo = 0
  let hi = xs.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (xs[mid] < target) lo = mid + 1
    else hi = mid
  }
  return lo
}
