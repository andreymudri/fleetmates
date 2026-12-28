export const KB = 1024
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

export function formatBytes(n) {
  let unit = 0
  let value = n
  while (value >= KB && unit < UNITS.length - 1) { value /= KB; unit++ }
  let rounded = Math.round(value * 10) / 10
  if (rounded >= KB && unit < UNITS.length - 1) { rounded = 1; unit++ }
  return `${rounded} ${UNITS[unit]}`
}
