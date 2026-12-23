# Task 747 — Move Block Up from a paragraph below a list

**Status:** planned (2026-12-23). Reproduce first.
**Origin:** backlog review 2026-12-23 (feature review). Noted during the November 2026 queue run; never filed.
**Severity:** low to medium. A command does nothing without feedback.
**Tech stack:** block move command (webview request and host edit), IR and WYSIWYG block handles.
**Depends on:** none.

## Problem

- Move Block Up on a paragraph whose previous block is a list sends no request, even on a new document. Nothing moves and nothing is reported.
- The cause is not yet located (not re-verified in code for this record).

## Proposed work

1. Reproduce in a focused real-VS-Code spec (failing first).
2. Decide the target position: above the whole list. Moving into the list is a different operation and stays out.
3. Implement for IR and WYSIWYG; check the mirror case, Move Block Down from a paragraph above a list.

## Acceptance

- [ ] One command moves the paragraph above the list; the list is unchanged.
- [ ] One Undo restores the original order and bytes.
- [ ] The mirror case works or is recorded with its own result.
- [ ] Focused real-VS-Code spec, Vitest for the block-move logic, and `npm run quality` pass.

## Test layer

Vitest (block move). Real VS Code.
