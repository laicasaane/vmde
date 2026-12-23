# Task 737 — Exact actions by units: table, front matter, rewrap, math, outline moves, emoji, block transform

**Status:** planned (2026-12-23).
**Origin:** backlog review 2026-12-23 (performance review; no existing task covers it).
**Impact:** high on large documents. Each of these actions serializes and re-renders the whole document.
**Tech stack:** `media-src/src/editing/table-actions.ts`, `front-matter-editor.ts`, `rewrap-command.ts`, `math-insertion.ts`, `emoji-insertion.ts`, `block-transform-command.ts`, `media-src/src/boot/main.ts` (outline section moves), `media-src/src/bridge/apply-text.ts`, host delta validation (`src/writeback/delta-validate.ts`).
**Depends on:** Task 733 unit model (shipped for IR). Related: done Task 607 (exact-authority, refusal and rollback contracts).

## Problem

- The Task 733 work moved typing, Backspace, Enter, paste, Undo and Redo to per-unit changes. The other exact actions were left on the whole-document path.
- Counts of whole-document calls on 2026-12-23 (`.getValue(` / `.setValue(`): `table-actions.ts` 5 / 2, `front-matter-editor.ts` 2 / 2, `rewrap-command.ts` 3 / 3, `math-insertion.ts` 7 / 7, `emoji-insertion.ts` 3 / 4, `block-transform-command.ts` 8 / 2, `boot/main.ts` 7 / 2.
- A table row or column action reads the whole document several times and renders it once (`table-actions.ts:192-274`). Task 733 measured one full `getValue` at 134–172 ms on its 67 KB table-heavy file, so one action is far above the 100 ms limit for a block-scoped edit (Task 740, class 2).
- Task 740 measured on 2026-12-23, at factor 1: Replace All blocks the main thread for 585 ms (23 whole-document Lute calls) and Select All with Copy for 120 ms. Both are exceptions in `test/vscode-e2e/perf-baseline.json` owned by this task; remove them there once the rows meet 100 ms.

## Proposed work

1. List every whole-document read and render per action family.
2. Route each family through `bridge/apply-text.ts` and deltas, as the Task 733 work did for the first exact actions.
3. Keep the Task 607 refusal and rollback contracts and the Undo pairing.
4. Add one counter gate per action family.

## Acceptance

- [ ] On the table-heavy fixture at factor 1, each action family runs with zero full `getValue` and zero whole `setValue`.
- [ ] The median of 3 runs of each action is 100 ms or less at factors 1 and 4, and 200 ms or less at factor 16 (Task 740, class 2). The design goal stays 50 ms.
- [ ] Saved bytes and Undo/Redo pairing are unchanged: the existing table, rewrap, math, front-matter and outline specs pass.
- [ ] Counter gates in real VS Code, Vitest for the new pure helpers, and `npm run quality` pass.

## Test layer

Real VS Code (counter gates plus probe rows). Vitest.
