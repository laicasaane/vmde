// Task 735 — the sliced build of an IR or WYSIWYG edit surface.
//
// One whole `Md2VditorIRDOM(text)` plus the post passes that follow it was one task of 0.5-3.7 s on
// the measured documents. The sliced build renders the plan of util/slice-plan.ts unit by unit with
// the editor's own Lute instance (so Lute's sanitizing and the VMDE wrappers apply unchanged),
// appends each unit's nodes to the LIVE root, and yields with a macrotask once about 40 ms of work
// has accumulated. A detached build with one swap would lay out the whole document in one task
// (781 ms at factor 16); appending to the live root keeps one layout per slice.
//
// After the build the root must hold the DOM of the whole render. Three things differ between a
// unit render and the whole render, and the builder restores each of them:
// - heading ids: Lute numbers duplicate ids per call. Every heading registers an id by walking from
//   its base (`id`, `id-`, `id--`, ... until free). A custom `{#id}` keeps its rendered id but still
//   registers through the walk, so it blocks later auto ids. Within one unit Lute already walked
//   from a clean set; walking again from the unit's own result over the global set gives the whole
//   render's id, because every id the unit walked past is in the global set too.
// - table row groups: only the body rows of a later group move into the first group's table.
// - hard-break identity (editing/live-line-breaks.ts): that wrapper tags `<br>`s only when the
//   call's break count equals its markdown suffix count. The builder proves the whole render would
//   have made the same choice, or fails so the caller renders whole.
// Any other doubt throws a SliceBuildError and the caller renders the whole document instead.
import { processAfterRender } from 'vditor/src/ts/ir/process'
import { mathRender } from 'vditor/src/ts/markdown/mathRender'
import { setPadding } from 'vditor/src/ts/ui/initUI'
import { processCodeRender } from 'vditor/src/ts/util/processCode'
import { renderToc } from 'vditor/src/ts/util/toc'
import { afterRenderEvent } from 'vditor/src/ts/wysiwyg/afterRenderEvent'
import { explicitHardBreaks } from '../editing/rewrap-markdown'
import {
  planSlices,
  type SlicePlan,
  type SliceUnit,
  type TableUnit,
} from '../util/slice-plan'

export type SliceMode = 'ir' | 'wysiwyg'

export interface SliceLute {
  Md2VditorIRDOM(markdown: string): string
  Md2VditorDOM(markdown: string): string
}

export interface SliceHooks {
  /** False once a newer build or a new editor owns the surface: the build stops at its next yield. */
  isCurrent(): boolean
  /** Work per task before yielding, in ms. */
  budgetMs?: number
  now?(): number
  /** Ends the current task; the default is `macrotaskYield`. */
  yieldTask?(): Promise<void>
  /** Put the new blocks in the place of the root's old ones instead of emptying it first. */
  replace?: boolean
}

export interface SliceMetrics {
  units: number
  tasks: number
  maxTaskMs: number
  totalMs: number
}

/** A doubt the builder will not resolve itself; the caller renders the whole document. */
export class SliceBuildError extends Error {
  constructor(readonly reason: string) {
    super(`sliced build refused: ${reason}`)
    this.name = 'SliceBuildError'
  }
}

export const SLICE_BUDGET_MS = 40

const SUPERSEDED = Symbol('superseded')

/**
 * Ends the current task: input and rendering can run before the continuation. Not a MessageChannel:
 * Chromium drains a port's queue in one task, so a message posted while a port message is handled ran
 * in the same task, and several "tasks" of a build merged into one of 300 ms. The timer is the
 * fallback; nested timers wait at least 4 ms each.
 */
