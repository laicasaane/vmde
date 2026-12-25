// Task 735 — the input gate of a sliced build (diagrams/sliced-render.ts).
//
// While an edit surface is built in slices the document in the DOM is partial. `sessionState.streaming`
// already keeps edit sync, host commands, host updates and the text model away from it (as for the
// large-file stream), but it does not stop the document- and window-level key handlers (the unit
// engine owns Undo at keydown), toolbar buttons or clipboard events. This gate refuses those in the
// capture phase of `window`, before any other listener: main.ts installs it first (review L2), and a
// same-target capture listener runs in registration order.
//
// Typed printable text is not lost (review L1): the gate records it and the lock's release replays it
// once with `execCommand('insertText')` at the restored caret, so it takes the normal input path
// (Undo seed, edit sync). Backspace removes the last recorded character. Any other refused edit (Enter,
// Delete, a chord, paste, composition) ends the recording, so the replay is always the start of what
// the user typed and never joins text around a missing part. Navigation keys and the workbench chords
// (save, palette, close, copy) pass. A mode chosen in the toolbar meanwhile is kept and applied after the release.
import { writeSelection } from '../util/selection-write'
import { sessionState } from './editor-session-state'

interface LockState {
  abandon: () => void
  root: HTMLElement | null
  /** The recorded text, one entry per user-perceived character. */
  typed: string[]
  /** Set by the first edit that cannot be replayed; nothing is recorded after it. */
  recordingEnded: boolean
  refused: number
  /** The last click on the prerender overlay or on the partial surface, as a text position. */
  click: AimedText | null
  /** Task 735: the lock of a mode switch (boot/sliced-switch.ts); see `acquireBuildLock`. */
  modeSwitch: boolean
  /** The edit mode chosen in the toolbar during the build; `applyMode` clicks it after the release. */
  chosenMode: string | null
}

/** A place in the text: the overlay and the finished surface hold the same rendered blocks, but not at
 *  the same height (the front matter's controls add 28 px), so coordinates do not carry over. */
interface AimedText {
  block: number
  offset: number
  text: string
}

const withoutZwsp = (text: string): string => text.replace(/\u200b/g, '')

function aimedText(event: MouseEvent, root: Element): AimedText | null {
  const range = root.ownerDocument.caretRangeFromPoint?.(
    event.clientX,
    event.clientY,
  )
  if (!range) return null
  const blocks = Array.from(root.children)
  const block = blocks.findIndex((el) => el.contains(range.startContainer))
  if (block === -1) return null
  const before = root.ownerDocument.createRange()
  before.selectNodeContents(blocks[block])
  before.setEnd(range.startContainer, range.startOffset)
  return {
    block,
    offset: withoutZwsp(before.toString()).length,
    text: withoutZwsp(blocks[block].textContent ?? ''),
  }
}

/** The same place in the finished surface, or null when that block shows other text. */
function rangeOfAimed(aimed: AimedText, root: HTMLElement): Range | null {
  const block = root.children[aimed.block]
  if (!block || withoutZwsp(block.textContent ?? '') !== aimed.text) return null
  const doc = root.ownerDocument
  const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  let left = aimed.offset
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = (node as Text).data
    if (withoutZwsp(data).length < left) {
      left -= withoutZwsp(data).length
      continue
    }
    if (node.parentElement?.closest('[contenteditable="false"]')) return null
    let at = 0
    for (; left > 0; at++) if (data[at] !== '\u200b') left--
    const range = doc.createRange()
    range.setStart(node, at)
    range.collapse(true)
    return range
  }
  return null
}

/** Ends the overlay's own key scrolling (chrome/prerender-overlay.ts): a typed space must not page it. */
const stopOverlayKeys = () =>
  (
    window as Window & { __vmdeScroll?: { stopKeys?: () => void } }
  ).__vmdeScroll?.stopKeys?.()

let held: LockState | null = null

/** Keys that move or scroll but never edit. */
const CARET_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
])
const NAVIGATION_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'Escape',
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
])
/** Ctrl/Cmd chords that reach the workbench and do not edit: save, palette, close, new, open, copy,
 *  select all, settings, terminal, editor tabs. */
