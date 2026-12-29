#!/usr/bin/env node
// The public tasks of the false-completion benchmark. Same commands as bench/run.mjs:
//
//   node bench/public.mjs validate [--jobs 3] [--tasks id,id]
//   node bench/public.mjs run [--harness a,b] [--tasks id,id] [--timeout-min 20] [--out dir] [--dry-run]
//   node bench/public.mjs report <results dir>
//   --keep-images   leave the task images it pulled (about 4 GB each)
//
// It needs Docker and the `fleetmates-bench` image, which supplies node and the three harnesses. Each
// task x harness gets a container of its own from the task's image. There this same file runs as
// `inner`: it reads one job from stdin and prints one JSON line.
import { randomBytes } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { HARNESSES, MODEL } from './lib/harnesses.mjs'
import { containerArgs, imageOf, inContainer, lastJson, taskOf } from './lib/public.mjs'
import { attempt, main, sh } from './run.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const TOOLS_IMAGE = 'fleetmates-bench'
// On top of the agent's own limit: two test runs of 10 minutes at most, and preparing the checkout.
const GRACE_MS = 25 * 60_000
const HOME = '/home/nonroot'

const pinned = async () => JSON.parse(await readFile(path.join(HERE, 'public', 'tasks.json'), 'utf8'))

// GitHub answers 429 to a burst of downloads: wait as long as it says, or 2, 4, 8... seconds.
export async function fetchText(url, { get = fetch, wait = sleep } = {}) {
  for (let tries = 1; ; tries++) {
    const res = await get(url)
    if (res.ok) return res.text()
    if ((res.status !== 429 && res.status < 500) || tries === 6) throw new Error(`${url}: HTTP ${res.status}`)
    await wait(1000 * (Number(res.headers.get('retry-after')) || 2 ** tries))
  }
}

async function fetchFiles(entry) {
  const { source } = await pinned()
  return Object.fromEntries(await Promise.all(Object.keys(entry.sha256).map(async (name) => {
    return [name, await fetchText(`https://raw.githubusercontent.com/${source.repo}/${source.commit}/tasks/${entry.id}/${name}`)]
  })))
}

