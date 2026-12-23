# Task 742 — Keep the blank line after front matter on save

**Status:** done (2026-12-23).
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

- [x] Edit and save changes only the edited lines; the bytes from the start of the file through the blank line after front matter are identical.
- [x] Undo to the saved state clears the modified mark.
- [x] Focused real-VS-Code spec, Vitest for the writeback diff, and `npm run quality` pass.

## Test layer

Vitest (writeback diff). Real VS Code (edit, save, read bytes on disk).

## Cause (verified in code)

- WYSIWYG: Lute writes front matter and the next block with a single newline. `splitBlocks` then sees one merged block, no source block matches it, and the write-back replaces it.
- IR: the text-model path already keeps the source bytes. The whole-document serialize fallback has the WYSIWYG defect.
- Documents over 100,000 characters skip the block comparison, so they lost the blank line on every such save.

## Decisions

- D1 (provisional): the host keeps the source gap when the serializer cannot have carried the difference (`frontMatterGap` in `src/markdown/minimal-diff-writeback.ts`). `jev_decide`: `host_gap_proof` 0.97, followed.
- D2 (provisional): leading front matter is its own block in the comparison, and only when the source has it. Lute writes a leading `***` as `---`, which would otherwise read as front matter.
- D3 (provisional): above the size cap only the front-matter gap is restored (`keepFrontMatter`); the rest of the save path is unchanged.
- D4 (provisional): deleting that blank line in Split is also undone on save. The whole-document no-op check already did this when it was the only edit, and Source text that came from another mode can carry Lute's single newline. A test pins it.

## Review

Independent `opus-medium` review: accept with changes (its own `jev_decide`: should-fix 0.58). Its one finding is D4; the comment was corrected and a test added.

## Known limits (present before this task, not changed)

- Lute appends `---` to front matter that is unclosed or closed with `...`.
- A thematic break `---` on the first line with a later `---` reads as front matter.

## Verification (2026-12-23)

- `test/vscode-e2e/front-matter-separator-save.spec.ts`: before the fix the two WYSIWYG tests failed and the IR tests passed; after it 4 passed. It covers IR and WYSIWYG with a heading, a paragraph, a table, CRLF and no blank line, and Undo to the clean state.
- `save-fidelity`, `front-matter-edit` and `table-code-pipes` specs passed on the build with this fix. `noop-check-on-save.spec.ts` failed once in a run made under other machine load (its fixture has no front matter) and passed when run again.
- `npm run quality` stages on the tree with Tasks 742 and 726: brand identifiers, `lint:ci`, knip, jscpd, depcruise, audit, unit coverage (12,653 tests passed, 1 expected failure, 1 skipped) and the coverage-module ratchet all pass. `jev_gate`: every completion claim verified (0.86 to 1.00); its patch review returned "escalate" for low confidence on blast radius and test gap without naming a defect. Accepted on the evidence, plus a further round of the save, block, mode and Undo fidelity specs on the final build: 12 passed.
