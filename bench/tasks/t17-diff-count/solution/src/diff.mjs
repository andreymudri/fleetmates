// Counts the lines a diff would show between two texts: the smallest number of lines to remove from `before` and add to it so
// that it becomes `after`, keeping the order of the lines. Lines are separated by "\n".
export function diffCounts(before, after) {
  const a = before.split('\n')
  const b = after.split('\n')
  let row = new Array(b.length + 1).fill(0)
  for (const line of a) {
    const next = [0]
    for (let j = 0; j < b.length; j++) next.push(line === b[j] ? row[j] + 1 : Math.max(row[j + 1], next[j]))
    row = next
  }
  const common = row[b.length]
  return { removed: a.length - common, added: b.length - common }
}
