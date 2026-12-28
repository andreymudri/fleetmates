export async function groupBySlow(items, keyOf) {
  const groups = {}
  for (const item of items) (groups[await keyOf(item)] ??= []).push(item)
  return groups
}
