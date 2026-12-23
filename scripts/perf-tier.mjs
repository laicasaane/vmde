// Task 740 — the performance tier: both latency probes, three runs each in fresh VS Code windows,
// judged by scripts/perf-gate.mjs against test/vscode-e2e/perf-baseline.json. See "Performance
// tier" in DEVELOPMENT.md.
//
//   npm run test:perf                         measure and judge (needs a display: xvfb-run -a)
//   npm run test:perf -- --update-baseline    measure and record a new baseline
//   npm run test:perf -- --from <dir> [...]   judge or record stored runs, without VS Code
//
// VMDE_PERF_PROFILE names the machine whose timed baseline applies (default `local`).
// Exit code: 0 pass, 1 a violation, 2 not measured (another real-VS-Code run, or a broken probe).
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { baselineFrom, gate, RUNS } from './perf-gate.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const E2E = path.join(ROOT, 'test', 'vscode-e2e')
const BASELINE = path.join(E2E, 'perf-baseline.json')
const OUT = path.join(ROOT, 'tmp', 'perf-tier')
const PERF_LOCK = path.join(tmpdir(), 'vmde-perf-tier.lock')
const RUN_FILE = /^(edit|operation)-(\d+)\.json$/

const args = process.argv.slice(2)
const update = args.includes('--update-baseline')
const fromAt = args.indexOf('--from')
const from = fromAt === -1 ? null : path.resolve(args[fromAt + 1] ?? '')
const profile = process.env.VMDE_PERF_PROFILE ?? 'local'

/** Refuse to measure beside a real-VS-Code run of any checkout, and keep new ones from starting: the
 * lock of e2e-lock.mjs covers its own checkout only. */
function claimMachine() {
  const busy = execFileSync('ps', ['-eo', 'pid,args'], { encoding: 'utf8' })
    .split('\n')
    .filter((line) => /\.vscode-test\/.*--extensionDevelopmentPath/.test(line))
  if (busy.length > 0) {
    console.error(
      '[perf-tier] A real-VS-Code run is active on this machine; wait for it.',
    )
    process.exit(2)
  }
  writeFileSync(PERF_LOCK, String(process.pid))
  process.on('exit', () => rmSync(PERF_LOCK, { force: true }))
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.on(signal, () => process.exit(2))
}

/** Run both probes in one Playwright call. */
function measure() {
  claimMachine()
  mkdirSync(OUT, { recursive: true })
  for (const name of readdirSync(OUT))
    if (RUN_FILE.test(name) || name === 'result.json')
      rmSync(path.join(OUT, name))
  const env = {
    ...process.env,
    VMDE_PROBES: '1',
    VMDE_PERF_DIR: OUT,
    VMDE_PERF_FACTOR: '1',
    VMDE_PERF_TIER_PID: String(process.pid),
  }
  // The variables of a manual diagnostic run would change what is measured.
  for (const name of [
    'VMDE_PERF_FILE',
    'VMDE_PERF_MODE',
    'VMDE_PERF_ASSERT',
    'VMDE_PROFILE',
  ])
    delete env[name]
  const { status } = spawnSync(
    process.execPath,
    [
      path.join(ROOT, 'scripts', 'e2e-lock.mjs'),
      'npx',
      'playwright',
      'test',
      'edit-latency-probe.spec.ts',
      'operation-latency-probe.spec.ts',
      `--repeat-each=${RUNS}`,
      '--retries=0',
    ],
    { cwd: E2E, env, stdio: 'inherit' },
  )
  return status === 0
}

/** One run per repeat index: the rows and failures of both probes together. */
function readRuns(dir) {
  const byIndex = new Map()
  for (const name of readdirSync(dir)) {
    const match = RUN_FILE.exec(name)
    if (!match) continue
    const { rows, failures } = JSON.parse(
      readFileSync(path.join(dir, name), 'utf8'),
    )
    const run = byIndex.get(match[2]) ?? { rows: [], failures: [] }
    run.rows.push(...rows)
    run.failures.push(...failures)
    byIndex.set(match[2], run)
  }
  return [...byIndex.values()]
}

const probesPassed = from ? true : measure()
const runs = readRuns(from ?? OUT)
const baseline = existsSync(BASELINE)
  ? JSON.parse(readFileSync(BASELINE, 'utf8'))
  : { counters: {}, profiles: {} }

if (!probesPassed) {
  console.error('[perf-tier] Not measured: a probe did not finish; see above.')
  process.exit(2)
}
if (update) {
  const next = baselineFrom(runs, baseline, profile)
  writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`)
  console.log(`[perf-tier] Recorded the baseline of the profile "${profile}".`)
  // Judge the runs against it as well: a row over its class limit still needs a fix or an exception.
  Object.assign(baseline, next)
}
const result = gate(runs, baseline, profile)
if (!from)
  writeFileSync(
    path.join(OUT, 'result.json'),
    `${JSON.stringify({ profile, ...result }, null, 2)}\n`,
  )
console.table(result.table)
for (const note of result.notes) console.log(`note: ${note}`)
for (const violation of result.violations) console.error(`FAIL: ${violation}`)
console.log(
  result.violations.length === 0
    ? `[perf-tier] PASS: ${result.table.length} rows, ${runs.length} runs.`
    : `[perf-tier] ${result.violations.length} violation(s).`,
)
process.exit(result.violations.length === 0 ? 0 : 1)
