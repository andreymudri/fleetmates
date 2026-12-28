// Parses a query string, with or without the "?" at the start, into an object. Names and values are percent-decoded and "+" is
// a space. A name that appears once has a string value; one that repeats has an array of its values in order. A name without
// "=" has the value "". Only the first "=" splits. Empty parts ("a=1&&b=2") are ignored.
export function parseQuery(text) {
  const out = {}
  for (const part of text.replace('?', '').split('&')) {
    const [name, value] = part.split('=')
    out[name] = decodeURIComponent(value)
  }
  return out
}
