# Task 746 — Keyboard route into the in-editor Outline

**Status:** planned (2026-12-23).
**Origin:** backlog review 2026-12-23 (feature review). Accessibility residual accepted when Task 244 closed; listed as a known limitation in the 1.4.0 changelog; never filed.
**Severity:** medium (accessibility). Keyboard-only users cannot reach the outline.
**Tech stack:** toolbar roving focus, the in-editor outline tree (roving tree from Tasks 244 and 458), focus return to the editor.
**Depends on:** none. Related: done Tasks 244, 456, 458.

## Problem

- The keyboard route from the editor through the toolbar stops before the in-editor Outline.
- The outline items themselves work by keyboard once focused (arrow keys, activation). Only the way in is missing.

## Proposed work

1. Add the outline to the keyboard route: either as the next stop after the toolbar, or through a command that focuses the outline, or both. Follow the shortcut policy of Task 580 (no default key without a VS Code equivalent).
2. Escape returns focus to the editor with the caret where it was.
3. Give the focused outline item a visible focus indicator in every theme, high contrast included.

## Acceptance

- [ ] From the editor, keys alone reach an outline item, activate it, and return to the editor with the caret preserved.
- [ ] The route works in IR, WYSIWYG and Split, with the outline on either side.
- [ ] The limitation is removed from the changelog.
- [ ] Chromium e2e, a focused real-VS-Code spec, and `npm run quality` pass.

## Test layer

Chromium e2e. Real VS Code.
