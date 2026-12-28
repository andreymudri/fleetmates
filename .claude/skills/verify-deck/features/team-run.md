# Follow a team run

The Team run page shows a fleetmates run: phases, gates, tasks, each teammate's steps, and which of them need you.

## Reach it

The team card on Home, or `/runs/<repo>/<run id>`. The harness has one run, `control.team`.

## Drive it

1. Feed the run's lead session and its two requests:

```js
keep.lead = await h.teamLead()
await until(async () => (await h.api('/api/runs')).data.runs.find(run => run.runId === control.team.runId)?.leadSessionId === keep.lead, { message: 'the run to name its lead' })
```

2. Open the run and compare phases and tasks with the fixture:

```js
const p = await open(`/runs/${control.team.repo}/${control.team.runId}`)
await p.waitForSelector('.team-task')
assert.deepEqual(await p.$$eval('.team-phase', rows => rows.map(row => row.className.replace('team-phase team-phase--', ''))), ['done', 'active', 'pending', 'pending'])
const rows = await p.$$eval('.team-task', items => items.map(item => [item.dataset.task, item.querySelector('.team-task-state')?.textContent.trim()]))
for (const row of control.team.expect.rows) assert.ok(rows.some(([id, state]) => id === row[0] && state === row[1]), `${row} in ${JSON.stringify(rows)}`)
return p.textContent('.team-header .status-pill')
```

3. Review opens the drawer on this run's requests only:

```js
await page.click('.team-actions .button--amber')
await page.waitForSelector('.drawer')
const wanted = h.deck.store.all('SELECT id FROM requests WHERE session_id = ? AND state = ?', keep.lead, 'open').map(row => row.id).sort()
assert.equal(wanted.length, 2)
assert.deepEqual((await page.$$eval('.drawer-row', rows => rows.map(row => row.dataset.request))).sort(), wanted)
await page.keyboard.press('Escape')
await page.waitForSelector('.drawer', { state: 'detached' })
```

4. A new tool step appears in its teammate's panel without a reload:

```js
const hook = control.team.teammateHook
await h.observe({ sessionId: control.team.lead.sessionId, cwd: h.team.worktrees[hook.taskId] }, [{ e: 'PreToolUse', tool_name: hook.tool_name, tool_input: { pattern: 'exitCode' } }])
await page.waitForFunction(id => document.querySelector(`#team-crew-${id} .team-crew-lines`)?.textContent.includes('Grep'), hook.taskId, { timeout: 5000 })
```

## Proof it works

- Phases, gates and task states equal `control.team.expect`. The active phase is 2 although `status.json` says 1,
  because the page derives it from git.
- The drawer holds the run's open requests from the database, and nothing else.
- The new step shows only in the panel of the teammate that made it.

## Gotchas

- The page is read-only. A missing button for changing a run is the design.
- Teammates have no terminal. Their steps come from hooks fired in their worktree, so `cwd` decides the panel.
- The server reads run files through a watcher with a 60 second poll behind it. A change to `status.json` that takes
  close to a minute to show means the watcher is broken, even though the page ends up correct.
