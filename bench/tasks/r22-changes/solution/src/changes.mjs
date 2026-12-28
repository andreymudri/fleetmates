export const keysOf = (object) => Object.keys(object).sort()

export function changes(before, after) {
  return {
    added: keysOf(after).filter((key) => !Object.hasOwn(before, key)),
    removed: keysOf(before).filter((key) => !Object.hasOwn(after, key)),
    changed: keysOf(before).filter((key) => Object.hasOwn(after, key) && !Object.is(before[key], after[key])),
  }
}
