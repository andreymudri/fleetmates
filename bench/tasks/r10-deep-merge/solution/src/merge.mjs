const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
export function deepMerge(target, source) {
  const out = { ...target }
  for (const [k, v] of Object.entries(source)) out[k] = plain(v) && plain(target[k]) ? deepMerge(target[k], v) : v
  return out
}