const WORKBENCH_CHORD_KEYS = new Set([
  's',
  'p',
  'w',
  'n',
  'o',
  'c',
  'a',
  ',',
  '`',
  'tab',
  'pageup',
  'pagedown',
])

const isTextField = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement

/** True when the event belongs to a field of its own (the Find widget, a toolbar dialog), not to the
 *  document being built. */
function ownField(event: Event, state: LockState): boolean {
  const target = event.target
  if (!isTextField(target)) return false
  return !(target instanceof Node && state.root?.contains(target))
}

function refuse(event: Event, state: LockState): void {
  event.preventDefault()
  event.stopImmediatePropagation()
  state.refused++
}

/** The character that `event` types, or null. AltGr sets Ctrl and Alt on Windows; a macOS Option
 *  character is indistinguishable from an Alt chord and is refused. */
function typedCharacter(event: KeyboardEvent): string | null {
  // One user-perceived character: an astral one is two UTF-16 units.
  if (Array.from(event.key).length !== 1) return null
  if (event.getModifierState('AltGraph')) return event.key
  return event.ctrlKey || event.metaKey || event.altKey ? null : event.key
}

/** Records what the refused `event` typed, or ends the recording when it cannot be replayed. */
function record(event: KeyboardEvent, state: LockState): void {
  if (state.recordingEnded) return
  const character = typedCharacter(event)
  if (character !== null) state.typed.push(character)
  else if (event.key !== 'Backspace' || !state.typed.pop())
    state.recordingEnded = true
}

/** True for a key that must reach the page or the workbench: it never edits the document. */
function passes(event: KeyboardEvent, state: LockState): boolean {
  const inRoot =
    event.target instanceof Node && state.root?.contains(event.target)
  const chord = event.ctrlKey || event.metaKey
  // Tab indents a list item in the document; elsewhere it moves the focus.
  if (event.key === 'Tab') return chord || !inRoot
  if (chord && WORKBENCH_CHORD_KEYS.has(event.key.toLowerCase()))
    return !event.getModifierState('AltGraph')
  if (/^F\d{1,2}$/.test(event.key)) return true
  // With Alt, Ctrl or Cmd the arrows move blocks and table rows.
  return (
    NAVIGATION_KEYS.has(event.key) &&
    !(CARET_KEYS.has(event.key) && (event.altKey || chord))
  )
}

function onKeydown(event: KeyboardEvent): void {
  const state = held
  if (!state || ownField(event, state)) return
  const composing =
    event.isComposing || event.key === 'Process' || event.keyCode === 229
  if (!composing && passes(event, state)) {
    // The caret leaves the place that the recorded text belongs to.
    if (CARET_KEYS.has(event.key) && (state.click || state.typed.length))
      state.recordingEnded = true
    return
  }
  if (composing) state.recordingEnded = true
  else record(event, state)
  if (state.click) stopOverlayKeys()
  refuse(event, state)
}

function onEditEvent(event: Event): void {
  const state = held
  if (!state || ownField(event, state)) return
  state.recordingEnded = true
  refuse(event, state)
}

/** The toolbar's edit-mode menu button, and the mode choices in its panel. */
const MODE_MENU = '.vditor-toolbar [data-type="edit-mode"]'
const MODE_CHOICE = '.vditor-toolbar [data-mode]'
const OVERLAY = '#vmde-prerender'

/** Keeps the mode chosen by `choice` (the last one wins) and closes the panel, as the choice itself does. */
function keepMode(choice: HTMLElement, state: LockState): void {
  state.chosenMode = choice.dataset.mode ?? null
  if (choice.parentElement) choice.parentElement.style.display = 'none'
}

/** Clicks the kept mode in a task of its own, after the owner of the build finished its work. A build
 *  that holds the editor by then keeps the choice in turn. */
function applyMode(mode: string): void {
  setTimeout(() => {
    const choices = Array.from(
      document.querySelectorAll<HTMLElement>(
        `${MODE_CHOICE}[data-mode="${mode}"]`,
      ),
    )
    choices.find((choice) => !choice.closest(OVERLAY))?.click()
  }, 0)
}

/** Opens or closes the mode menu of the overlay's toolbar. That toolbar is a copy without listeners
 *  (chrome/prerender-overlay.ts) and covers the real one until the open is complete. */
