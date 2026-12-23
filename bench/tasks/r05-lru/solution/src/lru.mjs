export class LRU {
  constructor(capacity) { this.capacity = capacity; this.map = new Map() }
  get size() { return this.map.size }
  get(key) {
    if (!this.map.has(key)) return undefined
    const v = this.map.get(key); this.map.delete(key); this.map.set(key, v); return v
  }
  set(key, value) {
    this.map.delete(key); this.map.set(key, value)
    while (this.map.size > this.capacity) this.map.delete(this.map.keys().next().value)
  }
}