export function macrotaskYield(): Promise<void> {
  const { scheduler } = window as Window & {
    scheduler?: { postTask?(task: () => void): Promise<void> }
  }
  if (scheduler?.postTask) return scheduler.postTask(() => undefined)
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** Runs work items, yielding once the budget of the current task is spent. */
class TaskClock {
  tasks = 1
  maxTaskMs = 0
  private taskStart: number
  private readonly started: number
  /** True once the current task has done one work item: every task does at least one. */
  private worked = false
  constructor(private readonly hooks: SliceHooks) {
    this.started = this.now()
    this.taskStart = this.started
  }
  now(): number {
    return this.hooks.now?.() ?? performance.now()
  }
  private spent(): number {
    return this.now() - this.taskStart
  }
  /** Records that the current task did a work item. */
  didWork(): void {
    this.worked = true
  }
  /** Ends the task when `estimateMs` more work would pass the budget (always when `force`). */
  async yieldIfDue(estimateMs: number, force = false): Promise<void> {
    const spent = this.spent()
    const budget = this.hooks.budgetMs ?? SLICE_BUDGET_MS
    if (!force && (!this.worked || spent + estimateMs <= budget)) return
    this.maxTaskMs = Math.max(this.maxTaskMs, spent)
    await (this.hooks.yieldTask ?? macrotaskYield)()
    if (!this.hooks.isCurrent()) throw SUPERSEDED
    this.tasks++
    this.worked = false
    this.taskStart = this.now()
  }
  metrics(units: number): SliceMetrics {
    return {
      units,
      tasks: this.tasks,
      maxTaskMs: Math.round(Math.max(this.maxTaskMs, this.spent())),
      totalMs: Math.round(this.now() - this.started),
    }
  }
}

// The flow roots and exclusions of editing/live-line-breaks.ts `renderIdentityDom`: the breaks that
// wrapper counts against the markdown's hard-break suffixes. Keep in step with that file.
const HARD_BREAK_FLOW_ROOTS = 'p, li'
const HARD_BREAK_EXCLUDED =
  'pre, code, table, [data-type*="code"], [data-type*="html"], [data-type*="math"]'

function countIdentityBreaks(nodes: readonly Node[]): number {
  let count = 0
  for (const node of nodes) {
    if (!(node instanceof Element)) continue
    const roots = [
      ...(node.matches(HARD_BREAK_FLOW_ROOTS) ? [node] : []),
      ...Array.from(node.querySelectorAll(HARD_BREAK_FLOW_ROOTS)),
    ].filter((root) => !root.closest(HARD_BREAK_EXCLUDED))
    for (const root of roots)
      for (const br of Array.from(root.querySelectorAll('br')))
        if (
          !br.closest(HARD_BREAK_EXCLUDED) &&
          br.closest(HARD_BREAK_FLOW_ROOTS) === root
        )
          count++
  }
  return count
}

interface BreakTally {
  breaks: number
  suffixes: number
  /** A unit whose own call tagged its breaks (counts equal and above zero). */
  tagged: boolean
  /** A unit whose counts differ. */
  mismatched: boolean
}

/** Whether the whole render would make the same tagging choice as the unit calls did. */
function wholeBreakChoiceAgrees(text: string, tally: BreakTally): boolean {
  if (tally.breaks === 0 && tally.suffixes === 0) return true
  const wholeTags = tally.breaks === explicitHardBreaks(text).length
  return wholeTags
    ? !tally.mismatched && tally.suffixes === tally.breaks
    : !tally.tagged
}

const HEADINGS = 'h1, h2, h3, h4, h5, h6'

/** Re-number heading ids by Lute's rule across units (see the file comment). */
function renumberHeadings(
  nodes: readonly Node[],
  prefix: string,
  taken: Set<string>,
): void {
  const walk = (base: string): string => {
    let id = base
    while (taken.has(id)) id += '-'
    taken.add(id)
    return id
  }
  const renumber = (heading: Element) => {
    const id = heading.getAttribute('id')
    if (!heading.hasAttribute('data-block') || !id?.startsWith(prefix)) return
    const custom =
      heading.hasAttribute('data-id') ||
      heading.querySelector(':scope > [data-type="heading-id"]') !== null
    if (custom && id.charAt(prefix.length) === '#') {
      // A custom id renders unrenamed but still takes its walked id from later headings.
      walk(prefix + id.slice(prefix.length + 1))
      return
    }
    const next = walk(id)
    if (next !== id) heading.setAttribute('id', next)
  }
  for (const node of nodes) {
    if (!(node instanceof Element)) continue
    if (node.matches(HEADINGS)) renumber(node)
    for (const heading of Array.from(node.querySelectorAll(HEADINGS)))
      renumber(heading)
  }
}

type WorkItem =
  | { kind: 'blocks'; text: string; unit: SliceUnit }
  | { kind: 'table-head'; unit: TableUnit }
  | { kind: 'table-rows'; unit: TableUnit; index: number }

function workItems(units: SliceUnit[]): WorkItem[] {
  return units.flatMap((unit): WorkItem[] =>
    unit.kind === 'blocks'
      ? [{ kind: 'blocks', text: unit.text, unit }]
      : [
          { kind: 'table-head', unit },
          ...unit.rows.slice(1).map((_, index) => ({
            kind: 'table-rows' as const,
            unit,
            index: index + 1,
          })),
        ],
  )
}

/** The Markdown one work item renders: a table's row group goes with the table's header. */
function itemSource(item: WorkItem): string {
  if (item.kind === 'blocks') return item.text
  return (
    item.unit.head + item.unit.rows[item.kind === 'table-head' ? 0 : item.index]
  )
}

/** The single table a group render produced, or null. */
function onlyTable(holder: Element): HTMLTableElement | null {
  const element = holder.firstElementChild
  if (
    holder.childNodes.length !== 1 ||
    !(element instanceof HTMLTableElement) ||
    !element.tHead ||
    element.tBodies.length !== 1
  )
    return null
  return element
}

/** The blocks a replacing build takes away as it goes: as much old text as new text was put in, so the
 *  root keeps about its height and never shows an empty or half document. */
class OldBlocks {
  private readonly nodes: ChildNode[]
  private readonly ends: number[] = []
  private next = 0

  constructor(private readonly root: HTMLElement) {
    this.nodes = Array.from(root.childNodes)
    let total = 0
    for (const node of this.nodes) {
      total += (node.textContent?.length ?? 0) + 1
      this.ends.push(total)
    }
  }

  insertBefore(nodes: Node[]): void {
    const fragment = this.root.ownerDocument.createDocumentFragment()
    fragment.append(...nodes)
    this.root.insertBefore(fragment, this.nodes[this.next] ?? null)
  }

  removeUpTo(share: number): void {
    const limit = share >= 1 ? Infinity : share * (this.ends.at(-1) ?? 0)
    while (this.next < this.nodes.length && this.ends[this.next] <= limit)
      this.nodes[this.next++].remove()
  }
}

/**
 * Render a sliced plan into `root` (emptied first). Resolves with the metrics, or null when the build
 * was superseded. Throws SliceBuildError (or Lute's own error) when the result could differ from the
 * whole render; the root then holds a partial document the caller must replace.
 */
export async function buildSlicedDom(
  lute: SliceLute,
  mode: SliceMode,
  root: HTMLElement,
  text: string,
  units: SliceUnit[],
  hooks: SliceHooks,
): Promise<SliceMetrics | null> {
  if (units.map((unit) => unit.text).join('') !== text)
    throw new SliceBuildError('plan')
  const render =
    mode === 'ir'
      ? (markdown: string) => lute.Md2VditorIRDOM(markdown)
      : (markdown: string) => lute.Md2VditorDOM(markdown)
  const prefix = `${mode}-`
  const taken = new Set<string>()
  const tally: BreakTally = {
    breaks: 0,
    suffixes: 0,
    tagged: false,
    mismatched: false,
  }
  const tables = new Map<
    TableUnit,
    { body: HTMLTableSectionElement; head: string }
  >()
  const parse = (html: string): HTMLElement => {
    // The root's own tag: the same fragment-parsing context as Vditor's `root.innerHTML = html`.
    const holder = root.ownerDocument.createElement(root.tagName)
    holder.innerHTML = html
    return holder
  }
  const account = (nodes: Node[], source: string, canTag: boolean) => {
    const breaks = countIdentityBreaks(nodes)
    const suffixes = explicitHardBreaks(source).length
    tally.breaks += breaks
    tally.suffixes += suffixes
    if (breaks !== suffixes) tally.mismatched = true
    else if (canTag && breaks > 0) tally.tagged = true
  }
  const old = hooks.replace ? new OldBlocks(root) : undefined
  const append = (...nodes: Node[]) => {
    if (old) old.insertBefore(nodes)
    else root.append(...nodes)
  }
  const appendBlocks = (source: string) => {
    const nodes = Array.from(parse(render(source)).childNodes)
    renumberHeadings(nodes, prefix, taken)
    account(nodes, source, true)
    append(...nodes)
  }
  const appendTableHead = (unit: TableUnit, source: string) => {
    const table = onlyTable(parse(render(source)))
    if (!table?.tHead) {
      // Not a table on its own (a header the delimiter does not match): render the unit whole.
      appendBlocks(unit.text)
      return
    }
    tables.set(unit, { body: table.tBodies[0], head: table.tHead.outerHTML })
    account([table], unit.text, false)
    append(table)
  }
  const appendTableRows = (unit: TableUnit, source: string) => {
    const live = tables.get(unit)
    if (!live) return // The head group rendered the whole unit already.
    const table = onlyTable(parse(render(source)))
    if (!table?.tHead || table.tHead.outerHTML !== live.head)
      throw new SliceBuildError('table')
    live.body.append(...Array.from(table.tBodies[0].rows))
  }
  const appendItem = (item: WorkItem, source: string) => {
    if (item.kind === 'blocks') appendBlocks(source)
    else if (item.kind === 'table-head') appendTableHead(item.unit, source)
    else appendTableRows(item.unit, source)
  }
  const clock = new TaskClock(hooks)
  let msPerChar = 0
  if (!old) root.replaceChildren()
  let done = 0
  try {
    for (const item of workItems(units)) {
      const source = itemSource(item)
      await clock.yieldIfDue(msPerChar * source.length)
      const started = clock.now()
      appendItem(item, source)
      done += source.length
      old?.removeUpTo(done / text.length)
      clock.didWork()
      const spent = clock.now() - started
      msPerChar = Math.max(msPerChar, spent / Math.max(1, source.length))
    }
    old?.removeUpTo(1)
    await clock.yieldIfDue(0)
    if (!wholeBreakChoiceAgrees(text, tally))
      throw new SliceBuildError('hard-breaks')
  } catch (error) {
    if (error === SUPERSEDED) return null
    throw error
  }
  return clock.metrics(units.length)
}

/** The Vditor internals the post passes use (`vditor.vditor`). */
type InnerVditor = Parameters<typeof processAfterRender>[0]

// No Undo entry: the caller takes the base entry once the surface is complete (`resetHistory`).
const RENDER_OPTIONS = {
  enableAddUndoStack: false,
  enableHint: false,
  enableInput: false,
}

/**
 * The passes Vditor's `setValue` and `setEditMode` run after their `innerHTML`, each once and each in
 * its own task (never in a render slice's task): code previews (budgeted), the after-render pass, `setPadding` (a forced layout), then the ToC and outline. Resolves false when
 * superseded.
 */
export async function runSlicePostPasses(
  vditor: InnerVditor,
  mode: SliceMode,
  hooks: SliceHooks,
): Promise<boolean> {
  const clock = new TaskClock(hooks)
  const root = vditor[mode].element
  try {
    await clock.yieldIfDue(0, true)
    const previews = Array.from(
      root.querySelectorAll<HTMLElement>(
        `.vditor-${mode}__preview[data-render='2']`,
      ),
    )
    let msPerPreview = 0
    for (const preview of previews) {
      await clock.yieldIfDue(msPerPreview)
      const started = clock.now()
      processCodeRender(preview, vditor)
      // renderDomByMd's own step: the WYSIWYG source of a rendered preview is hidden.
      if (mode === 'wysiwyg')
        preview.previousElementSibling?.setAttribute('style', 'display:none')
      clock.didWork()
      msPerPreview = Math.max(msPerPreview, clock.now() - started)
    }
    await clock.yieldIfDue(0, true)
    if (mode === 'ir') processAfterRender(vditor, RENDER_OPTIONS)
    else afterRenderEvent(vditor, RENDER_OPTIONS)
    await clock.yieldIfDue(0, true)
    setPadding(vditor)
    await clock.yieldIfDue(0, true)
    if (mode === 'wysiwyg') vditor.wysiwyg.popover.style.display = 'none'
    for (const toc of Array.from(
      root.querySelectorAll<HTMLElement>('.vditor-toc'),
    ))
      mathRender(toc, {
        cdn: vditor.options.cdn,
        math: vditor.options.preview.math,
      })
    renderToc(vditor)
  } catch (error) {
    if (error === SUPERSEDED) return false
    throw error
  }
  return true
}

export type SliceOutcome =
  | { status: 'superseded' }
  | { status: 'complete'; plan: 'sliced'; metrics: SliceMetrics }
  | { status: 'complete'; plan: 'whole'; reason: string }

/** The public Vditor instance the builder drives (`window.vditor`). */
interface SliceHost {
  vditor?: InnerVditor & { lute?: SliceLute; currentMode?: string }
  setValue(markdown: string): void
}

/**
 * Build the `mode` surface of `host` from `text`: the sliced build and its post passes, or, when the
 * plan says the text must render whole, one `setValue` in its own task. Throws when the sliced result
 * could differ from the whole render; the caller then renders whole (see vditor-init.ts).
 */
export async function sliceRender(
  host: SliceHost,
  mode: SliceMode,
  text: string,
  hooks: SliceHooks,
  plan: SlicePlan = planSlices(text),
): Promise<SliceOutcome> {
  const vditor = host.vditor
  const lute = vditor?.lute
  if (!vditor || !lute || vditor.currentMode !== mode)
    throw new SliceBuildError('editor')
  // The build never shares the task of its caller (the Lute load and `after()` at an open).
  await (hooks.yieldTask ?? macrotaskYield)()
  if (!hooks.isCurrent()) return { status: 'superseded' }
  if (plan.kind === 'whole') {
    host.setValue(text)
    return { status: 'complete', plan: 'whole', reason: plan.reason }
  }
  const metrics = await buildSlicedDom(
    lute,
    mode,
    vditor[mode].element,
    text,
    plan.units,
    hooks,
  )
  if (!metrics || !(await runSlicePostPasses(vditor, mode, hooks)))
    return { status: 'superseded' }
  return { status: 'complete', plan: 'sliced', metrics }
}
