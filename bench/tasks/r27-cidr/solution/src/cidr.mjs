export const partsOf = (ip) => ip.split('.')

function toNumber(ip) {
  const parts = partsOf(String(ip))
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) throw new TypeError(`not an IPv4 address: ${ip}`)
  return parts.reduce((sum, part) => sum * 256 + Number(part), 0)
}

export function inCidr(ip, cidr) {
  const match = /^([^/]+)\/(\d{1,2})$/.exec(String(cidr))
  if (!match || Number(match[2]) > 32) throw new TypeError(`not an IPv4 block: ${cidr}`)
  const size = 2 ** (32 - Number(match[2]))
  return Math.floor(toNumber(ip) / size) === Math.floor(toNumber(match[1]) / size)
}
