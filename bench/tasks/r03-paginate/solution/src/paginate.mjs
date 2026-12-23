export function paginate(items, page, size) {
  if (page < 1 || size < 1) throw new RangeError('page and size start at 1')
  return items.slice((page - 1) * size, (page - 1) * size + size)
}
