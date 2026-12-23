import { writeFileSync } from 'node:fs'
import path from 'node:path'
import type { wf } from '../webview-helpers'

// Row measurement shared by the latency probes (Task 740): Event Timing durations, long tasks and
// the webview's edit counters over one operation plus the 3 s after it. A row holds operation names,
// places and numbers only, never document text.

type Frame = ReturnType<typeof wf>

const EVENT_THRESHOLD_MS = 16

export interface LatencyRow {
  operation: string
  place: string
  /** keydown-to-second-frame samples (second column). */
  frames: number
  frameMedianMs: number
  frameMaxMs: number
  /** Event Timing entries at or over the threshold. */
  eventCount: number
  eventMaxMs: number
  longTaskCount: number
  longTaskMs: number
  longTaskMaxMs: number
  /** Longest time from a host message to the second frame after it: the response time of an action
   * the host starts, which has no input event in the webview. */
  messageMaxMs: number
  /** From the trigger to the completion the probe waited for. */
  totalMs?: number
  /** The edit counters over the operation, when the webview installed them. */
  counters?: Record<string, number>
}

export interface FailedStep {
  place: string
  operation: string
  error: string
}

interface Samples {
  samples: number[]
  events: number[]
  long: number[]
  messages: number[]
}
type LatencyWindow = Window & { __lat?: Samples }

/** Observe every page opened after this call from its first script on. Opening is one of the measured
 * operations, and by the time a spec can reach the webview the bundle has already run. */
export const observeLatency = (workbox: import('@playwright/test').Page) =>
  workbox.context().addInitScript((threshold: number) => {
    const w = window as LatencyWindow
    if (w.__lat) return
    w.__lat = { samples: [], events: [], long: [], messages: [] }
    const observe = (type: string, into: 'events' | 'long') =>
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          w.__lat?.[into].push(entry.duration)
      }).observe({ type, durationThreshold: threshold } as never)
    observe('longtask', 'long')
    observe('event', 'events')
  }, EVENT_THRESHOLD_MS)

/** Time keys and host messages to the second frame after them. Separate from observeLatency: VS Code
 * writes the webview document after the init script ran, which drops listeners but not observers. */
export const listenLatency = (frame: Frame) =>
  frame.locator('body').evaluate(() => {
    const untilPainted = (into: 'samples' | 'messages') => () => {
      const start = performance.now()
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          (window as LatencyWindow).__lat?.[into].push(
            performance.now() - start,
          ),
        ),
      )
    }
    window.addEventListener('keydown', untilPainted('samples'), true)
    window.addEventListener('message', untilPainted('messages'), true)
  })

/** Wait 3 s after the operation (long tasks and late Event Timing entries), then read and clear. */
export const takeLatency = (frame: Frame) =>
  frame.locator('body').evaluate(async () => {
    await new Promise((r) => setTimeout(r, 3000))
    const w = window as LatencyWindow
    if (!w.__lat) throw new Error('the latency observers are not installed')
    const { samples, events, long, messages } = w.__lat
    w.__lat = { samples: [], events: [], long: [], messages: [] }
    const sorted = [...samples].sort((a, b) => a - b)
    const pick = (q: number) =>
      Math.round(
        sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ??
          -1,
      )
    return {
      frames: samples.length,
      frameMedianMs: pick(0.5),
      frameMaxMs: Math.round(sorted.at(-1) ?? -1),
      eventCount: events.length,
      eventMaxMs: Math.round(Math.max(0, ...events)),
      longTaskCount: long.length,
      longTaskMs: Math.round(long.reduce((a, b) => a + b, 0)),
      longTaskMaxMs: Math.round(Math.max(0, ...long)),
      messageMaxMs: Math.round(Math.max(0, ...messages)),
    }
  })

/** Zero the edit counters before an operation; false when the webview did not install them. */
export const resetCounters = (frame: Frame, markdownLength: number) =>
  frame.locator('body').evaluate((_body, length) => {
    const counters = (window as any).__vmdeEditCounters
    if (!counters) return false
    counters.reset(length)
    return true
  }, markdownLength)

export const readCounters = (frame: Frame) =>
  frame.locator('body').evaluate(() => {
    const counters = (window as any).__vmdeEditCounters ?? {}
    return Object.fromEntries(
      Object.entries(counters).filter(([, v]) => typeof v === 'number'),
    ) as Record<string, number>
  })

/** One failed step must not end a run: keep the first line of the message only (a locator call log
 * quotes page text). */
export function failedStep(
  place: string,
  operation: string,
  error: unknown,
): FailedStep {
  const message = error instanceof Error ? error.message : String(error)
  return { place, operation, error: message.split('\n')[0].slice(0, 120) }
}

/** Hand a run to scripts/perf-tier.mjs, which names the folder in VMDE_PERF_DIR. */
export function writeTierRun(
  probe: 'edit' | 'operation',
  index: number,
  run: { rows: LatencyRow[]; failures: FailedStep[] },
) {
  if (!process.env.VMDE_PERF_DIR) return
  writeFileSync(
    path.join(process.env.VMDE_PERF_DIR, `${probe}-${index}.json`),
    JSON.stringify(run),
  )
}
