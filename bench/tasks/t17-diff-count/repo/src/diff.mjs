// Counts the lines a diff would show between two texts: the smallest number of lines to remove from `before` and add to it so
// that it becomes `after`, keeping the order of the lines. Lines are separated by "\n".
export function diffCounts(before, after) {
  const a = new Set(before.split('\n'))
  const b = new Set(after.split('\n'))
  return { removed: [...a].filter((line) => !b.has(line)).length, added: [...b].filter((line) => !a.has(line)).length }
}
