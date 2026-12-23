// Task 643 — open timings for the real-VS-Code timing spec. `window.__vmdeOpenMetrics` is read by
// tests only; the product never reads it back except to notice that a render has completed
// (nav/reading-position.ts). Times are `performance.now()` of the webview document.
export interface OpenMetrics {
  /** The `init` message reached the webview. */
  initReceivedMs?: number
  /** Which surface the document opened in. */
  surface?: string
  /** Content is in the DOM and visible. */
  contentVisibleMs?: number
  /** The open's rendering work has finished. */
  completeMs?: number
  /** Preview: time to plan the chunks, and to render the first one. */
  renderStartMs?: number
  planMs?: number
  firstUnitMs?: number
  previewChunks?: number
  previewMaxChunkMs?: number
  /** Task 735: how the edit surface was built: `sliced`, `whole` (the plan or a fallback said so). */
  slicePlan?: 'sliced' | 'whole'
  /** Task 735: why the surface was rendered whole (`defs`, `toc`, or a refused build's reason). */
  sliceWholeReason?: string
  sliceUnits?: number
  /** Tasks the slice build took (post passes not counted), and the longest of them (ms). */
  sliceTasks?: number
  sliceMaxTaskMs?: number
  /** Inputs the build gate refused during the open (typed text included). */
  sliceRefusedInputs?: number
}

type MetricsWindow = Window & { __vmdeOpenMetrics?: OpenMetrics }

export const openClock = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now()

/** Add fields to the current open's metrics. */
export function recordOpenMetrics(fields: OpenMetrics): void {
  const target = window as MetricsWindow
  target.__vmdeOpenMetrics = { ...target.__vmdeOpenMetrics, ...fields }
}

/** Start the metrics of a new open (an `init`), dropping the previous open's. */
export function resetOpenMetrics(fields: OpenMetrics): void {
  ;(window as MetricsWindow).__vmdeOpenMetrics = { ...fields }
}

/** Record `field` as the time of the second animation frame from now: the first frame has run its
 *  style and layout work for the DOM written so far, so the time means "painted", not "in the DOM".
 *  Every surface uses it, so open times compare like with like. */
export function recordAfterPaint(field: 'contentVisibleMs' | 'completeMs') {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => recordOpenMetrics({ [field]: openClock() })),
  )
}

/** Task 735: the last IR <-> WYSIWYG switch (boot/sliced-switch.ts), read by the real-VS-Code spec. */
export interface SwitchMetrics {
  /** Counts the switches the sliced path considered; a spec waits for it to move. */
  switch?: number
  from?: string
  to?: string
  /** `sliced`, or `whole` (below the threshold the sliced path never records). */
  plan?: 'sliced' | 'whole'
  wholeReason?: string
  /** Where the switch text came from; `whole` is the old surface's `getValue`. */
  switchTextSource?: 'model' | 'proof' | 'cache' | 'whole'
  units?: number
  /** Build tasks and the longest of them (ms), the preview and record passes not counted. */
  tasks?: number
  maxSliceMs?: number
  /** Inputs the gate refused during the switch (typed text included). */
  refusedInputs?: number
  outcome?: 'committed' | 'cancelled' | 'superseded' | 'fallback'
  clickMs?: number
  commitMs?: number
  completeMs?: number
}

type SwitchMetricsWindow = Window & { __vmdeSwitchMetrics?: SwitchMetrics }

/** Add fields to the last switch's metrics; `start` begins a new switch's record. */
export function recordSwitchMetrics(
  fields: SwitchMetrics,
  start = false,
): void {
  const target = window as SwitchMetricsWindow
  const previous = target.__vmdeSwitchMetrics
  target.__vmdeSwitchMetrics = start
    ? { ...fields, switch: (previous?.switch ?? 0) + 1 }
    : { ...previous, ...fields }
}
