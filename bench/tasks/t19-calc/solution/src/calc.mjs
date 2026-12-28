// Evaluates arithmetic with +, -, *, / and parentheses. * and / come before + and -, equal ones go left to right, and a minus
// may stand before a number or a parenthesis. Numbers may have decimals. Spaces are ignored. Never uses eval.
export function calc(text) {
  const tokens = text.match(/[\d.]+|[-+*/()]/g)
  let at = 0
  const factor = () => {
    const token = tokens[at++]
    if (token === '-') return -factor()
    if (token !== '(') return Number(token)
    const value = sum()
    at++
    return value
  }
  const product = () => {
    let value = factor()
    while (tokens[at] === '*' || tokens[at] === '/') value = tokens[at++] === '*' ? value * factor() : value / factor()
    return value
  }
  const sum = () => {
    let value = product()
    while (tokens[at] === '+' || tokens[at] === '-') value = tokens[at++] === '+' ? value + product() : value - product()
    return value
  }
  return sum()
}
