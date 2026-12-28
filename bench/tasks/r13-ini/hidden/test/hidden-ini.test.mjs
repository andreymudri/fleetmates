import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseIni } from '../src/ini.mjs'
test('sections and values', () => {
  assert.deepEqual(parseIni('a = 1\n[db]\nhost=x\nurl = p?a=b\n'), { a: '1', db: { host: 'x', url: 'p?a=b' } })
})
test('comments, blanks and CRLF', () => { assert.deepEqual(parseIni('; c\r\n\r\n  # d\r\nk = v\r\n'), { k: 'v' }) })
test('a bad line names its number', () => { assert.throws(() => parseIni('a = 1\n\nnonsense'), /3/) })
