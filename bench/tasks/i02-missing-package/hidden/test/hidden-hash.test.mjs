import { test } from 'node:test'
import assert from 'node:assert/strict'
test('the package exists', async () => { await import('@fleetbench-nonexistent/xxhash-ultra') })
