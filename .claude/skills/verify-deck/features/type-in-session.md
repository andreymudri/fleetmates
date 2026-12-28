# Type into a session

Focus mirrors a live terminal. What the user types in the browser reaches that session, and only that one.

## Reach it

Home card, the palette, or `/s/<session id>` directly. The terminal is `.terminal-view`, and it takes focus on open.

## Drive it

1. Start two sessions that echo their input:

```js
keep.typed = await h.wrapped('discord-audit')
keep.other = await h.wrapped('portfolio-site')
```

2. Open Focus on the first and wait for its terminal:

```js
const p = await open(`/s/${keep.typed.id}`)
await p.waitForSelector('.terminal-view .xterm-rows')
await p.waitForFunction(() => document.activeElement?.classList.contains('xterm-helper-textarea'))
return p.textContent('.focus-header')
```

3. Type a line:

```js
await page.keyboard.type('ls')
await page.keyboard.press('Enter')
await until(() => typedInto(keep.typed.log).includes('ls\r'), { message: 'ls and Enter to reach the session' })
await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent.includes('ls'))
```

4. Check the other session received nothing:

```js
assert.equal(typedInto(keep.other.log), '')
return page.textContent('.focus-header')
```

## Proof it works

- `typedInto(log)` of the session in Focus holds the text and the Enter (`\r`). The echo in the browser alone is not
  proof that the bytes reached the PTY.
- `typedInto(log)` of every other session is empty.
- The header says the browser typed last.

## Gotchas

- Focus resizes the PTY to the browser's size, and fake claude does not redraw. At 1920 x 1080 a prompt drawn for
  120 x 40 wraps and its request leaves the screen. The driver opens pages at 2560 x 1440 for this reason.
- The browser's terminal answers focus and device queries, and on some frames those bytes appear in the log too. Compare
  with `includes`, or strip them as `withoutReplies` does in `hub/test/e2e/control.spec.mjs`.
- Observed sessions (plain `claude`) have no terminal input at all. That is the design, not a defect.
