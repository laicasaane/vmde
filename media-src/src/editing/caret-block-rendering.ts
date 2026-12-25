// The block that holds the caret must be rendered when a key acts natively.
//
// A large document skips rendering off-screen blocks (`content-visibility: auto`, main.css). The
// browser decides whether a NEW block is on screen in its next frame; until then the block counts as
// skipped and has no caret positions. Vditor replaces the whole list around the caret on each typed
// key in WYSIWYG, so a second key that came before the next frame was inserted at the nearest rendered
// position: in another block (measured in real VS Code: `Q`, 62 ms after `X`, landed in the paragraph
// below the list). Before a key's native effect, a block not seen here yet is therefore shown with an
// inline `content-visibility: visible`, which goes away two frames later, when the browser has decided.
//
// Bubble phase on the window: Vditor's own keydown and beforeinput work (the first-position Undo
// snapshot) has run, so no snapshot holds the inline style.
import { writeQuietly } from '../util/mutation-impact'
import { activeModeElement } from '../util/source-map'

const LARGE_DOC_CLASS = 'vmde-large-doc'

function topBlockOf(root: HTMLElement, node: Node | null): HTMLElement | null {
  let block = node
  while (block && block.parentNode !== root) block = block.parentNode
  return block instanceof HTMLElement ? block : null
}

export function installCaretBlockRendering(
  win: Window,
  getVditor: () => unknown,
): () => void {
  const doc = win.document
  const seen = new WeakSet<HTMLElement>()

  const release = (block: HTMLElement): void =>
    writeQuietly(() => {
      block.style.removeProperty('content-visibility')
      if (block.getAttribute('style') === '') block.removeAttribute('style')
    })

  const show = (block: HTMLElement): void => {
    if (seen.has(block)) return
    seen.add(block)
    writeQuietly(() => block.style.setProperty('content-visibility', 'visible'))
    win.requestAnimationFrame(() =>
      win.requestAnimationFrame(() => release(block)),
    )
  }

  const beforeNativeEffect = (event: Event): void => {
    if (event.defaultPrevented) return
    if (!doc.body.classList.contains(LARGE_DOC_CLASS)) return
    const root = activeModeElement(getVditor())
    const selection = doc.getSelection()
    if (!root || !selection?.rangeCount) return
    for (const node of [selection.anchorNode, selection.focusNode]) {
      const block = topBlockOf(root, node)
      if (block) show(block)
    }
  }

  win.addEventListener('keydown', beforeNativeEffect)
  win.addEventListener('beforeinput', beforeNativeEffect)
  return () => {
    win.removeEventListener('keydown', beforeNativeEffect)
    win.removeEventListener('beforeinput', beforeNativeEffect)
  }
}
