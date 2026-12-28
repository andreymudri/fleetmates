// Matches a whole path against a pattern. "*" is any run of characters without a slash, also an empty one. "**" is any run of
// characters, slashes included. "?" is one character that is not a slash. Every other character stands for itself.
export function matches(pattern, path) {
  return new RegExp(pattern.replace(/\*/g, '.*').replace(/\?/g, '.')).test(path)
}
