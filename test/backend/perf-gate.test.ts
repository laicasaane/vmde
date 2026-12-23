import { describe, expect, it } from 'vitest'
import { baselineFrom, classOf, gate } from '../../scripts/perf-gate.mjs'

// Task 740 — the rules of the performance tier, without VS Code. A run is what one probe session
// wrote: rows of numbers plus the steps that failed.

interface Values {
  event?: number
  message?: number
  long?: number
  total?: number
  counters?: Record<string, number>
}
type Timed = Record<string, { median: number; spread: number }>
interface Exception {
  row: string
  metric: string
  task: string
  reason: string
}
interface PerfBaseline {
  counters: Record<string, Record<string, number>>
  profiles: Record<
    string,
    { rows: Record<string, Timed>; exceptions: Exception[] }
  >
}
const run = (operation: string, values: Values) => ({
  rows: [
    {
      operation,
      place: 'paragraph',
      eventMaxMs: values.event ?? 0,
      messageMaxMs: values.message ?? 0,
      longTaskMaxMs: values.long ?? 0,
      totalMs: values.total ?? 0,
      counters: values.counters ?? {},
    },
  ],
  failures: [] as { place: string; operation: string; error: string }[],
})
type PerfRun = ReturnType<typeof run>
const thrice = (operation: string, values: Values) =>
  Array.from({ length: 3 }, () => run(operation, values))
const key = (operation: string) => `paragraph / ${operation}`
const at = (median: number, spread = 0) => ({ median, spread })
/** A local baseline for one row; metrics left out are recorded as 0. */
const baselineOf = (
  operation: string,
  timed: Timed = {},
  counters: Record<string, number> = {},
  exceptions: Exception[] = [],
): PerfBaseline => ({
  counters: { [key(operation)]: counters },
  profiles: {
    local: {
      exceptions,
      rows: {
        [key(operation)]: {
          ...(classOf(operation) === 3
            ? { totalMs: at(0) }
            : { responseMs: at(0) }),
          longTaskMaxMs: at(0),
          ...timed,
        },
      },
    },
  },
})
const check = (r: PerfRun[], baseline: PerfBaseline, profile = 'local') =>
  gate(r, baseline, profile).violations as string[]

describe('classes', () => {
  it('knows continuous input, block edits and whole-document operations', () => {
    expect(classOf('type 80 ms')).toBe(1)
    expect(classOf('enter')).toBe(2)
    expect(classOf('open')).toBe(3)
  })
  it('refuses an operation nobody classified', () => {
    expect(() => classOf('teleport')).toThrow(/teleport/)
  })
})

describe('limits', () => {
  it('judges the median of the runs, so one slow run passes', () => {
    const runs = [24, 400, 24].map((event) => run('type 80 ms', { event }))
    expect(
      check(runs, baselineOf('type 80 ms', { responseMs: at(24) })),
    ).toEqual([])
  })
  it('fails a median over the class limit, whatever the baseline', () => {
    const over = check(
      thrice('type 80 ms', { event: 56 }),
      baselineOf('type 80 ms', { responseMs: at(48, 40) }),
    )
    expect(over).toHaveLength(1)
    expect(over[0]).toMatch(/type 80 ms.*56.*50/)
  })
  it('lets a block edit take 100 ms', () => {
    const base = baselineOf('enter', { responseMs: at(88) })
    expect(check(thrice('enter', { event: 96 }), base)).toEqual([])
    expect(check(thrice('enter', { event: 104 }), base)).toHaveLength(1)
  })
  it('fails a main-thread task over 100 ms in every class', () => {
    for (const operation of ['type 80 ms', 'enter', 'open'])
      expect(
        check(
          thrice(operation, { long: 120 }),
          baselineOf(operation, { longTaskMaxMs: at(96, 40) }),
        ),
      ).toHaveLength(1)
  })
  it('reads an action the host starts from its message to the paint', () => {
    expect(
      check(
        thrice('table action', { message: 160 }),
        baselineOf('table action', { responseMs: at(90) }),
      ),
    ).toHaveLength(1)
    // Between two keys the only messages are acknowledgements.
    expect(
      check(thrice('type 80 ms', { message: 160 }), baselineOf('type 80 ms')),
    ).toEqual([])
  })
  it('judges a whole-document operation by blocking and total time', () => {
    const base = baselineOf('open', { totalMs: at(400) })
    expect(check(thrice('open', { event: 900, total: 480 }), base)).toEqual([])
    expect(check(thrice('open', { total: 2000 }), base)).toHaveLength(1)
  })
  it('says when progress has to be shown and was not checked', () => {
    const slow = gate(
      thrice('open', { total: 2000 }),
      baselineOf('open', { totalMs: at(2000) }),
      'local',
    )
    expect(slow.violations).toEqual([])
    expect(slow.notes.join()).toMatch(/2000 ms.*progress/)
  })
})

