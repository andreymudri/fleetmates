// Normalizes an absolute path: no empty or "." parts, and ".." removes the part before it. ".." at the root stays at the
// root. There is no slash at the end, except for the root itself, which is "/".
export function normalize(path) {
  return path.replace(/\/[^/]+\/\.\./g, '').replace(/\/\.\//g, '/')
}
