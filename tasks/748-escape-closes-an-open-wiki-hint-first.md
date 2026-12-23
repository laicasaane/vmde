# Task 748 — Escape closes an open `[[` hint first (IR)

**Status:** planned (2026-12-23). Reproduce first.
**Origin:** backlog review 2026-12-23 (feature review). Noted during the November 2026 queue run; never filed.
**Severity:** low to medium. Escape does the wrong thing while a completion list is open.
**Tech stack:** hint list (`[[` wiki completion and the `;;` snippet list), structural-selection step-out on Escape.
**Depends on:** none. Related: Task 717 (Escape and the expanded target; same key, check both together).

## Problem

- With a `[[` hint list open in IR, Escape is taken by the structural-selection step-out. The hint list does not close as expected.
- Not re-verified in code for this record.

## Proposed work

1. Reproduce in Chromium e2e and in a focused real-VS-Code spec (failing first).
2. Give an open hint list priority over the step-out; apply the same rule to the `;;` snippet list.
3. Run the Task 717 spec with the change, because both use Escape.

## Acceptance

- [ ] The first Escape closes the hint list and leaves caret and text unchanged.
- [ ] The second Escape steps out as before.
- [ ] The same holds for the `;;` snippet list.
- [ ] Chromium e2e, focused real-VS-Code spec, and `npm run quality` pass.

## Test layer

Chromium e2e. Real VS Code.
