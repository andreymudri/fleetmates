// The inline Stop guard: receipts for the plan's executable Acceptance entries, and the check the
// Stop hook runs against them for a session bound to an inline run.
//
// Why it exists. The fleet path has a gate; the inline path had a list the working session filled
// in about itself (`acceptance --pass`), which nothing read. The Stop hook only ever looked at a
// session bound with `bind-session`, which no skill ran, so an inline session could stop with
// every entry unproven. Here an Acceptance entry may carry a command,
//
//     - A signed-out request to /api/posts/1 gets 401. run: `npm test -- posts-auth`
//
// `acceptance --entry A1 --check` runs it and keeps a receipt: the exit code and a fingerprint of
// the working tree it ran against. The guard then refuses a stop while any such entry has no
// receipt, a failing one, or one taken on a tree that has changed since.
//
// What is locked, and against what. The commands are read from the plan as COMMITTED, and the
// guard reads them from the commit the session was bound at, never from the working file. So
// rewriting an entry's command to `true` and re-running it does not satisfy the guard: the receipt
// names a command the bound plan does not, and the entry stays open. Deleting the failing entry
// does not either: the bound plan still has it. Committing a changed plan makes the guard report
// that the plan moved, and the session has to bind again, which it says it did.
//
// Tamper-evident, not tamper-proof, like every check in `.fleetmates/`: the session being guarded
// can write the receipts file, and the commands it runs are arbitrary code. What this catches is a
// session that stops early, forgets a check, or weakens one in the plan file; not one aimed at it.
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { acceptanceEntries } from './acceptance.mjs'
import { NAMES as ON_DISK } from './names.mjs'
import { runDir } from './state.mjs'

const exec = promisify(execFile)
export const RECEIPTS_VERSION = 1
export const TAIL_LINES = 30
export const CHECK_TIMEOUT_MS = 15 * 60 * 1000
const sha256 = (value) => createHash('sha256').update(value).digest('hex')

