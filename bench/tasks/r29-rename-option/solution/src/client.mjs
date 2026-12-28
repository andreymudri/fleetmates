import { defaults } from './defaults.mjs'

// Builds the request description; sending it is the transport's job.
export function request(url, options = {}) {
  if ('timeout' in options) throw new TypeError('the timeout option is now timeoutMs, in milliseconds')
  const { method, timeoutMs } = { ...defaults, ...options }
  return { url, method, timeoutMs }
}
