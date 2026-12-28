# Answer a request that needs you

A session in deckd stops on a permission prompt. The user answers it from the Needs-you drawer, and the key reaches
that session's terminal. Tiers decide what each row allows.

## Reach it

`Alt U` from any page opens the drawer. Each request is `.drawer-row[data-request="<id>"]`. The same answers are on
the Home card, in the palette (`Alt K`) and in the Focus PromptBar.

## Drive it

1. Start a Safe and a Destructive prompt:

```js
const [safeSpec, destructiveSpec] = unblock.sessions.pty
keep.safe = await h.pty(safeSpec)
keep.destructive = await h.pty(destructiveSpec)
return [keep.safe.request.tier, keep.destructive.request.tier]
```

2. Open the drawer:

```js
await page.keyboard.press('Alt+KeyU')
for (const s of [keep.safe, keep.destructive]) await page.waitForSelector(`.drawer-row[data-request="${s.request.id}"]`)
await page.waitForTimeout(400)
assert.equal(await page.locator('.toast--needs').count(), 0, 'the drawer replaces the needs toasts')
assert.equal(await page.$eval('.drawer-footer', footer => {
  const box = footer.getBoundingClientRect()
  return [0.1, 0.5, 0.9].every(at => footer.contains(document.elementFromPoint(box.left + box.width * at, box.top + box.height / 2)))
}), true, 'nothing covers the shortcut help')
return page.$$eval('.drawer-row', rows => rows.map(row => row.innerText))
```

3. The Destructive row stays locked until its checkbox is ticked:

```js
const row = `.drawer-row[data-request="${keep.destructive.request.id}"]`
const focused = () => page.evaluate(() => document.activeElement?.closest('.drawer-row')?.dataset.request)
for (let i = 0; i < 5 && await focused() !== keep.destructive.request.id; i++) await page.keyboard.press('ArrowDown')
assert.equal(await focused(), keep.destructive.request.id)
await page.waitForFunction(at => document.querySelector(at)?.innerText.includes('I checked the 1 path that will be deleted'), row)
const allow = `${row} .answer-buttons .button--danger`
const colour = async () => { await page.waitForTimeout(400); return page.$eval(allow, button => getComputedStyle(button).backgroundColor) }
assert.equal(await page.isDisabled(allow), true)
const locked = await colour()
await page.keyboard.press('Alt+KeyA')
await page.waitForTimeout(300)
assert.deepEqual(h.inputs(keep.destructive.log), [])
await page.keyboard.press('Space')
assert.equal(await page.isDisabled(allow), false)
assert.notEqual(await colour(), locked, 'the locked button must not look ready')
await page.keyboard.press('Space')
```

4. Allow the Safe one once:

```js
await page.click(`.drawer-row[data-request="${keep.safe.request.id}"] .answer-buttons .button--primary`)
await until(() => h.row(keep.safe.request.id).state === 'answered', { message: 'the Safe request to be answered' })
assert.deepEqual(h.inputs(keep.safe.log), ['1'])
assert.equal(h.row(keep.destructive.request.id).state, 'open')
return JSON.parse(h.row(keep.safe.request.id).answer)
```

## Proof it works

- The fake claude's log holds exactly the key that was meant, once: `h.inputs(session.log)`. The button changing is not
  proof, because the deck can show an answer that never landed.
- `h.row(id).state` is `answered` and its `answer` says `via: browser`.
- The other prompt received nothing and is still `open`.

## Gotchas

- A needs toast hides while the drawer is open and comes back after it closes, if its request is still open.
- `h.pty` waits until the server has matched the request to the prompt on screen. Answering earlier is refused by design.
- The drawer opens with focus on the first row, usually a Safe one, and `Alt A` allows the focused row. Move focus on
  purpose before pressing it.
- Buttons fade between colours. A computed style read right after a change is the old one: wait about 400 ms.
- An answer that does not land shows its error only after a 3 second proof window. Script `did-not-land` plays that case.
