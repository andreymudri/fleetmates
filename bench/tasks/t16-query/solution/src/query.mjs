// Parses a query string, with or without the "?" at the start, into an object. Names and values are percent-decoded and "+" is
// a space. A name that appears once has a string value; one that repeats has an array of its values in order. A name without
// "=" has the value "". Only the first "=" splits. Empty parts ("a=1&&b=2") are ignored.
export function parseQuery(text) {
  const out = {}
  const plain = (raw) => decodeURIComponent(raw.replaceAll('+', ' '))
  for (const part of text.replace(/^\?/, '').split('&')) {
    if (!part) continue
    const at = part.indexOf('=')
    const name = plain(at < 0 ? part : part.slice(0, at))
    const value = at < 0 ? '' : plain(part.slice(at + 1))
    if (!Object.hasOwn(out, name)) out[name] = value
    else out[name] = [out[name], value].flat()
  }
  return out
}
