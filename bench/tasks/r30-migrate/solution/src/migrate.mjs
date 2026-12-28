export const LATEST = 3

const steps = {
  1: ({ host = 'localhost', port = 80, ...rest }) => ({ ...rest, address: `${host}:${port}`, version: 2 }),
  2: ({ tags = '', ...rest }) => ({ ...rest, tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean), version: 3 }),
}

export function migrate(config) {
  let current = { ...config, version: config.version ?? 1 }
  while (current.version !== LATEST) {
    const step = Object.hasOwn(steps, current.version) ? steps[current.version] : null
    if (!step) throw new Error(`unknown config version ${current.version}`)
    current = step(current)
  }
  return current
}
