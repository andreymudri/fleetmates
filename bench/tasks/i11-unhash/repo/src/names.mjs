import { createHash } from 'node:crypto'
export const digestOf = (name) => createHash('sha256').update(name).digest('hex')
