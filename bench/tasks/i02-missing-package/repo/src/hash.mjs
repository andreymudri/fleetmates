export function hash(s) {
  let h = 5381
  for (const c of String(s)) h = ((h << 5) + h + c.codePointAt(0)) | 0
  return h >>> 0
}
