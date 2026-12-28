import { request } from './client.mjs'

export function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--method') out.method = argv[++i]
    else if (argv[i] === '--timeout-ms') out.timeoutMs = Number(argv[++i])
    else if (argv[i] === '--timeout') throw new TypeError('--timeout is now --timeout-ms')
    else out.url = argv[i]
  }
  return out
}

export const requestFromArgs = (argv) => {
  const { url, ...options } = parseArgs(argv)
  return request(url, options)
}
