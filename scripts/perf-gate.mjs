// Task 740 — the rules of the performance tier. Pure: no file, process or clock access, so
// test/backend/perf-gate.test.ts covers them without VS Code. scripts/perf-tier.mjs runs the
// probes and calls this. The limits come from tasks/740 ("Latency targets", decided 2026-12-23).

/** Runs per tier. Each value is judged by the median of its runs, never by a single one. */
export const RUNS = 3

/** Longest main-thread task any operation may cause (class 3 and class 4 rule). */
const LONG_TASK_LIMIT_MS = 100
/** Limit from the input to the paint that answers it. */
const RESPONSE_LIMIT_MS = { 1: 50, 2: 100 }

const CLASS_OF = {
  'type 80 ms': 1,
  'type 300 ms': 1,
  backspace: 1,
  'selection change': 1,
  'first pointer move': 1,
  'find query': 1,
  enter: 2,
  paste: 2,
  undo: 2,
  redo: 2,
  'first block action': 2,
  'table action': 2,
  open: 3,
  'mode switch': 3,
  'select all and copy': 3,
  'replace all': 3,
  'undo replace all': 3,
  save: 3,
}

// What a reading of 0 can hide: Event Timing starts at 16 ms and a long task at 50 ms. A baseline
// under the threshold counts as the threshold, so crossing it once is not a regression.
const FLOOR_MS = { responseMs: 16, longTaskMaxMs: 50, totalMs: 0 }
/** From here on class 3 asks for visible progress, which the tier cannot see. */
const PROGRESS_MS = 1000

// The counters that depend on the work alone. The post and selection counters also depend on how
// the 250 ms publish timer and the idle slices fall between two keys, so they are not judged.
const GATED_COUNTERS = [
  'fullGetValue',
  'luteDocument',
  'luteTable',
  'luteList',
  'luteBlock',
  'rootClone',
  'tableClone',
  'rootInnerHtmlRead',
  'fallbackPublications',
]

/** The latency class of an operation. Throws for a new one, so no row can go in ungated. */
export function classOf(operation) {
  const found = CLASS_OF[operation]
  if (!found)
    throw new Error(
      `no latency class for the operation "${operation}" (scripts/perf-gate.mjs)`,
    )
  return found
}

const keyOf = (row) => `${row.place} / ${row.operation}`
const median = (values) =>
  [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)]
/** The metrics a class is judged on, with the limit each has (null: baseline only). A
 * whole-document operation is judged by blocking and by total time; its response time is free. */
function limitsOf(operation) {
  const latencyClass = classOf(operation)
  return latencyClass === 3
    ? { longTaskMaxMs: LONG_TASK_LIMIT_MS, totalMs: null }
    : {
        responseMs: RESPONSE_LIMIT_MS[latencyClass],
        longTaskMaxMs: LONG_TASK_LIMIT_MS,
      }
}
/** One timed value of a row. An action the host starts has no input event in the webview, so its
 * response is read from the host message to the paint after it. Only class 2 has such actions: in
 * class 1 the only messages are acknowledgements that arrive between two keys. */
const valueOf = (row, metric) =>
  metric === 'responseMs'
    ? Math.max(
        row.eventMaxMs,
        classOf(row.operation) === 2 ? (row.messageMaxMs ?? 0) : 0,
      )
    : (row[metric] ?? 0)
const marginOf = ({ median: base, spread }) => Math.max(16, base * 0.25, spread)

/** Group the rows of every run by key; `problems` names rows that a run misses and failed steps. */
function collect(runs) {
  const rows = new Map()
  const problems = []
  if (runs.length < RUNS)
    problems.push(`${runs.length} of ${RUNS} runs have results`)
  for (const [index, run] of runs.entries()) {
    for (const f of run.failures)
      problems.push(
        `run ${index + 1}: ${f.place} / ${f.operation} failed: ${f.error}`,
      )
    for (const row of run.rows) {
      const key = keyOf(row)
      if (!rows.has(key)) rows.set(key, [])
      rows.get(key).push(row)
    }
  }
  for (const [key, seen] of rows)
    if (seen.length !== runs.length)
      problems.push(`${key}: measured in ${seen.length} of ${runs.length} runs`)
  return { rows, problems }
}

const counterValues = (seen, name) =>
  seen.map((row) => row.counters?.[name] ?? 0)

