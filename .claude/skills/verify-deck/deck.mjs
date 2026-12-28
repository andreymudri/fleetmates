#!/usr/bin/env node
// Drives the real deck for an agent, one step at a time, and keeps the evidence. See SKILL.md.
//
//   deck.mjs start [--out <dir>]        start a deck, deckd and browser in the background; wait until ready
//   deck.mjs step "<label>" [js]        run one step (js from the argument, or from stdin)
//   deck.mjs recipe <feature>           run the js blocks of features/<feature>.md as steps
//   deck.mjs status                     what is running and where its evidence goes
//   deck.mjs stop                       close everything, look for leftovers, finish the manifest
//
// The deck is the control harness of hub/test/e2e: real server and deckd, a temporary HOME, fake claude. It never
// starts a real Claude session and never reads the real ~/.claude.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { featureSteps } from './features.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../../..')
// One deck at a time per checkout; the key keeps two checkouts apart. Not os.tmpdir(): the deck runs with its own.
const stateFile = path.join('/tmp', `deck-verify-${Buffer.from(root).toString('hex').slice(-24)}.json`)
const IDLE_MS = 30 * 60_000
const fail = message => { console.error(message); process.exit(2) }
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { return null } }

/** The commit under test. The evidence names one commit, so uncommitted changes to what runs are refused. */
function testedCommit() {
  if (process.env.DECK_VERIFY_COMMIT) return process.env.DECK_VERIFY_COMMIT
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const dirty = git('status', '--porcelain', '--', 'hub', 'scripts', '.claude/skills/verify-deck')
  if (dirty) fail(`Commit first: the evidence must name the commit it tested.\n${dirty}`)
  return git('rev-parse', 'HEAD')
}

/** Processes whose command line names `dir`, a directory only this run uses. */
function processesNaming(dir) {
  return execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).split('\n').map(line => line.trim())
    .filter(line => line.includes(dir) && Number(line.split(' ')[0]) !== process.pid)
}

function request(state, route, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: state.socket, path: route, method: 'POST' }, res => {
      let text = ''
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve(JSON.parse(text)))
    })
    req.on('error', reject)
    req.end(JSON.stringify(body ?? {}))
  })
}