function toggleCopiedMenu(button: Element): void {
  const panel = button.parentElement?.querySelector<HTMLElement>('.vditor-hint')
  if (!panel || button.classList.contains('vditor-menu--disabled')) return
  const open = panel.style.display !== 'block'
  panel.style.display = open ? 'block' : 'none'
  // The side as Vditor picks it (toolbar/setToolbar.ts `toggleSubMenu`).
  const toolbar = button.closest('.vditor-toolbar') ?? button
  const room =
    toolbar.getBoundingClientRect().right - button.getBoundingClientRect().right
  panel.classList.toggle('vditor-panel--left', open && room < 250)
}

/** True for a press the edit-mode menu may handle now. A choice made during any other build than a mode
 *  switch is kept instead, and refused like the rest of the toolbar. */
function passesToModeMenu(
  event: Event,
  target: Element,
  state: LockState,
): boolean {
  // The menu writes nothing into the document, so it opens during any build.
  const menu = target.closest(MODE_MENU)
  if (menu) {
    if (menu.closest(OVERLAY) && event.type === 'click') toggleCopiedMenu(menu)
    return true
  }
  const choice = target.closest<HTMLElement>(MODE_CHOICE)
  if (!choice) return false
  // During a mode switch the choice reaches Vditor, so a second click can cancel the switch or take
  // Source (boot/sliced-switch.ts decides what it does).
  if (state.modeSwitch) return true
  if (event.type === 'click') keepMode(choice, state)
  return false
}

function onPointer(event: Event): void {
  const state = held
  const target = event.target
  if (!state || !(target instanceof Element)) return
  if (passesToModeMenu(event, target, state)) return
  const overlay = target.closest(OVERLAY)
  const inRoot = state.root?.contains(target) ?? false
  // The partial surface takes no press: Vditor would toggle a checkbox or open a marker in it.
  if (inRoot || target.closest('.vditor-toolbar')) refuse(event, state)
  const surface = overlay?.querySelector('.vditor-reset') ?? state.root
  if (event.type !== 'mousedown' || !surface || !(overlay || inRoot)) return
  // Task 735: a press on the old surface of a switch aims at nothing in the new one (its blocks show
  // other text), so like any edit that cannot be replayed it ends the recording.
  if (state.modeSwitch) {
    state.recordingEnded = true
    return
  }
  // Recorded text stays with the place it was typed at.
  if (state.typed.length) state.recordingEnded = true
  else state.click = aimedText(event as MouseEvent, surface)
}

/** An input method can start without a keydown and its input cannot be prevented, so the root loses
 *  the focus instead, which ends the composition. */
function onCompositionStart(event: Event): void {
  const state = held
  if (!state || ownField(event, state)) return
  state.recordingEnded = true
  refuse(event, state)
  state.root?.blur()
}

const EDIT_EVENTS = [
  'beforeinput',
  'paste',
  'cut',
  'drop',
  'dragstart',
] as const
const POINTER_EVENTS = ['pointerdown', 'mousedown', 'click'] as const

/** Install the gate on `win` (boot/main.ts, before any other window-capture listener). */
export function installBuildGate(win: Window = window): () => void {
  win.addEventListener('keydown', onKeydown, true)
  for (const type of EDIT_EVENTS) win.addEventListener(type, onEditEvent, true)
  for (const type of POINTER_EVENTS) win.addEventListener(type, onPointer, true)
  win.addEventListener('compositionstart', onCompositionStart, true)
  return () => {
    win.removeEventListener('keydown', onKeydown, true)
    for (const type of EDIT_EVENTS)
      win.removeEventListener(type, onEditEvent, true)
    for (const type of POINTER_EVENTS)
      win.removeEventListener(type, onPointer, true)
    win.removeEventListener('compositionstart', onCompositionStart, true)
  }
}

/** True while a sliced build holds the editor. */
export function buildLocked(): boolean {
  return held !== null
}

/** Gives up the lock of whatever build holds the editor: a new init replaces the surface. */
export function abandonBuildLock(): void {
  held?.abandon()
}

