export function formatCents(cents) {
  return `$${(cents / 100).toFixed(2)}`
}
export function sum(prices) {
  return prices.reduce((a, b) => a + b, 0)
}
export function total(prices) {
  return formatCents(Math.round(sum(prices) * 100))
}