/** One timed value of one row against its limit, its exception and its baseline. */
function judgeTimed({ key, metric, value, limit, base, exception }, out) {
  const floored = base && {
    median: Math.max(base.median, FLOOR_MS[metric]),
    spread: base.spread,
  }
  if (limit !== null && value > limit) {
    if (!exception) {
      out.violations.push(
        `${key}: ${metric} ${value} ms is over its limit of ${limit} ms`,
      )
      return
    }
    out.notes.push(
      `${key}: ${metric} ${value} ms is over its limit of ${limit} ms (Task ${exception.task}: ${exception.reason})`,
    )
  } else if (
    exception &&
    base &&
    // Clear of the limit by its own margin, so a row that hovers at the limit keeps its exception.
    value + marginOf({ median: value, spread: base.spread }) < limit
  ) {
    out.violations.push(
      `${key}: ${metric} ${value} ms meets its limit of ${limit} ms; remove the exception of Task ${exception.task}`,
    )
    return
  }
  if (floored && value > floored.median + marginOf(floored))
    out.violations.push(
      `${key}: ${metric} ${value} ms is over its baseline of ${base.median} ms by more than ${Math.round(marginOf(floored))} ms`,
    )
}

/**
 * Judge the runs of one tier. `violations` fails the job; `notes` holds what a reader must know
 * although the job passes; `table` is one line of medians per row.
 */
export function gate(runs, baseline, profile) {
  const { rows, problems } = collect(runs)
  const out = { violations: problems, notes: [], table: [] }
  const machine = baseline.profiles[profile]
  if (!machine)
    out.notes.push(
      `no timed baseline for the machine profile "${profile}": only limits and counters are checked`,
    )
  // Until a machine has its own baseline, the exceptions known elsewhere are reported there too.
  const exceptions = machine
    ? machine.exceptions
    : Object.values(baseline.profiles).flatMap((p) => p.exceptions)
  for (const [key, seen] of rows) {
    const { operation } = seen[0]
    const values = {}
    for (const [metric, limit] of Object.entries(limitsOf(operation))) {
      const value = median(seen.map((row) => valueOf(row, metric)))
      values[metric] = value
      const base = machine?.rows[key]?.[metric]
      if (machine && !base)
        out.violations.push(
          `${key}: ${metric} has no baseline; update the baseline`,
        )
      const exception = exceptions.find(
        (e) => e.row === key && e.metric === metric,
      )
      judgeTimed({ key, metric, value, limit, base, exception }, out)
    }
    if (values.totalMs > PROGRESS_MS)
      out.notes.push(
        `${key}: takes ${values.totalMs} ms; this tier does not check that progress is shown`,
      )
    const known = baseline.counters[key] ?? {}
    for (const name of GATED_COUNTERS) {
      const value = median(counterValues(seen, name))
      if (value > (known[name] ?? 0))
        out.violations.push(
          `${key}: counter ${name} rose from ${known[name] ?? 0} to ${value}`,
        )
    }
    out.table.push({ row: key, class: classOf(operation), ...values })
  }
  for (const key of Object.keys(machine?.rows ?? baseline.counters))
    if (!rows.has(key))
      out.violations.push(`${key}: in the baseline but not measured`)
  return out
}

/** The baseline these runs give for `profile`. Other profiles and this one's exceptions stay as they are. */
export function baselineFrom(runs, previous, profile) {
  const { rows, problems } = collect(runs)
  if (problems.length > 0)
    throw new Error(
      `cannot take a baseline from failed or incomplete runs:\n${problems.join('\n')}`,
    )
  const timed = {}
  const counters = {}
  for (const [key, seen] of rows) {
    timed[key] = {}
    for (const metric of Object.keys(limitsOf(seen[0].operation))) {
      const values = seen.map((row) => valueOf(row, metric))
      timed[key][metric] = {
        median: median(values),
        spread: Math.max(...values) - Math.min(...values),
      }
    }
    counters[key] = Object.fromEntries(
      GATED_COUNTERS.map((name) => [
        name,
        Math.max(...counterValues(seen, name)),
      ]).filter(([, value]) => value > 0),
    )
  }
  const exceptions = previous.profiles[profile]?.exceptions ?? []
  return {
    counters,
    profiles: { ...previous.profiles, [profile]: { exceptions, rows: timed } },
  }
}
