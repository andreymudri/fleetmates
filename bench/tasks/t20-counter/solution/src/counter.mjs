// Counts in a slow key-value store that has only async get(key) and set(key, value). Increments of one counter may be started
// at the same time and none may be lost. increment resolves to the new count. A missing key counts as 0. When the store
// fails, that increment rejects and later ones still work.
export class Counter {
  #tail = Promise.resolve()
  constructor(store) { this.store = store }
  increment(key) {
    const result = this.#tail.then(async () => {
      const next = ((await this.store.get(key)) ?? 0) + 1
      await this.store.set(key, next)
      return next
    })
    this.#tail = result.catch(() => {})
    return result
  }
}