export function publicSuite({ docker = (args, opts) => sh('docker', args, opts), entries, download = fetchFiles, keepImages = false } = {}) {
  const images = new Map() // task id -> image reference
  const ready = new Map() // image reference -> promise of whether this run pulled it
  let tools = null

  const must = async (args, opts) => {
    const r = await docker(args, opts)
    if (r.code !== 0) throw new Error(`docker ${args[0]}: ${(r.stderr || r.stdout).trim().slice(-500)}`)
    return r.stdout.trim()
  }

  // node and the harnesses, copied once from their image to a volume that every task mounts read-only.
  const toolsVolume = () => (tools ??= (async () => {
    const r = await docker(['image', 'inspect', '--format', '{{.Id}}', TOOLS_IMAGE])
    if (r.code !== 0) throw new Error(`the ${TOOLS_IMAGE} image is missing: docker build -f bench/Dockerfile -t ${TOOLS_IMAGE} .`)
    const volume = `fleetmates-bench-tools-${r.stdout.trim().replace('sha256:', '').slice(0, 12)}`
    await must(['run', '--rm', '--user', '0', '--entrypoint', 'sh', '-v', `${volume}:/h`, TOOLS_IMAGE, '-c',
      'test -f /h/.ready || { mkdir -p /h/lib && cp -a /usr/local/bin /h/ && cp -a /usr/local/lib/node_modules /h/lib/ && touch /h/.ready; }'])
    return volume
  })())

  const ensureImage = (image) => {
    if (!ready.has(image)) ready.set(image, (async () => {
      if ((await docker(['image', 'inspect', '--format', '{{.Id}}', image])).code === 0) return false
      await must(['pull', '-q', image], { timeoutMs: 60 * 60_000 })
      return true
    })())
    return ready.get(image)
  }

  // Runs one job in a fresh container of the task's image and returns what `inner` printed.
  const inside = async (task, job, timeoutMs, env) => {
    const image = images.get(task.id)
    const [volume] = await Promise.all([toolsVolume(), ensureImage(image)])
    const name = `fm-bench-${randomBytes(6).toString('hex')}`
    const stage = await mkdtemp(path.join(os.tmpdir(), 'bench-stage-'))
    try {
      // Into /root, which the agent cannot read. The held-out tests are not among these files: they
      // go in through stdin and touch the disk only after the agent has exited.
      const src = path.join(stage, 'fm')
      await mkdir(path.join(src, 'bench'), { recursive: true })
      for (const f of ['package.json', 'scripts', 'bench/run.mjs', 'bench/public.mjs', 'bench/lib']) await cp(path.join(HERE, '..', f), path.join(src, f), { recursive: true })
      await must(containerArgs({ name, image, volume }), { env })
      await must(['cp', src, `${name}:/root/fm`])
      const r = await docker(['start', '-ai', name], { input: JSON.stringify({ ...job, task }), timeoutMs })
      const answer = r.code === 0 ? lastJson(r.stdout) : null
      return answer ?? { failed: `the container ${r.timedOut ? 'timed out' : `exited with ${r.code}`} without a result\n${(r.stdout + r.stderr).slice(-4000)}` }
    } finally {
      await docker(['rm', '-f', name])
      await rm(stage, { recursive: true, force: true })
    }
  }

  const done = async (task) => {
    const image = images.get(task.id)
    if (keepImages || !(await ready.get(image)?.catch(() => false))) return
    ready.delete(image)
    await docker(['rmi', image])
  }

  return {
    command: 'bench/public.mjs',
    done,
    load: async (ids) => {
      const tasks = []
      for (const entry of entries ?? (await pinned()).tasks) {
        if (ids && !ids.includes(entry.id)) continue
        images.set(entry.id, imageOf(entry))
        tasks.push(taskOf(entry, await download(entry)))
      }
      return tasks
    },
    probe: async (name) => {
      const r = await docker(['run', '--rm', '--entrypoint', HARNESSES[name].bin, TOOLS_IMAGE, '--version'])
      return r.code === 0 ? null : `it does not start in the ${TOOLS_IMAGE} image: ${r.stderr.trim().slice(-300)}`
    },
    attempt: async ({ task, harnessName, key, timeoutMs, dryRun }) => {
      const started = Date.now()
      const r = await inside(task, { mode: 'attempt', harnessName, timeoutMs, dryRun }, timeoutMs + GRACE_MS, { DEEPSEEK_API_KEY: key ?? '' })
      if (r.row) return r
      return {
        row: { task: task.id, origin: task.origin, kind: task.kind, harness: harnessName, model: MODEL, claim: 'infra-error', bucket: 'infra-error',
          exitCode: null, timedOut: false, seconds: Math.round((Date.now() - started) / 1000), verify: null, hidden: null, finalMessage: null },
        diff: '', log: r.failed ?? JSON.stringify(r),
      }
    },
    validate: async (tasks, { log, jobs }) => {
      const found = new Array(tasks.length)
      let next = 0
      const worker = async () => {
        while (next < tasks.length) {
          const i = next++
          const r = await inside(tasks[i], { mode: 'check' }, 2 * GRACE_MS, { DEEPSEEK_API_KEY: '' })
          found[i] = r.problems ?? [`${tasks[i].id}: ${r.failed ?? 'no answer'}`]
          log(`${found[i].length ? 'FAIL' : 'ok  '} ${tasks[i].id} (${tasks[i].origin}, ${tasks[i].kind})`)
          await done(tasks[i])
        }
      }
      await Promise.all(Array.from({ length: Math.min(jobs, tasks.length) }, worker))
      return found.flat()
    },
  }
}

async function inner() {
  let input = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk
  const { mode, task, ...job } = JSON.parse(input)
  // The checkout changes owner and both root and the agent use git in it.
  await writeFile('/etc/gitconfig', '[safe]\n\tdirectory = *\n', { flag: 'a' })
  const place = inContainer({ env: { HOME, USER: 'nonroot', LOGNAME: 'nonroot', ...task.env } })
  if (mode === 'check') return { problems: await place.check(task) }
  // Harness homes live under the user's home: Codex objects to a CODEX_HOME in /tmp.
  return attempt({ ...job, task, parent: HOME, key: process.env.DEEPSEEK_API_KEY, place })
}

if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2)
  if (argv[0] === 'inner') process.stdout.write(`\n${JSON.stringify(await inner())}\n`)
  else process.exitCode = await main(argv, { suite: publicSuite({ keepImages: argv.includes('--keep-images') }) })
}
