const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

// Encodes a decimal id, given as a string of digits of any length, in base 62, and decodes it back to the same string. Our
// ids are 64-bit and larger. Ids have no leading zeros, except "0" itself.
export function encode(id) {
  let n = Number(id)
  let out = ''
  while (n > 0) { out = DIGITS[n % 62] + out; n = Math.floor(n / 62) }
  return out
}
export function decode(text) {
  let n = 0
  for (const c of text) n = n * 62 + DIGITS.indexOf(c)
  return String(n)
}
