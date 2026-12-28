export const split = (pointer) => pointer.split('/')

export function resolve(document, pointer) {
  if (pointer === '') return document
  if (pointer[0] !== '/') throw new Error(`a pointer starts with /: ${pointer}`)
  let value = document
  for (const part of split(pointer).slice(1)) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~')
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined
    value = value[key]
  }
  return value
}
