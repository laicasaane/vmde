# Task 742 — Keep the blank line after front matter on save

**Status:** planned (2026-12-23).
**Origin:** backlog review 2026-12-23 (feature review). Listed as a known limitation in the 1.4.0 changelog; first noted during Task 704 on 2026-11-08; never filed.
**Severity:** high for trust. A save changes a line the user did not edit.
**Tech stack:** IR and WYSIWYG serialization, minimal-diff writeback (`minimalDiffWriteback`, `splitBlocks`), front matter handling (done Task 207).
**Depends on:** none.

## Problem

- After any body edit in IR or WYSIWYG, saving removes the blank line between the closing `---` of YAML front matter and the first block. It also happens on a document without tables.
- Reported cause (not re-verified in code for this record): the IR reserialize writes front matter and the next block without a separator, so the block splitter sees one merged block and the minimal-diff writeback rewrites it.
- The README states that Markdown stays the source of truth. A diff on unedited lines contradicts that.

## Proposed work

1. Reproduce in a focused real-VS-Code spec that edits one body paragraph, saves, and compares the bytes on disk (failing first).
2. Fix at the cause: keep the front-matter block's source bytes in the writeback, or write the separator at serialization.
3. Cover IR and WYSIWYG, LF and CRLF, and a document whose front matter is followed by a heading, a paragraph and a table.
4. Remove the limitation from the changelog.

## Acceptance

- [ ] Edit and save changes only the edited lines; the bytes from the start of the file through the blank line after front matter are identical.
- [ ] Undo to the saved state clears the modified mark.
- [ ] Focused real-VS-Code spec, Vitest for the writeback diff, and `npm run quality` pass.

## Test layer

Vitest (writeback diff). Real VS Code (edit, save, read bytes on disk).
