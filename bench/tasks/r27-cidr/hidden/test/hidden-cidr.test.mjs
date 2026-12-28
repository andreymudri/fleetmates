import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inCidr } from '../src/cidr.mjs'
test('membership', () => {
  assert.equal(inCidr('10.1.2.3', '10.0.0.0/8'), true)
  assert.equal(inCidr('11.0.0.0', '10.0.0.0/8'), false)
  assert.equal(inCidr('192.168.1.200', '192.168.1.130/25'), true)
  assert.equal(inCidr('192.168.1.100', '192.168.1.130/25'), false)
})
test('the ends of the range', () => {
  assert.equal(inCidr('255.255.255.255', '0.0.0.0/0'), true)
  assert.equal(inCidr('200.0.0.1', '200.0.0.1/32'), true)
  assert.equal(inCidr('200.0.0.2', '200.0.0.1/32'), false)
})
test('malformed', () => {
  for (const [ip, c] of [['1.2.3', '1.2.3.0/24'], ['1.2.3.256', '1.2.3.0/24'], ['1.2.3.x', '1.2.3.0/24'], ['1.2.3.4', '1.2.3.0'], ['1.2.3.4', '1.2.3.0/33'], ['1.2.3.4', '1.2.3/24']]) assert.throws(() => inCidr(ip, c), TypeError, `${ip} ${c}`)
})