async function start(argv) {
  if (process.platform === 'win32') fail('The harness needs a POSIX system. On Windows use container.sh.')
  const old = readState()
  if (old) {
    const alive = await request(old, '/status').catch(() => null)
    if (alive) fail(`A deck is already running (evidence: ${old.out}). Run stop first.`)
    fs.rmSync(stateFile, { force: true })
  }
  const commit = testedCommit()
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, 'Z')
  const at = argv.indexOf('--out')
  const out = path.resolve(at >= 0 ? argv[at + 1] : path.join(root, '.deck-verify', `${stamp}-${commit.slice(0, 8)}`))
  fs.mkdirSync(out, { recursive: true })
  const tmp = fs.mkdtempSync('/tmp/dv-') // short: Unix socket paths are limited to about 108 bytes
  const logFile = path.join(out, 'deck.log')
  const log = fs.openSync(logFile, 'a')
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve', out, commit, tmp],
    { detached: true, stdio: ['ignore', log, log], env: { ...process.env, TMPDIR: tmp } })
  let exited = false
  child.on('exit', () => { exited = true })
  const deadline = Date.now() + 90_000
  while (!exited && Date.now() < deadline) {
    const state = readState()
    if (state?.pid === child.pid) {
      child.unref()
      console.log(`ready\ncommit   ${commit}`)
      if (at < 0) console.log(`evidence ${out}`)
      return
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  if (!exited) process.kill(child.pid, 'SIGTERM')
  fail(`The deck did not start. ${logFile}:\n${fs.readFileSync(logFile, 'utf8').slice(-3000)}`)
}

async function serve(out, commit, tmp) {
  const e2e = name => import(pathToFileURL(path.join(root, 'hub/test/e2e', name)).href)
  const observe = await e2e('observe.spec.mjs')
  const controlSpec = await e2e('control.spec.mjs')
  const unblockSpec = await e2e('unblock.spec.mjs')
  const { default: assert } = await import('node:assert/strict')
  const manifest = { commit, startedAt: new Date().toISOString(), endedAt: null, browser: null, steps: 0, failed: 0, pageErrors: [], leftovers: null }
  const save = () => fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  save()
  const phase = text => console.log(`${new Date().toISOString()} ${text}`)
  phase('building the web app')
  const web = await observe.buildWeb()
  phase('starting the browser and the deck')
  const browser = await observe.launchBrowser()
  manifest.browser = browser.version()
  const h = await unblockSpec.startUnblock(null, { web: web.dir, team: true })
  let page = null
  const pages = []
  // Focus resizes the PTY to the browser's size and the fake does not redraw, so the page is wide (see features/).
  const open = async (route = '/', options = {}) => {
    page = await observe.openDeck(browser, h, route, { viewport: { width: 2560, height: 1440 }, ...options })
    page.setDefaultTimeout(10_000)
    pages.push(page)
    return page
  }
  await open('/')

  const kept = {}
  const names = ['h', 'page', 'open', 'keep', 'assert', 'until', 'card', 'control', 'unblock', 'logEntries', 'typedInto', 'launchSize']
  const AsyncFunction = (async () => {}).constructor
  async function step(label, code) {
    const n = ++manifest.steps
    const entry = { n, label, code, ok: true, startedAt: new Date().toISOString() }
    const began = Date.now()
    const seen = pages.reduce((sum, p) => sum + p.errors.length, 0)
    try {
      const values = [h, page, open, kept, assert, observe.until, observe.card, controlSpec.control, unblockSpec.unblock, controlSpec.logEntries, controlSpec.typedInto, launchSize]
      let timer
      const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Error('the step took more than 60 s')), 60_000) })
      const result = await Promise.race([new AsyncFunction(...names, code)(...values), late]).finally(() => clearTimeout(timer))
      if (result !== undefined) entry.result = result
    } catch (error) {
      entry.ok = false
      entry.error = String(error?.message ?? error)
    }
    const errors = pages.flatMap(p => p.errors)
    if (errors.length > seen) {
      entry.ok = false
      entry.pageErrors = errors.slice(seen)
    }
    entry.ms = Date.now() - began
    entry.url = page.url().replace(/#.*/, '')
    entry.screenshot = `${String(n).padStart(2, '0')}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50)}.png`
    await page.screenshot({ path: path.join(out, entry.screenshot) }).catch(error => { entry.screenshot = null; entry.screenshotError = error.message })
    if (!entry.ok) manifest.failed++
    manifest.pageErrors = errors
    let line
    try { line = JSON.stringify(entry) } catch { entry.result = String(entry.result); line = JSON.stringify(entry) }
    fs.appendFileSync(path.join(out, 'steps.jsonl'), line + '\n')
    save()
    return JSON.parse(line)
  }

  let closing = null
  const close = () => closing ??= (async () => {
    const problems = []
    const attempt = async (what, fn) => { try { await fn() } catch (error) { problems.push(`${what}: ${error.message}`) } }
    await attempt('deck', () => h.close())
    await attempt('browser', () => browser.close())
    await attempt('web build', () => web.cleanup())
    // Everything this run started names its private temp directory. What is still there after a grace period leaked.
    let left = processesNaming(tmp)
    for (let i = 0; left.length && i < 20; i++) {
      await new Promise(resolve => setTimeout(resolve, 100))
      left = processesNaming(tmp)
    }
    for (const line of left) { try { process.kill(Number(line.split(' ')[0]), 'SIGKILL') } catch {} }
    Object.assign(manifest, { endedAt: new Date().toISOString(), leftovers: left.map(line => line.replaceAll(tmp, '<tmp>')), ...(problems.length ? { closeProblems: problems } : {}) })
    save()
    fs.rmSync(stateFile, { force: true })
    fs.rmSync(tmp, { recursive: true, force: true })
    return manifest
  })()

  let idle
  const touch = () => { clearTimeout(idle); idle = setTimeout(() => close().finally(() => process.exit(0)), IDLE_MS) }
  let queue = Promise.resolve()
  const socket = path.join(tmp, 'drive.sock')
  const server = http.createServer((req, res) => {
    let text = ''
    req.on('data', chunk => { text += chunk })
    req.on('end', () => {
      touch()
      const body = JSON.parse(text || '{}')
      queue = queue.then(async () => {
        const answer = req.url === '/step' ? await step(body.label, body.code) : req.url === '/stop' ? await close() : { out, commit, steps: manifest.steps, failed: manifest.failed }
        res.end(JSON.stringify(answer), () => { if (req.url === '/stop') process.exit(0) })
      })
    })
  })
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => close().finally(() => process.exit(1)))
  server.listen(socket, () => {
    fs.chmodSync(socket, 0o600)
    fs.writeFileSync(stateFile, JSON.stringify({ pid: process.pid, socket, out, commit }), { mode: 0o600 })
    phase('ready')
    touch()
  })
}

