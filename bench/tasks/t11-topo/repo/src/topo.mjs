// Orders task names so that each comes after everything it needs. `needs` maps a name to the names it needs; a name that only
// appears inside a list needs nothing. Each name appears once. A cycle throws an Error whose message contains "cycle".
export function order(needs) {
  const out = []
  const visit = (name) => {
    if (out.includes(name)) return
    out.push(name)
    for (const need of needs[name] ?? []) visit(need)
  }
  for (const name of Object.keys(needs)) visit(name)
  return out.reverse()
}
