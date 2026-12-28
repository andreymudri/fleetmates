import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { SECTIONS, featureSteps, sectionsOf } from '../../../.claude/skills/verify-deck/features.mjs'

// The feature map of the verify-deck skill (issue 110). The recipes themselves run in a browser, through the skill.
const skill = new URL('../../../.claude/skills/verify-deck/', import.meta.url)
const files = (await readdir(new URL('features/', skill))).sort()
const read = name => readFile(new URL(`features/${name}`, skill), 'utf8')
const AsyncFunction = (async () => {}).constructor

test('featureSteps takes the js blocks of "Drive it" only, each labelled by the line before it', () => {
  const markdown = '# F\n\n## Reach it\n\n```js\nno()\n```\n\n## Drive it\n\n1. Open it:\n\n```js\na()\nb()\n```\n\nThen close it.\n\n```js\nc()\n```\n\n## Gotchas\n\n```js\nno()\n```\n'
  const steps = [{ label: 'Open it', code: 'a()\nb()\n' }, { label: 'Then close it', code: 'c()\n' }]
  assert.deepEqual(featureSteps(markdown), steps)
  assert.deepEqual(featureSteps(markdown.replaceAll('\n', '\r\n')), steps, 'a CRLF checkout reads the same')
})

test('the SKILL.md map lists every feature file and no other', async () => {
  const listed = [...(await readFile(new URL('SKILL.md', skill), 'utf8')).matchAll(/^\|.*`features\/([\w-]+\.md)` \|$/gm)].map(match => match[1])
  assert.deepEqual(listed.sort(), files)
})

test('every feature file has the four sections and a recipe whose steps are labelled and parse', async () => {
  // The names deck.mjs passes to a step: declaring one of them again is a syntax error only when the step runs.
  const names = /const names = \[(.*)\]/.exec(await readFile(new URL('deck.mjs', skill), 'utf8'))[1].match(/\w+/g)
  for (const file of files) {
    const markdown = await read(file)
    assert.deepEqual(sectionsOf(markdown), SECTIONS, file)
    const steps = featureSteps(markdown)
    assert.ok(steps.length > 0, `${file} has a recipe`)
    for (const { label, code } of steps) {
      assert.ok(label && !label.startsWith('```') && !label.startsWith('##'), `${file}: a step has no label`)
      assert.doesNotThrow(() => new AsyncFunction(...names, `'use strict'\n${code}`), `${file}: ${label}`)
    }
  }
})
