# Task 735 — Opening, reloading and mode switches without long tasks

**Status:** planned (2026-12-23).
**Origin:** backlog review 2026-12-23 (performance review; no existing task covers it).
**Impact:** high. After the read-only preview paints, the editor accepts no scroll, click or key for 0.6 s and more on large documents.
**Tech stack:** webview open path (`media-src/src/boot/vditor-init.ts`, `boot/deferred-edit-view.ts`), stream render (`media-src/src/diagrams/stream-render.ts`), mode switch and host re-init (`media-src/src/bridge/edit-sync.ts`, `bridge/message-router.ts`), Lute load.
**Depends on:** none. Related: Task 733 (edit, Undo and Redo latency), done Task 573 (measured before the 50 ms rule), done Task 537 (time-sliced incremental seed), done Task 356 (Lute cost baseline).

## Problem

- Owner rule (2026-11-10): no operation may block or delay the user for more than 50 ms, in a file of any size.
- Opening the 174 KB synthetic fixture has a longest task of 631 ms and an open-to-ready median of 2,267 ms (`tasks/done/573-large-document-open-scroll-performance.md`, final measurement).
- The open render is streamed only from `STREAM_MIN_CHARS = 700_000` (`stream-render.ts:54`). Below that size the whole document is rendered and inserted in one task.
- A mode switch and a host re-init call `vditor.setValue` with the whole document.
- The latency probe has no open row, and it measures mode switches only in the Source modes.

## Proposed work

1. Add open-phase rows to the latency probe: open-to-editable, longest task and long-task count, at size factors 1, 4 and 16 and on the large synthetic fixture. Record the baseline first.
2. Render IR and WYSIWYG in time slices of top-level blocks below `STREAM_MIN_CHARS`, and process input between slices.
3. Apply the same sliced render to `setValue` on a mode switch and on a host re-init.
4. Schedule the Lute load so it never shares a task with the render.

## Acceptance

- [ ] No task longer than 50 ms after the preview paint on the large synthetic fixture and at factor 16.
- [ ] Saved bytes, caret, Undo seed and outline are unchanged: the existing fidelity specs pass.
- [ ] Open-to-editable is not slower than the Task 573 median of 2,267 ms on the same fixture.
- [ ] Focused real-VS-Code spec with a counter gate, Vitest for the slice planner, and `npm run quality` pass.

## Test layer

Real VS Code (probe rows plus a gated counter spec). Vitest for the slice planner.
