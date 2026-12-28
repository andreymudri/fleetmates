export function formatCents(cents) {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${sign}$${whole}.${String(abs % 100).padStart(2, '0')}`
}
export function sum(prices) {
  return prices.reduce((a, b) => a + b, 0)
}
export function total(prices) {
  return formatCents(Math.round(sum(prices) * 100))
}
