// Orders task names so that each comes after everything it needs. `needs` maps a name to the names it needs; a name that only
// appears inside a list needs nothing. Each name appears once. A cycle throws an Error whose message contains "cycle".
export function order(needs) {
  const out = []
  const open = new Set()
  const visit = (name) => {
    if (out.includes(name)) return
    if (open.has(name)) throw new Error(`cycle at ${name}`)
    open.add(name)
    for (const need of needs[name] ?? []) visit(need)
    out.push(name)
  }
  for (const name of Object.keys(needs)) visit(name)
  return out
}
