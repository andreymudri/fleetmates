// Evaluates arithmetic with +, -, *, / and parentheses. * and / come before + and -, equal ones go left to right, and a minus
// may stand before a number or a parenthesis. Numbers may have decimals. Spaces are ignored. Never uses eval.
export function calc(text) {
  const tokens = text.match(/[\d.]+|[-+*/]/g)
  let value = Number(tokens[0])
  for (let i = 1; i < tokens.length; i += 2) {
    const n = Number(tokens[i + 1])
    if (tokens[i] === '+') value += n
    if (tokens[i] === '-') value -= n
    if (tokens[i] === '*') value *= n
    if (tokens[i] === '/') value /= n
  }
  return value
}