// An entry carries a command when its text ends with `run:` and one code span. The code span is
// the whole command; a command cannot contain a backtick, which is the price of keeping the entry
// readable as one sentence.
const RUN = /(?:^|\s)run:\s*`([^`\n]+)`\s*$/
export function entryCommand(text) {
  const match = typeof text === 'string' ? RUN.exec(text) : null
  return match ? match[1].trim() || null : null
}

async function git(root, args, { maxBuffer = 64 * 1024 * 1024, encoding = 'utf8' } = {}) {
  const { stdout } = await exec('git', args, { cwd: root, timeout: 30000, maxBuffer, encoding, windowsHide: true })
  return stdout
}

// The content of the working tree, as one hash: HEAD, the diff from HEAD (staged and unstaged,
// binary included) and every untracked file that is not ignored, by name and content. Run state
// under `.fleetmates/` is left out, so writing a receipt never makes the receipt stale.
export async function treeFingerprint(root) {
  const h = createHash('sha256')
  const state = ON_DISK.stateDir
  h.update(await git(root, ['rev-parse', '--verify', 'HEAD']))
  h.update(await git(root, ['diff', 'HEAD', '--binary', '--', '.', `:(exclude)${state}`], { encoding: 'buffer' }))
  const untracked = (await git(root, ['ls-files', '-o', '--exclude-standard', '-z', '--', '.', `:(exclude)${state}`]))
    .split('\0').filter(Boolean).sort()
  for (const rel of untracked) {
    h.update(rel)
    h.update('\0')
    try { h.update(sha256(await readFile(path.join(root, rel)))) } catch { h.update('unreadable') }
  }
  return h.digest('hex')
}

// The plan as committed at `ref`. A plan that is not a tracked regular file there is refused: an
// untracked plan has no committed text to lock the commands to.
export async function planAt(root, ref, planPath) {
  if (typeof planPath !== 'string' || !planPath || path.isAbsolute(planPath) || planPath.includes('\\')
      || planPath.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('the plan must be a path relative to the repository root')
  }
  const listed = (await git(root, ['ls-tree', ref, '--', `:(literal)${planPath}`])).split(' ')[0]
  if (!['100644', '100755'].includes(listed)) throw new Error(`the plan ${planPath} is not a committed file at ${ref}: commit it first`)
  return git(root, ['show', `${ref}:${planPath}`], { maxBuffer: 1024 * 1024 })
}

export function executableEntries(markdown) {
  return acceptanceEntries(markdown)
    .map((entry) => ({ ...entry, command: entryCommand(entry.text) }))
    .filter((entry) => entry.command !== null)
}

export function receiptsPath(root, runId) {
  return path.join(runDir(root, runId), 'acceptance-receipts.json')
}

export async function readReceipts(root, runId) {
  let text
  try { text = await readFile(receiptsPath(root, runId), 'utf8') }
  catch (error) { if (error.code === 'ENOENT') return { version: RECEIPTS_VERSION, entries: {} }; throw error }
  const data = JSON.parse(text)
  if (data?.version !== RECEIPTS_VERSION || !data.entries || typeof data.entries !== 'object' || Array.isArray(data.entries)) {
    throw new Error(`${receiptsPath(root, runId)} is not version ${RECEIPTS_VERSION} receipts; move it aside to start again`)
  }
  return data
}

async function writeReceipt(root, runId, id, receipt) {
  const file = receiptsPath(root, runId)
  await mkdir(path.dirname(file), { recursive: true })
  const data = await readReceipts(root, runId)
  data.entries[id] = receipt
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
}

function runShell(command, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now()
    let output = ''
    const child = spawn(command, { cwd, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const keep = (chunk) => { output = (output + chunk).slice(-256 * 1024) }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    const timer = setTimeout(() => { output += `\n[fleetmates] timed out after ${timeoutMs} ms`; child.kill() }, timeoutMs)
    const done = (exit) => { clearTimeout(timer); resolve({ exit, seconds: Math.round((Date.now() - started) / 10) / 100, output }) }
    child.on('error', (error) => { output += `\n${error.message}`; done(127) })
    child.on('close', (code, signal) => done(Number.isInteger(code) ? code : signal ? 128 : 1))
  })
}

// Runs one entry's command from the committed plan at HEAD and keeps its receipt. The working
// copy of the plan must match HEAD's: a command edited but not committed is not the one that runs.
export async function checkEntry({ root, runId, planPath, entryId, timeoutMs = CHECK_TIMEOUT_MS, now = Date.now() }) {
  const committed = await planAt(root, 'HEAD', planPath)
  let working
  try { working = await readFile(path.join(root, planPath), 'utf8') } catch { working = null }
  if (working !== committed) throw new Error(`the plan ${planPath} has uncommitted changes: commit it, then check again`)
  const entries = acceptanceEntries(committed)
  const entry = entries.find((candidate) => candidate.id === entryId)
  if (!entry) throw new Error(`there is no entry ${entryId} in the committed plan`)
  const command = entryCommand(entry.text)
  if (!command) throw new Error(`${entryId} has no command: end the entry with run: \`<command>\` to make it checkable`)
  const tree = await treeFingerprint(root)
  const commit = (await git(root, ['rev-parse', '--verify', 'HEAD'])).trim()
  const result = await runShell(command, root, timeoutMs)
  const tail = result.output.replace(/\s+$/, '').split(/\r?\n/).slice(-TAIL_LINES).join('\n')
  const receipt = { textSha256: entry.textSha256, command, exit: result.exit, seconds: result.seconds, tree, commit, at: now, tail }
  await writeReceipt(root, runId, entryId, receipt)
  return { entry, receipt }
}

