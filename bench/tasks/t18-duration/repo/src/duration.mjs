// Formats milliseconds as hours, minutes and seconds, such as "1h 2m 3s". The time is first rounded to the nearest second.
// Leading units that are zero are left out, the ones after the first are kept: 3600000 is "1h 0m 0s" and 0 is "0s".
export function formatDuration(ms) {
  const h = Math.floor(ms / 3600000)
  const m = Math.floor((ms % 3600000) / 60000)
  const s = Math.round((ms % 60000) / 1000)
  return [h && `${h}h`, m && `${m}m`, s && `${s}s`].filter(Boolean).join(' ')
}
