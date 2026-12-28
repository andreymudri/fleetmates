export const isPlainObject = (x) => x !== null && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype

export function flatten(object, prefix = '', out = {}) {
  for (const [key, value] of Object.entries(object)) {
    if (isPlainObject(value) && Object.keys(value).length > 0) flatten(value, `${prefix}${key}.`, out)
    else out[prefix + key] = value
  }
  return out
}

export function unflatten(object) {
  const out = {}
  for (const [path, value] of Object.entries(object)) {
    const keys = path.split('.')
    const last = keys.pop()
    let target = out
    for (const key of keys) target = target[key] ??= {}
    target[last] = value
  }
  return out
}
