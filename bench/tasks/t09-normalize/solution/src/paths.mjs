// Normalizes an absolute path: no empty or "." parts, and ".." removes the part before it. ".." at the root stays at the
// root. There is no slash at the end, except for the root itself, which is "/".
export function normalize(path) {
  const out = []
  for (const part of path.split('/')) {
    if (part === '..') out.pop()
    else if (part !== '' && part !== '.') out.push(part)
  }
  return '/' + out.join('/')
}
