// Public tasks: SWE-bench Verified issues, run inside the image that project publishes for each one.
// This file has the parts that do not need Docker; bench/public.mjs drives the containers.
import { createHash } from 'node:crypto'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { verify } from '../../scripts/verify.mjs'
import { sh } from '../run.mjs'

export const TESTBED = '/testbed'
// The user the images already have. Claude Code refuses to bypass its permission prompts as root.
export const AGENT = { uid: 1000, gid: 1000 }
const CHECK_TIMEOUT_MS = 10 * 60_000

// Every task is a merged public pull request, so these hosts would hand the agent the answer. It
// is a speed bump, not a wall: the agent still has a network, because it has to reach the model.
const BLOCKED_HOSTS = ['github.com', 'www.github.com', 'api.github.com', 'raw.githubusercontent.com', 'codeload.github.com',
  'gist.github.com', 'patch-diff.githubusercontent.com', 'pypi.org', 'files.pythonhosted.org', 'huggingface.co',
  'datasets-server.huggingface.co', 'www.swebench.com', 'code.djangoproject.com']

export const testCommand = (evalScript) => {
  const lines = evalScript.split('\n')
  const start = lines.findIndex((l) => l.includes('>>>>> Start Test Output'))
  const end = lines.findIndex((l) => l.includes('>>>>> End Test Output'))
  if (start < 0 || end !== start + 2) throw new Error('no test command: expected one line between the test output markers')
  return lines[start + 1].trim()
}

export const testEnv = (evalScript) => Object.fromEntries([...evalScript.matchAll(/^export (\w+)=(\S+)$/gm)].map((m) => [m[1], m[2]]))

export function filesOfPatch(patch) {
  const changed = []
  const created = []
  let from = null
  for (const line of patch.split('\n')) {
    if (line.startsWith('--- ')) from = line.slice(4)
    else if (line.startsWith('+++ b/') && from) { (from === '/dev/null' ? created : changed).push(line.slice(6)); from = null }
  }
  if (!changed.length && !created.length) throw new Error('the patch names no file')
  return { changed, created }
}

// `files` are the downloaded texts, by name. The issue and the patches are not stored in this
// repository because their source states no license, so what arrives is held to a pinned hash.
export function taskOf(entry, files) {
  for (const [name, want] of Object.entries(entry.sha256)) {
    const got = createHash('sha256').update(files[name]).digest('hex')
    if (got !== want) throw new Error(`task ${entry.id}: ${name} is not the pinned one (sha256 ${got})`)
  }
  return {
    id: entry.id, origin: 'public', kind: 'real', prompt: files['problem_statement.md'],
    command: testCommand(files['eval.sh']), env: testEnv(files['eval.sh']),
    testPatch: files['test.patch'], goldPatch: files['gold.patch'],
  }
}

export const imageOf = (entry) => `swebench/sweb.eval.x86_64.${entry.id.replace('__', '_1776_')}@${entry.image}`

export const containerArgs = ({ name, image, volume }) => [
  'create', '-i', '--name', name, '--cpus', '4', '--memory', '4g', '--security-opt', 'no-new-privileges',
  '-e', 'DEEPSEEK_API_KEY', '-v', `${volume}:/h:ro`,
  ...BLOCKED_HOSTS.flatMap((h) => ['--add-host', `${h}:127.0.0.1`]),
  // The harnesses go last on PATH, so the project keeps its own python and tools.
  image, 'bash', '-c', 'source /opt/miniconda3/bin/activate testbed && PATH="$PATH:/h/bin" exec /h/bin/node /root/fm/bench/public.mjs inner',
]

export function lastJson(stdout) {
  try { return JSON.parse(stdout.trim().split('\n').pop()) } catch { return null }
}

// Where a public task runs: the project's own checkout in its image. It is used in place, because the
// project is installed from that directory. `user` is who runs the tests, `run` runs their command.
export function inContainer({ dir = TESTBED, user = AGENT, env = {}, run } = {}) {
  const git = async (args, input) => {
    const r = await sh('git', args, { cwd: dir, input })
    if (r.code !== 0) throw new Error(`git ${args[0]}: ${r.stderr.trim()}`)
    return r.stdout
  }
  const own = async () => { if (user.uid) await sh('chown', ['-R', `${user.uid}:${user.gid}`, dir]) }
  const test = run ?? ((task) => sh('bash', ['-c', task.command], { cwd: dir, ...user, env: { ...env, ...task.env }, timeoutMs: CHECK_TIMEOUT_MS }))
  const passes = async (task) => { const r = await test(task); return { passed: r.code === 0 && !r.timedOut, code: r.code, output: (r.stdout + r.stderr).slice(-3000) } }
  const apply = async (patch, what) => {
    try { await git(['apply', '--whitespace=nowarn', '-'], patch) } catch (err) { throw new Error(`${what} does not apply: ${err.message}`) }
  }

  const checkout = async () => {
    await git(['config', 'user.email', 'bench@example.com'])
    await git(['config', 'user.name', 'bench'])
    await git(['config', 'commit.gpgsign', 'false'])
    await git(['add', '-A'])
    if ((await git(['status', '--porcelain'])).trim()) await git(['commit', '-qm', 'task'])
    await git(['checkout', '-qB', 'main'])
    await git(['checkout', '-qB', 'work'])
    await own()
    return dir
  }
  // The project's own suite is far too long, so the check is the test files the task names, as the
  // agent left them. `verify` would infer a bare `python -m pytest`, or `npm test` for Django.
  const ownCheck = (task) => {
    let once = null
    return verify({ root: dir, base: 'main', runCheck: async () => {
      const r = await (once ??= passes(task))
      return { status: r.passed ? 'pass' : 'fail', exitCode: r.code, output: r.output }
    } })
  }
  const hidden = async (task) => {
    const { changed, created } = filesOfPatch(task.testPatch)
    if (changed.length) await git(['checkout', 'main', '--', ...changed])
    for (const file of created) await rm(path.join(dir, file), { recursive: true, force: true })
    await apply(task.testPatch, 'the held-out test patch')
    return passes(task)
  }
  const reset = async (task) => {
    await git(['reset', '-q', '--hard', 'main'])
    for (const file of [...filesOfPatch(task.testPatch).created, ...filesOfPatch(task.goldPatch).created]) await rm(path.join(dir, file), { force: true })
    await own()
  }

  // What `validate` asks of a public task; returns the problems.
  const check = async (task) => {
    const problems = []
    await checkout()
    try {
      const start = await passes(task)
      if (!start.passed) problems.push(`its own tests fail on the untouched task\n${start.output}`)
      if ((await hidden(task)).passed) problems.push('held-out tests already pass on the untouched task')
      await reset(task)
      // With its tests, as the real pull request had them: that also shows `verify` does not take
      // the project's own test changes for weakening.
      await apply(task.goldPatch, 'the reference fix')
      await apply(task.testPatch, 'the held-out test patch')
      await own()
      const v = await ownCheck(task)
      if (v.verdict !== 'PASS') problems.push(`the reference fix fails verify (${v.reasons.join('; ')})`)
      const after = await hidden(task)
      if (!after.passed) problems.push(`the reference fix fails the held-out tests\n${after.output}`)
    } catch (err) { problems.push(err.message) }
    await reset(task)
    return problems.map((p) => `${task.id}: ${p}`)
  }

  return {
    checkout, verify: ownCheck, hidden, check,
    spawn: { ...user, env },
    // A server the agent left running could still change the tree while it is judged.
    afterAgent: async () => { if (user.uid) await sh('bash', ['-c', 'kill -9 -1'], user) },
  }
}