describe('baseline of a row under its limit', () => {
  const enter = (event: number, base: number, spread = 0) =>
    check(
      thrice('enter', { event }),
      baselineOf('enter', { responseMs: at(base, spread) }),
    ).length
  it('allows 16 ms, a quarter of the baseline or the recorded spread', () => {
    expect(enter(32, 16)).toBe(0)
    expect(enter(40, 16)).toBe(1)
    expect(enter(96, 80)).toBe(0)
    expect(enter(40, 16, 24)).toBe(0)
  })
  it('counts a baseline below what can be observed as the threshold', () => {
    expect(enter(24, 0)).toBe(0)
    const long = (ms: number) =>
      check(thrice('enter', { long: ms }), baselineOf('enter')).length
    expect(long(60)).toBe(0)
    expect(long(80)).toBe(1)
  })
})

describe('counters', () => {
  const base = baselineOf('enter', {}, { rootClone: 1 })
  const runs = (...n: number[]) =>
    n.map((rootClone) => run('enter', { counters: { rootClone } }))
  it('fails when the median rises above the baseline, on any machine', () => {
    expect(check(runs(1, 2, 1), base)).toEqual([])
    expect(check(runs(2, 2, 1), base)).toHaveLength(1)
    expect(check(runs(2, 2, 2), base, 'github')).toHaveLength(1)
  })
  it('fails for work the baseline never saw', () => {
    const counters = { fullGetValue: 1 }
    expect(check(thrice('enter', { counters }), base)).toHaveLength(1)
  })
  it('does not judge a counter that depends on timers', () => {
    const counters = { deltaPosts: 9, selectionWrites: 9, maxPostBytes: 9 }
    expect(check(thrice('enter', { counters }), base)).toEqual([])
  })
})

describe('incomplete results', () => {
  const base = baselineOf('enter')
  const good = run('enter', {})
  const failed = {
    ...good,
    failures: [{ place: 'x', operation: 'enter', error: 'timeout' }],
  }
  it('fails when a run misses a row, a step failed, or a baseline row is gone', () => {
    expect(check([good, good, { rows: [], failures: [] }], base)).toHaveLength(
      1,
    )
    expect(check([good, good, failed], base)).toHaveLength(1)
    expect(check(thrice('paste', {}), base).join()).toMatch(/enter/)
  })
  it('fails with fewer than three runs', () => {
    expect(check([good, good], base)).toHaveLength(1)
  })
  it('judges a machine without a timed baseline on limits, and says so', () => {
    const result = gate(thrice('enter', { event: 80 }), base, 'github')
    expect(result.violations).toEqual([])
    expect(result.notes.join()).toMatch(/github/)
    expect(check(thrice('enter', { event: 104 }), base, 'github')).toHaveLength(
      1,
    )
  })
})

describe('exceptions', () => {
  const exception = {
    row: key('open'),
    metric: 'longTaskMaxMs',
    task: '735',
    reason: 'whole render',
  }
  const base = baselineOf('open', { longTaskMaxMs: at(600) }, {}, [exception])
  it('holds an excepted row to its baseline and reports it as over the limit', () => {
    const result = gate(thrice('open', { long: 620 }), base, 'local')
    expect(result.violations).toEqual([])
    expect(result.notes.join()).toMatch(/open.*over.*735/)
    expect(check(thrice('open', { long: 800 }), base)).toHaveLength(1)
  })
  it('fails when the row no longer needs the exception', () => {
    expect(check(thrice('open', { long: 60 }), base).join()).toMatch(
      /remove the exception/,
    )
  })
  it('reports it on a machine whose baseline is not recorded yet', () => {
    const result = gate(thrice('open', { long: 900 }), base, 'github')
    expect(result.violations).toEqual([])
    expect(result.notes.join()).toMatch(/open.*over.*735/)
  })
  it('does not excuse the row on another recorded machine', () => {
    const { rows } = base.profiles.local
    const both = {
      ...base,
      profiles: { ...base.profiles, github: { rows, exceptions: [] } },
    }
    expect(check(thrice('open', { long: 620 }), both, 'github')).toHaveLength(1)
  })
})

describe('baselineFrom', () => {
  it('records medians, spreads and the largest counters, and keeps the rest', () => {
    const exception = { row: 'a', metric: 'responseMs', task: '1', reason: 'r' }
    const previous = baselineOf('enter', { responseMs: at(16) }, {}, [
      exception,
    ])
    const runs = [
      run('enter', { event: 24, counters: { rootClone: 1, deltaPosts: 5 } }),
      run('enter', { event: 40, counters: { rootClone: 2 } }),
      run('enter', { event: 32, counters: { rootClone: 1 } }),
    ]
    const github = baselineFrom(runs, previous, 'github')
    expect(github.profiles.local).toEqual(previous.profiles.local)
    expect(github.profiles.github.exceptions).toEqual([])
    expect(github.profiles.github.rows[key('enter')].responseMs).toEqual(
      at(32, 16),
    )
    expect(github.counters[key('enter')]).toEqual({ rootClone: 2 })
    const local = baselineFrom(runs, previous, 'local')
    expect(local.profiles.local.exceptions).toEqual([exception])
    expect(gate(runs, local, 'local').violations).toEqual([])
  })
  it('refuses runs with failed steps', () => {
    const bad = {
      ...run('enter', {}),
      failures: [{ place: 'x', operation: 'enter', error: 'e' }],
    }
    expect(() =>
      baselineFrom([bad, bad, bad], baselineOf('enter'), 'local'),
    ).toThrow(/failed/)
  })
})
