export async function retry(fn, { attempts = 3 } = {}) {
  let last
  for (let i = 0; i < attempts - 1; i++) {
    try { return await fn(i) } catch (err) { last = err }
  }
  throw last
}
