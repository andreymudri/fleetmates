export const lengthOf = (pairs) => pairs.reduce((sum, [, count]) => sum + count, 0)

export function encode(text) {
  const pairs = []
  for (const character of text) {
    const last = pairs.at(-1)
    if (last && last[0] === character) last[1]++
    else pairs.push([character, 1])
  }
  return pairs
}

export const decode = (pairs) => pairs.map(([character, count]) => character.repeat(count)).join('')
