import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { findChromium } from '../helpers/chromium.mjs'

const styles = new URL('../../web/src/styles/', import.meta.url)

// docs/deck/design/components.md, Button: a locked Destructive "Allow once" must not look ready to press.
test('a disabled danger button takes the disabled tokens and no pointer, also under the mouse', async t => {
  const executablePath = findChromium()
  assert.ok(executablePath, 'Chromium or Chrome is required for the button test')
  const css = (await Promise.all(['tokens.css', 'shell.css', 'terminal.css'].map(name => readFile(new URL(name, styles), 'utf8')))).join('\n')
  const browser = await chromium.launch({ executablePath, headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  // No transitions: a colour read halfway through one would hide a wrong end state.
  await page.setContent(`<style>${css}
    * { transition: none !important }
    .want { background: var(--component-button-danger-bg-disabled); color: var(--text-on-danger-disabled); cursor: not-allowed }</style>
    <button id="locked" class="button button--xs button--danger" disabled>Allow once</button>
    <button id="ready" class="button button--xs button--danger">Allow once</button>
    <span id="want" class="want"></span>`)
  const look = id => page.$eval(id, element => { const s = getComputedStyle(element); return [s.backgroundColor, s.color, s.cursor] })
  const want = await look('#want')
  assert.deepEqual(await look('#locked'), want)
  await page.hover('#locked', { force: true })
  assert.deepEqual(await look('#locked'), want, 'hover does not light it up')
  await page.mouse.move(0, 0)
  assert.notDeepEqual(await look('#ready'), want, 'the ready button keeps its own look')
})
