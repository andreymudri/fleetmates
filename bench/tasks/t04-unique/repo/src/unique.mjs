export function unique(xs, key = (x) => x) {
  const seen = new Map()
  for (const x of xs) seen.set(key(x), x)
  return [...seen.values()].sort()
}
