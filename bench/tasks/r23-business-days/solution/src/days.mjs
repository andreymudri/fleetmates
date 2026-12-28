export const isWeekend = (date) => [0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay())

export function addBusinessDays(date, n) {
  const day = new Date(date + 'T00:00:00Z')
  const step = Math.sign(n)
  for (let left = Math.abs(n); left > 0;) {
    day.setUTCDate(day.getUTCDate() + step)
    if (!isWeekend(day.toISOString().slice(0, 10))) left--
  }
  return day.toISOString().slice(0, 10)
}
