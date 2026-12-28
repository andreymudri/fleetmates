// Rounds a price from 0 up to the given number of decimals, half up, as the number is written: 1.005 to 2 decimals is 1.01.
export function roundTo(x, decimals) {
  return Number(`${Math.round(Number(`${x}e${decimals}`))}e-${decimals}`)
}
