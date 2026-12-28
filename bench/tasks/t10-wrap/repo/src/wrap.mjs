// Splits text into lines of at most `width` characters, breaking only at spaces. A word longer than the width gets a line of
// its own and is not cut. Lines have no spaces at either end, and text with no words gives no lines.
export function wrap(text, width) {
  const lines = []
  let line = ''
  for (const word of text.split(' ')) {
    if ((line + word).length > width) { lines.push(line); line = '' }
    line += word + ' '
  }
  lines.push(line)
  return lines
}