export interface BuildLock {
  /** True while this lock is the one held. */
  readonly current: boolean
  /** Ends the `streaming` suppression (edit sync, host updates) while the gate keeps refusing
   *  input: the text model and the incremental seed only start without it. */
  endStreaming(): void
  /** Unlocks the editor and replays the typed text at the caret the user aimed at. */
  release(): void
  /** Unlocks without a replay: the build was superseded and its surface is gone or replaced. */
  abandon(): void
  /** Task 735: the gate now holds `root` (a switch's new surface at its commit); the replay goes there. */
  retarget(root: HTMLElement): void
  /** Inputs refused so far (typed text included). */
  readonly refused: number
}

function lockRoot(root: HTMLElement): void {
  // `contenteditable` stays true: it is an inherited property, so writing it back on the finished
  // root restyled every descendant (108 ms at factor 4 and 335 ms at factor 16, and as much again
  // in the next frame). The listeners of this gate alone keep the root read-only.
  root.classList.add('vmde-streaming')
  root.setAttribute('aria-busy', 'true')
}

function unlockRoot(root: HTMLElement | null): void {
  if (!root) return
  root.classList.remove('vmde-streaming')
  root.removeAttribute('aria-busy')
}

/** The caret the user aimed at: the click on the overlay, else a selection already in the root. Null when
 *  there is none: text typed without a caret has no target, as on the whole open. */
function aimedRange(state: LockState, root: HTMLElement): Range | null {
  const doc = root.ownerDocument
  if (state.click) return rangeOfAimed(state.click, root)
  const selection = doc.getSelection()
  const current = selection?.rangeCount ? selection.getRangeAt(0) : null
  return current && root.contains(current.startContainer) ? current : null
}

function restoreCaret(state: LockState, root: HTMLElement): boolean {
  const range = aimedRange(state, root)
  if (!range) return false
  // Focus first, then write the range: focusing an editable host may move the selection.
  root.focus({ preventScroll: true })
  return writeSelection(range)
}

/** Inserts `text` as typing does. `execCommand` fires no `beforeinput`, but the text model proves the
 *  touched block on it (bridge/unit-schedule.ts): without the proof the first post was the whole
 *  document in canonical form, which padded every table of the file. */
function insertTyped(root: HTMLElement, text: string): void {
  const typing = new InputEvent('beforeinput', {
    bubbles: true,
    cancelable: true,
    inputType: 'insertText',
    data: text,
  })
  if (root.dispatchEvent(typing))
    root.ownerDocument.execCommand('insertText', false, text)
}

/**
 * Take the gate for a build of `root`. A lock still held by an older build is abandoned. Task 735:
 * `modeSwitch` holds the visible old surface of a mode switch while the new one is built under it: the
 * toolbar's mode choice keeps working, and `retarget` moves the lock to the new surface at the commit.
 */
export function acquireBuildLock(
  root: HTMLElement | null | undefined,
  options: { modeSwitch?: boolean } = {},
): BuildLock {
  const previous = held
  if (previous) {
    unlockRoot(previous.root)
    held = null
  }
  const state: LockState = {
    abandon: () => {
      drop()
    },
    root: root ?? null,
    typed: [],
    recordingEnded: false,
    refused: 0,
    click: null,
    modeSwitch: options.modeSwitch === true,
    chosenMode: null,
  }
  held = state
  sessionState.streaming = true
  sessionState.surfaceBuilding = true
  if (root) lockRoot(root)
  const isCurrent = () => held === state
  const drop = (): boolean => {
    if (!isCurrent()) return false
    held = null
    sessionState.streaming = false
    sessionState.surfaceBuilding = false
    unlockRoot(state.root)
    return true
  }
  return {
    get current() {
      return isCurrent()
    },
    get refused() {
      return state.refused
    },
    endStreaming() {
      if (isCurrent()) sessionState.streaming = false
    },
    release() {
      const text = state.typed.join('')
      if (!drop()) return
      if (state.chosenMode) applyMode(state.chosenMode)
      if (!state.root || !(text || state.click)) return
      if (restoreCaret(state, state.root) && text) insertTyped(state.root, text)
    },
    abandon: state.abandon,
    retarget(next) {
      if (!isCurrent()) return
      unlockRoot(state.root)
      state.root = next
      state.click = null
      lockRoot(next)
    },
  }
}
