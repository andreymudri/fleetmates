export function totalsByCategory(orders) {
  const totals = Object.create(null)
  for (const { category, amount } of orders) totals[category] = (totals[category] ?? 0) + amount
  return totals
}
