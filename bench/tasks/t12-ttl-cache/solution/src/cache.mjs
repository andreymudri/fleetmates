// A cache whose entries expire. An entry is valid for less than ttl milliseconds after it was set, and setting it again
// starts over. get returns undefined for a missing or expired key; any stored value, also 0, '' and null, is returned as it
// is. size counts only valid entries.
export class TtlCache {
  constructor(ttl, now = Date.now) { this.ttl = ttl; this.now = now; this.map = new Map() }
  set(key, value) { this.map.set(key, { value, at: this.now() }) }
  #valid(entry) { return entry !== undefined && this.now() - entry.at < this.ttl }
  get(key) {
    const entry = this.map.get(key)
    return this.#valid(entry) ? entry.value : undefined
  }
  get size() { return [...this.map.values()].filter((entry) => this.#valid(entry)).length }
}
