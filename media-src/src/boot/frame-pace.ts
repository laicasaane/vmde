// Task 735 — the pause between two held observers of a sliced build. A decorator over a large document
// takes a task of its own, with the frame work it scheduled behind it (the decorators coalesce per
// frame). Cheap ones share a task: a frame for each of about 40 observers added 0.7 s to a small switch.
import { macrotaskYield } from '../diagrams/sliced-render'

/** Work up to this long goes on in the same task. */
const SHARED_MS = 12

/** The next rendering opportunity. A hidden webview runs no frames: the timer goes on there. */
export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 100)
    requestAnimationFrame(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

interface FramePaceDeps {
  nextFrame(): Promise<void>
  yieldTask(): Promise<void>
  now(): number
}

const defaultDeps: FramePaceDeps = {
  nextFrame,
  yieldTask: macrotaskYield,
  now: () => performance.now(),
}

/** Resolves `isCurrent()`, after a frame and a new task once the shared time is spent. The first call
 *  always waits: the task that made the pace is not its own. */
export function framePace(
  isCurrent: () => boolean,
  deps: FramePaceDeps = defaultDeps,
): () => Promise<boolean> {
  let start = Number.NEGATIVE_INFINITY
  return async () => {
    if (deps.now() - start >= SHARED_MS) {
      await deps.nextFrame()
      await deps.yieldTask()
      start = deps.now()
    }
    return isCurrent()
  }
}