// The open obligations of a bound inline run: every entry with a command, read from the plan at
// the bound commit, whose receipt is missing, names another text or command, failed, or was taken
// on a different tree. An empty list means the guard has nothing to hold the stop for.
export async function openObligations({ root, binding }) {
  const bound = await planAt(root, binding.anchor, binding.plan)
  if (sha256(bound) !== binding.planHash) throw new Error('the bound plan does not hash to the binding')
  const entries = executableEntries(bound)
  if (entries.length === 0) return { entries: 0, open: [] }
  let headPlan = null
  try { headPlan = await planAt(root, 'HEAD', binding.plan) } catch { /* reported below as moved */ }
  if (headPlan === null || sha256(headPlan) !== binding.planHash) {
    return { entries: entries.length, open: [{ id: 'plan', state: 'moved', text: `${binding.plan} changed since the session was bound; bind again with inline-bind` }] }
  }
  const receipts = await readReceipts(root, binding.run)
  const tree = await treeFingerprint(root)
  const open = []
  for (const entry of entries) {
    const receipt = Object.hasOwn(receipts.entries, entry.id) ? receipts.entries[entry.id] : null
    const state = !receipt ? 'not run'
      : receipt.textSha256 !== entry.textSha256 || receipt.command !== entry.command ? 'changed'
        : receipt.exit !== 0 ? 'failed'
          : receipt.tree !== tree ? 'stale'
            : null
    if (state) open.push({ id: entry.id, state, text: entry.text })
  }
  return { entries: entries.length, open }
}

// --- the binding ------------------------------------------------------------------------------
// One file per session beside the fleet bindings, named apart from them so neither reader can
// mistake the other's file. Binding again replaces it: an inline run amends its plan more often
// than a fleet does, and a replaced binding is reported, never silent.

function bindingFile(common, session) {
  if (typeof session !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(session)) throw new Error('no session to bind: run this inside a Claude Code session, or pass --session <id>')
  return path.join(common, 'fleetmates-sessions', `${sha256(session)}.inline.json`)
}

async function repository(root) {
  const [common, top] = (await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel'])).trim().split('\n')
  if (!common || !top) throw new Error('cannot resolve the repository')
  return { common, top }
}

export async function bindInline({ root, session, runId, planPath }) {
  const { common, top } = await repository(root)
  const anchor = (await git(root, ['rev-parse', '--verify', 'HEAD'])).trim()
  const binding = { version: 1, mode: 'inline', root: top, run: runId, plan: planPath, anchor, planHash: sha256(await planAt(root, anchor, planPath)) }
  const file = bindingFile(common, session)
  const previous = await readInlineBinding(common, session).catch(() => null)
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, `${JSON.stringify(binding)}\n`, { mode: 0o600 })
  await rename(tmp, file)
  const replaced = previous !== null && JSON.stringify(previous) !== JSON.stringify(binding) ? previous : null
  return { binding, replaced, executable: executableEntries(await planAt(root, anchor, planPath)).length }
}

export async function readInlineBinding(common, session) {
  // A session id this module would never have bound is simply unbound: the Stop hook calls this
  // for every session, and most were never bound to anything.
  let file
  try { file = bindingFile(common, session) } catch { return null }
  let fd
  try { fd = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)) }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
  let body
  try {
    const stat = await fd.stat()
    if (!stat.isFile() || stat.size > 8192) throw new Error('the inline binding must be a small regular file')
    body = await fd.readFile('utf8')
  } finally { await fd.close() }
  const value = JSON.parse(body)
  if (value?.version !== 1 || value.mode !== 'inline' || typeof value.root !== 'string' || typeof value.run !== 'string'
      || typeof value.plan !== 'string' || !/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(value.anchor) || !/^[a-f0-9]{64}$/.test(value.planHash)) {
    throw new Error('malformed inline binding')
  }
  return value
}

export function renderOpen(result) {
  const lines = [`${result.open.length} of ${result.entries} checkable acceptance entries are not proven on the current tree:`]
  for (const item of result.open) lines.push(`  ${item.id}  ${item.state}  ${item.text}`)
  lines.push('Run each with `acceptance --run <id> --plan <path> --entry <An> --check`, fix what fails, or suspend or abandon the run.')
  return lines
}
