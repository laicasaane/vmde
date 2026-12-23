# Task 743 — Keep `---` thematic breaks when editing in Split

**Status:** planned (2026-12-23).
**Origin:** backlog review 2026-12-23 (feature review). Listed as a known limitation in the 1.4.0 changelog; never filed.
**Severity:** medium. A save changes a line the user did not edit.
**Tech stack:** Split (source pane) serialization and writeback, Lute normalization of thematic breaks.
**Depends on:** none. Related: Task 742 (same class of defect).

## Problem

- Editing in the source pane of Split can save a `---` thematic break as `***`.
- The cause is not yet located. A reserialize step normalizes the marker of a block the user did not edit.

## Proposed work

1. Reproduce in a focused real-VS-Code spec with `---`, `***` and `___` breaks and an edit elsewhere in the document (failing first).
2. Locate the reserialize step and keep the original marker of unedited blocks.
3. Remove the limitation from the changelog.

## Acceptance

- [ ] A Split edit elsewhere leaves every `---`, `***` and `___` line byte-identical on disk.
- [ ] A document with front matter and a thematic break keeps both.
- [ ] Focused real-VS-Code spec, Vitest for the pure part, and `npm run quality` pass.

## Test layer

Vitest. Real VS Code (edit, save, read bytes on disk).