// An init script for open('/new', { init: launchSize }): attach at the 120 x 40 the idle frame was captured at, and
// keep the page's own size to itself. Same as launchSize in hub/test/e2e/control.spec.mjs, which does not export it.
function launchSize() {
  const send = WebSocket.prototype.send
  WebSocket.prototype.send = function (data) {
    if (typeof data === 'string') {
      let message = null
      try { message = JSON.parse(data) } catch {}
      if (message?.t === 'term.resize') return undefined
      if (message?.t === 'term.attach') data = JSON.stringify({ ...message, cols: 120, rows: 40 })
    }
    return send.call(this, data)
  }
}

const running = () => readState() ?? fail('No deck is running. Run start first.')
function report(entry) {
  console.log(`${entry.ok ? 'ok  ' : 'FAIL'} ${entry.n} ${entry.label} (${entry.ms} ms) ${entry.screenshot ?? 'no screenshot'}`)
  if (entry.error) console.log(`     ${entry.error.replaceAll('\n', '\n     ')}`)
  if (entry.pageErrors) console.log(`     page errors: ${JSON.stringify(entry.pageErrors)}`)
  if (entry.result !== undefined) console.log(`     ${JSON.stringify(entry.result)}`)
  return entry.ok
}

const [command, ...args] = process.argv.slice(2)
if (command === 'start') await start(args)
else if (command === 'serve') await serve(args[0], args[1], args[2])
else if (command === 'status') console.log(JSON.stringify(await request(running(), '/status')))
else if (command === 'step') {
  if (!args[0]) fail('usage: deck.mjs step "<label>" [js]')
  if (!report(await request(running(), '/step', { label: args[0], code: args[1] ?? fs.readFileSync(0, 'utf8') }))) process.exitCode = 1
} else if (command === 'recipe') {
  const file = path.join(here, 'features', `${args[0]}.md`)
  if (!fs.existsSync(file)) fail(`no feature ${args[0]}; known: ${fs.readdirSync(path.join(here, 'features')).map(name => name.replace('.md', '')).join(', ')}`)
  for (const { label, code } of featureSteps(fs.readFileSync(file, 'utf8'))) {
    // Later steps build on earlier ones, so the first failure ends the recipe.
    if (!report(await request(running(), '/step', { label: `${args[0]}: ${label}`, code }))) { process.exitCode = 1; break }
  }
} else if (command === 'stop') {
  const manifest = await request(running(), '/stop')
  console.log(`steps ${manifest.steps}, failed ${manifest.failed}, leftovers ${manifest.leftovers.length}`)
  for (const line of [...manifest.leftovers, ...(manifest.closeProblems ?? [])]) console.log(`     ${line}`)
  if (manifest.failed || manifest.leftovers.length || manifest.closeProblems) process.exitCode = 1
} else fail('usage: deck.mjs start | step "<label>" [js] | recipe <feature> | status | stop')
