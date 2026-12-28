// A cache whose entries expire. An entry is valid for less than ttl milliseconds after it was set, and setting it again
// starts over. get returns undefined for a missing or expired key; any stored value, also 0, '' and null, is returned as it
// is. size counts only valid entries.
export class TtlCache {
  constructor(ttl, now = Date.now) { this.ttl = ttl; this.now = now; this.map = new Map() }
  set(key, value) {
    if (!this.map.has(key)) this.map.set(key, { value, at: this.now() })
    else this.map.get(key).value = value
  }
  get(key) {
    const entry = this.map.get(key)
    if (!entry || !entry.value || this.now() - entry.at > this.ttl) return undefined
    return entry.value
  }
  get size() { return this.map.size }
}
