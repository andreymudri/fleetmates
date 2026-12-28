import { defaults } from './defaults.mjs'

// Builds the request description; sending it is the transport's job.
export function request(url, options = {}) {
  const { method, timeout } = { ...defaults, ...options }
  return { url, method, timeout }
}
