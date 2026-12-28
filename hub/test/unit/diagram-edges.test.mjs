import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { chromium } from 'playwright-core'
import { findChromium } from '../helpers/chromium.mjs'
import { NativeDiagram } from '../../web/src/components/FleetProgress.mjs'

// Three lanes of four: a to d, e to h, i to l.
const nodes = [...'abcdefghijkl'].map((id, at) => ({ id, label: id, state: 'queued', lane: Math.floor(at / 4) + 1 }))
const pairs = nodes.flatMap(from => nodes.filter(to => to.id !== from.id).map(to => [from.id, to.id]))

test('a dependency line touches only the two tasks it joins, and stays inside the drawing', async t => {
  const executablePath = findChromium()
  assert.ok(executablePath, 'Chromium or Chrome is required for the diagram test')
  const browser = await chromium.launch({ executablePath, headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const diagram = { v: 1, kind: 'architecture', nodes, edges: pairs.map(([from, to]) => ({ from, to, kind: 'depends' })) }
  await page.setContent(renderToStaticMarkup(createElement(NativeDiagram, { diagram })))
  const lines = await page.evaluate(() => {
    const svg = document.querySelector('svg')
    const boxes = [...svg.querySelectorAll('.fleet-node')].map(node => {
      const { e: x, f: y } = node.transform.baseVal.consolidate().matrix
      return { id: node.querySelector('text').textContent, x, y, right: x + 130, bottom: y + 44 }
    })
    return [...svg.querySelector('.fleet-diagram-edges').children].map(line => {
      const length = line.getTotalLength()
      const points = Array.from({ length: 401 }, (_, i) => line.getPointAtLength(length * i / 400))
      const at = point => boxes.filter(box => point.x >= box.x && point.x <= box.right && point.y >= box.y && point.y <= box.bottom).map(box => box.id)
      return {
        ends: [...at(points[0]), ...at(points.at(-1))].sort(),
        crossed: [...new Set(points.flatMap(point => boxes.filter(box => point.x > box.x + 0.5 && point.x < box.right - 0.5 && point.y > box.y && point.y < box.bottom).map(box => box.id)))],
        outside: points.some(point => point.x < 0 || point.y < 0 || point.x > svg.viewBox.baseVal.width || point.y > svg.viewBox.baseVal.height),
        fill: getComputedStyle(line).fill,
        d: line.outerHTML
      }
    })
  })
  assert.equal(lines.length, pairs.length)
  for (const [at, line] of lines.entries()) {
    const name = `${pairs[at].join(' to ')}: ${line.d}`
    assert.deepEqual(line.ends, [...pairs[at]].sort(), `joins its two tasks, ${name}`)
    assert.deepEqual(line.crossed, [], `crosses no task, ${name}`)
    assert.equal(line.outside, false, `stays inside, ${name}`)
    assert.equal(line.fill, 'none', name)
  }
  // From one task, the lines to its own lane do not lie on top of each other.
  const own = ['b', 'c', 'd'].map(to => lines[pairs.findIndex(pair => pair[0] === 'a' && pair[1] === to)].d)
  assert.equal(new Set(own.map(d => /C(\S+)/.exec(d)?.[1])).size, 3)
})
