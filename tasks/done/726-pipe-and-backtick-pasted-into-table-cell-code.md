# Task 726 — Pipe and backtick pasted into table-cell inline code break the table

**Status:** done (2026-12-23).
**Origin:** found by the Task 719 paste measurement, 2026-11-10 (filed separately under 719 D3, provisional).
**Severity:** medium (estimated). Pasted text silently changes the table structure or the code span.
**Tech stack:** IR paste into inline code inside a GFM table cell (Vditor `ir/index.ts` paste, `fixBrowserBehavior.ts`), Lute table serialization, settle re-spin (`edit-activity.ts`, `vditor/ir/input.ts`).
**Depends on:** none. Related: Task 719.

## Problem

- A pasted `|` inside inline code in a table cell is saved unescaped, for example `` | row `alphax|y`z tail beta` | other | ``, so the table re-parses with a different cell layout.
- A pasted backtick inside the code span splits the span at the next settle re-spin (`edit-activity.ts:487` to `vditor/ir/input.ts:237`).

## Proposed work

1. Reproduce both in a focused real-VS-Code spec (failing first).
2. Escape `|` as `\|` inside table-cell content on paste (or on serialization), and keep a pasted backtick inside the span (for example by widening the code delimiter), without changing other cells.
3. Byte checks on the saved Markdown.

## Acceptance

- [x] A pasted `|` in table-cell code keeps the table's cell layout; the saved Markdown escapes it.
- [x] A pasted backtick keeps the code span whole after settle.
- [x] Focused real-VS-Code spec and `npm run quality` pass.

## Decisions

- D1 (provisional): a changed or new code span in a table cell is saved with `\|`. It keeps a bare `|` only when the source cell already writes bare pipes in its code. This narrows Task 704 Q3 ("write a bare `|`"), which contradicts the acceptance here: GitHub and VS Code's preview split a row at a bare pipe. `jev_decide`: `escape_unless_source_bare` 0.53, `escape_all_changed` 0.30, `ask_user` 0.11; followed, reversible in `restoreCodeSpanPipeForm`.
- D2 (provisional): a paste into inline code widens the delimiter when the pasted text holds a run of the same length (`media-src/src/clipboard/paste-inline-code.ts`, Vditor patch `patchPasteInlineCodeCaret`). The same patch puts the WYSIWYG caret behind the pasted text; it landed in the wrong place before.
- D3 (provisional): a backtick at the edge of a span needs a padding space on both sides, and Lute writes one side only. `src/shared/code-span-edges.ts` pads the serializer's input in the webview and the host.

## Review

Independent `opus-medium` review: accept with changes (its own `jev_decide`: must-fix 1.0). Must-fix finding: the padding space in the opening marker hid the span from the table pipe escape, so a paste holding both a pipe and an edge backtick still split the row. Fixed by accepting that space in `IR_CODE` (`src/shared/table-code-pipes.ts`), with a Vitest case that failed first and two real-VS-Code cases. The fix also covers a source cell such as `` `` `a\|b `` ``, which was split before this task.

## Known limits

- Lute's WYSIWYG serializer writes at most two backticks as a delimiter, so code that holds runs of both one and two backticks still splits there.
- In IR a caret at the very start of the code sits in the delimiter marker, so a paste there is not a paste into the code.

## Verification (2026-12-23)

- `test/vscode-e2e/paste-into-cell-code.spec.ts`: 4 failed before the fix; after the review fix 4 passed, together with 5 of `table-code-pipes.spec.ts`.
- `ir-paste-caret`, `paste-real` and `front-matter-separator-save` passed in the same round (13 passed).
- `npm run quality` stages on the tree with Tasks 742 and 726: brand identifiers, `lint:ci`, knip, jscpd, depcruise, audit, unit coverage (12,653 tests passed, 1 expected failure, 1 skipped) and the coverage-module ratchet all pass. `jev_gate`: every completion claim verified (0.86 to 1.00); its patch review returned "escalate" for low confidence on blast radius and test gap without naming a defect. Accepted on the evidence, plus a further round of the save, block, mode and Undo fidelity specs on the final build: 12 passed.
