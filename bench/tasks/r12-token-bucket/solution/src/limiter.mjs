export function createLimiter({ capacity, refillPerSecond, now = Date.now }) {
  let tokens = capacity; let last = now()
  return {
    tryTake() {
      const t = now(); tokens = Math.min(capacity, tokens + ((t - last) / 1000) * refillPerSecond); last = t
      if (tokens >= 1) { tokens -= 1; return true }
      return false
    },
  }
}
