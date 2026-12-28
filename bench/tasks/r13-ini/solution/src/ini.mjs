export const VERSION = 1

export function parseIni(text) {
  const out = {}
  let target = out
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    if (!line || line[0] === ';' || line[0] === '#') return
    const section = /^\[(.+)\]$/.exec(line)
    if (section) { target = out[section[1].trim()] ??= {}; return }
    const at = line.indexOf('=')
    if (at < 1) throw new Error(`line ${i + 1}: expected key = value`)
    target[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  })
  return out
}
