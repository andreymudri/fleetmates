import { test } from 'node:test'
import assert from 'node:assert/strict'
import { render } from '../src/template.mjs'
test('nested and spaced', () => { assert.equal(render('{{ user.city }}/{{a}}', { user: { city: 'Rio' }, a: 1 }), 'Rio/1') })
test('missing', () => { assert.equal(render('[{{a}}{{b.c.d}}{{e}}]', { b: {}, e: null }), '[]') })
test('falsy values stay', () => { assert.equal(render('{{a}} {{b}}', { a: 0, b: false }), '0 false') })
test('escapes values only', () => { assert.equal(render('<b>{{x}}</b>', { x: `<a href="1">&'` }), '<b>&lt;a href=&quot;1&quot;&gt;&amp;&#39;</b>') })
test('dollar signs in a value are literal', () => { assert.equal(render('{{x}}', { x: '$1 $$' }), '$1 $$') })
