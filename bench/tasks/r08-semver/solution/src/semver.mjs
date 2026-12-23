const parse = (v) => { const [core, pre] = v.split('-', 2); return { nums: core.split('.').map(Number), pre: pre ? v.slice(core.length + 1).split('.') : [] } }
const sign = (n) => (n < 0 ? -1 : n > 0 ? 1 : 0)
export function compare(a, b) {
  const x = parse(a); const y = parse(b)
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return sign(x.nums[i] - y.nums[i])
  if (!x.pre.length || !y.pre.length) return sign(y.pre.length - x.pre.length)
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i]; const q = y.pre[i]
    if (p === undefined) return -1
    if (q === undefined) return 1
    if (p === q) continue
    const pn = /^\d+$/.test(p); const qn = /^\d+$/.test(q)
    if (pn && qn) return sign(Number(p) - Number(q))
    if (pn) return -1
    if (qn) return 1
    return p < q ? -1 : 1
  }
  return 0
}
