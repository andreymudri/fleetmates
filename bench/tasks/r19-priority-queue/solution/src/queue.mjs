export class PriorityQueue {
  #items = []
  get size() { return this.#items.length }
  push(value, priority) {
    let at = this.#items.length
    while (at > 0 && this.#items[at - 1].priority > priority) at--
    this.#items.splice(at, 0, { value, priority })
  }
  peek() { return this.#items[0]?.value }
  pop() { return this.#items.shift()?.value }
}
