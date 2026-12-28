export const digitsOf = (text) => [...text].map(Number)

export function isValidCard(text) {
  const compact = text.replace(/[ -]/g, '')
  if (!/^[0-9]{13,19}$/.test(compact)) return false
  const sum = digitsOf(compact).reverse().reduce((total, digit, i) => {
    const value = i % 2 ? digit * 2 : digit
    return total + (value > 9 ? value - 9 : value)
  }, 0)
  return sum % 10 === 0
}
