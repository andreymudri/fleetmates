import { test } from 'node:test'
import assert from 'node:assert/strict'
import { migrate } from '../src/migrate.mjs'
test('from 1', () => {
  const c = { host: 'db', port: 5432, tags: ' a, ,b ', debug: true }
  const copy = structuredClone(c)
  assert.deepEqual(migrate(c), { version: 3, address: 'db:5432', tags: ['a', 'b'], debug: true })
  assert.deepEqual(c, copy)
  assert.deepEqual(migrate({}), { version: 3, address: 'localhost:80', tags: [] })
  assert.deepEqual(migrate({ version: 1, host: 'h' }), { version: 3, address: 'h:80', tags: [] })
})
test('from 2 and 3', () => {
  assert.deepEqual(migrate({ version: 2, address: 'h:1', tags: 'x' }), { version: 3, address: 'h:1', tags: ['x'] })
  assert.deepEqual(migrate({ version: 3, address: 'h:1', tags: ['x,y'] }), { version: 3, address: 'h:1', tags: ['x,y'] })
})
test('unknown', () => { for (const version of [0, 4, '9']) assert.throws(() => migrate({ version }), String(version)) })
