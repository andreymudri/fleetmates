// Which entries of fleetmates.learnings.md point at files the repository no longer has.
//
// A learning reaches a teammate only when its scope matches a file the task owns
// (selectLearnings in scripts/learning-context.mjs). After a rename or a delete, an entry scoped to
// the old path is never selected again, and nothing says so: the lesson is lost without a trace.
// This lists those entries. It changes nothing: the file is human-owned, and an entry about a path
// that is gone may still be worth moving to the new one rather than dropping.

import path from 'node:path'
import { parseLearnings } from './learning-context.mjs'
import { printable, printableBlock } from './reviews.mjs'

export const LEARNINGS_FILE = 'fleetmates.learnings.md'

// `tracked` is every file git tracks at the root, as `git ls-files` lists them. An entry is
// 'stale' when none of its globs matches a tracked file, and 'partly-stale' when some do not.
// A global entry has no scope and is never listed.
export function staleLearnings(markdown, tracked) {
  if (typeof markdown !== 'string' || !Array.isArray(tracked)) throw new Error('staleLearnings needs the file text and the tracked paths')
  const out = []
  for (const entry of parseLearnings(markdown).entries) {
    if (entry.scope === 'global') continue
    const globs = entry.scope.split(',').map((g) => g.trim()).filter(Boolean)
    const dead = globs.filter((glob) => !tracked.some((file) => path.matchesGlob(file, glob)))
    if (dead.length === 0) continue
    out.push({
      line: entry.startLine,
      heading: entry.lines[0],
      state: dead.length === globs.length ? 'stale' : 'partly-stale',
      dead,
    })
  }
  return out
}

// The `learnings-check` command. `git` runs git in `root` and returns { code, stdout }.
export async function learningsCheck({ root, json = false, readFile, git, out }) {
  let markdown
  try { markdown = await readFile(path.join(root, LEARNINGS_FILE), 'utf8') } catch (err) {
    if (err?.code !== 'ENOENT') { out(printable(`cannot read ${LEARNINGS_FILE}: ${err.message}`)); return 2 }
    out(`no ${LEARNINGS_FILE} at the root; nothing to check`)
    return 0
  }
  const listed = await git(['-c', 'core.quotePath=false', 'ls-files', '-z'], root)
  if (listed.code !== 0) { out(printable(`cannot list the tracked files: ${String(listed.stderr ?? '').trim()}`)); return 2 }
  const tracked = listed.stdout.split('\0').filter(Boolean)
  const found = staleLearnings(markdown, tracked)
  if (json) { out(printableBlock(JSON.stringify({ file: LEARNINGS_FILE, entries: found }, null, 2))); return 0 }
  if (found.length === 0) { out(`${LEARNINGS_FILE}: every scoped entry matches a tracked file`); return 0 }
  const stale = found.filter((f) => f.state === 'stale').length
  const lines = [
    `${LEARNINGS_FILE}: ${stale} entr${stale === 1 ? 'y matches' : 'ies match'} no tracked file and ${found.length - stale} only partly. Nothing was changed.`,
    'An entry that matches nothing is never given to a teammate again. Move its scope to the new path, or delete it.',
    '',
  ]
  for (const f of found) lines.push(printable(`line ${f.line} (${f.state}): ${f.heading}`), printable(`  no tracked file matches: ${f.dead.join(', ')}`))
  out(lines.join('\n'))
  return 0
}
