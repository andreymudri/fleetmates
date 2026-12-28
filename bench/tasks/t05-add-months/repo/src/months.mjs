// Adds n months (n may be negative) to a YYYY-MM-DD date. When the target month is shorter, the result is its last day.
export function addMonths(date, n) {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 10)
}
