const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

// Encodes a decimal id, given as a string of digits of any length, in base 62, and decodes it back to the same string. Our
// ids are 64-bit and larger. Ids have no leading zeros, except "0" itself.
export function encode(id) {
  let n = BigInt(id)
  if (n === 0n) return '0'
  let out = ''
  while (n > 0n) { out = DIGITS[Number(n % 62n)] + out; n /= 62n }
  return out
}
export function decode(text) {
  let n = 0n
  for (const c of text) n = n * 62n + BigInt(DIGITS.indexOf(c))
  return String(n)
}
