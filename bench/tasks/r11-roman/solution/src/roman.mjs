const MAP = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]
export function toRoman(n) {
  if (!Number.isInteger(n) || n < 1 || n > 3999) throw new RangeError('1 to 3999')
  let s = ''
  for (const [v, r] of MAP) while (n >= v) { s += r; n -= v }
  return s
}
export function fromRoman(s) {
  let n = 0; let rest = String(s)
  for (const [v, r] of MAP) while (rest.startsWith(r)) { n += v; rest = rest.slice(r.length) }
  if (rest || n < 1 || toRoman(n) !== s) throw new Error(`not a roman numeral: ${s}`)
  return n
}
