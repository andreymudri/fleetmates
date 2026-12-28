// Splits text into lines of at most `width` characters, breaking only at spaces. A word longer than the width gets a line of
// its own and is not cut. Lines have no spaces at either end, and text with no words gives no lines.
export function wrap(text, width) {
  const lines = []
  for (const word of text.split(' ').filter(Boolean)) {
    const last = lines.at(-1)
    if (last !== undefined && last.length + 1 + word.length <= width) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  return lines
}
