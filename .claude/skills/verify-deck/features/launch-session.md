# Launch a session

The user picks a repo, types a task, and the deck starts `claude` there and types the task once its input box is ready.

## Reach it

`Alt N` or "Launch a ship" on Home, or `/new` directly. The repo box is `#new-session-repo`, the task is
`#new-session-task`.

## Drive it

1. Give the next launch its script and open the form:

```js
keep.launch = control.sessions.launched[0]
await h.setLaunchScript(keep.launch.script)
const p = await open('/new', { init: launchSize })
await p.waitForSelector('#new-session-repo')
```

2. Pick the repo and type the task:

```js
await page.fill('#new-session-repo', keep.launch.repo)
await page.keyboard.press('Enter')
await page.waitForFunction(() => document.activeElement?.id === 'new-session-task')
await page.fill('#new-session-task', keep.launch.task)
assert.equal(await page.isEnabled('.launch-submit'), true)
```

3. Launch and land in Focus:

```js
await page.keyboard.press('Alt+Enter')
await page.waitForFunction(() => /^\/s\/[^/]+$/.test(location.pathname))
keep.launchedId = decodeURIComponent(new URL(page.url()).pathname.split('/').pop())
await page.waitForSelector('.terminal-view .xterm-rows')
assert.equal(h.session(keep.launchedId).origin, 'launched')
```

4. The task reaches claude once, as one paste and Enter:

```js
const paste = `\u001b[200~${keep.launch.task}\u001b[201~`
await until(() => typedInto(h.launchLog).includes(`${paste}\r`), { timeout: 20_000, message: 'the task to be typed' })
await until(() => h.session(keep.launchedId).state === 'idle', { timeout: 20_000, message: 'the session to finish its turn' })
assert.equal(typedInto(h.launchLog).split(paste).length - 1, 1)
```

## Proof it works

- `h.launchLog` holds the task exactly once, between paste markers and followed by Enter.
- The session row has origin `launched` and goes through its turn to `idle`.
- The page is on `/s/<id>` of that session, and the dialog is closed.

## Gotchas

- Open `/new` with `{ init: launchSize }`. Without it the browser resizes the PTY, the captured idle frame wraps, and the
  deck never sees the input box, so the task is never typed. Real Claude Code redraws; the fake does not.
- `h.setLaunchScript` applies to launches after it. Every launch writes to the same `h.launchLog`.
- A second plain session in a busy repo shows a warning and still launches.
