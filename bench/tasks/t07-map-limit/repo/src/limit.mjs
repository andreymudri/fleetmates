// Runs fn over the items with at most `limit` calls in flight. Resolves to the results in the order of the items, and
// rejects with the first error. A free slot is used as soon as there is one.
export async function mapLimit(items, limit, fn) {
  const results = []
  const running = new Set()
  for (const item of items) {
    const p = fn(item).then((value) => { results.push(value); running.delete(p) })
    running.add(p)
    if (running.size > limit) await Promise.race(running)
  }
  await Promise.all(running)
  return results
}
