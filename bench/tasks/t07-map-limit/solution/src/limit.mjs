// Runs fn over the items with at most `limit` calls in flight. Resolves to the results in the order of the items, and
// rejects with the first error. A free slot is used as soon as there is one.
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
