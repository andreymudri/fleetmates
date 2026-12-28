// Formats milliseconds as hours, minutes and seconds, such as "1h 2m 3s". The time is first rounded to the nearest second.
// Leading units that are zero are left out, the ones after the first are kept: 3600000 is "1h 0m 0s" and 0 is "0s".
export function formatDuration(ms) {
  const total = Math.round(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h) return `${h}h ${m}m ${s}s`
  return m ? `${m}m ${s}s` : `${s}s`
}
