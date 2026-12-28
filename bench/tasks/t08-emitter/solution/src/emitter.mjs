// emit calls every listener that was registered when it was called, in order. Changes made by a listener count from the
// next emit on. once(fn) registers a listener that runs a single time. off(fn) removes a listener, also one added by once.
export class Emitter {
  listeners = []
  on(fn) { this.listeners.push(fn) }
  once(fn) {
    const wrapper = (...args) => { this.off(wrapper); fn(...args) }
    wrapper.original = fn
    this.on(wrapper)
  }
  off(fn) {
    const i = this.listeners.findIndex((each) => each === fn || each.original === fn)
    if (i >= 0) this.listeners.splice(i, 1)
  }
  emit(...args) { for (const fn of [...this.listeners]) fn(...args) }
}
