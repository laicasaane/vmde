# Task 740 — Automated performance regression tier

**Status:** planned (2026-12-23).
**Origin:** backlog review 2026-12-23 (performance review; no existing task covers it).
**Impact:** high. It keeps the latency targets below from regressing. Today a latency regression is found only when the Owner reports it, as with Task 733.
**Tech stack:** `test/vscode-e2e/playwright.config.ts` (`@probe` exclusion), `test/vscode-e2e/edit-latency-probe.spec.ts` (`VMDE_PERF_ASSERT`), the counter-gate specs, the nightly pipeline.
**Depends on:** none. Tasks 735 and 737 add rows that this tier then keeps.

## Problem

- 45 real-VS-Code spec files carry `@probe`. Probes are excluded from every tier, the full and nightly tiers included (`playwright.config.ts`).
- `edit-latency-probe.spec.ts` asserts only when `VMDE_PERF_ASSERT=1` is set by hand.
- Never measured: open, Save, Select All, Find and Replace on large documents, table actions, diagram-heavy documents, memory, and bundle evaluation time.
- Probe results vary between runs of the same code, so a single run cannot be a gate.

## Latency targets (decided 2026-12-23)

The Owner stated on 2026-12-23 that 50 ms is a design goal that pushes for fast designs, not a pass/fail limit, and that the working targets are to be decided with Jev. This scheme was chosen with `jev_decide` (probability 0.99) over a flat 50 ms limit, a flat 100 ms limit, a flat 200 ms limit at the 95th percentile, and a relative-to-baseline rule. The numbers inside the scheme are a first setting; change them here, with a measured reason.

50 ms stays the design goal for every class. The limits are the pass/fail values, measured as the median of 3 runs per probe row. Size factor 1 is the 67 KB table-heavy document of Task 733.

| Class | Operations | Limit up to factor 4 (about 270 KB) | Limit at factor 16 (about 1 MB) |
| --- | --- | --- | --- |
| 1. Continuous input | typed character, Backspace, caret move, selection change, pointer move | 50 ms | 100 ms |
| 2. Block-scoped edit | Enter, small paste, Undo or Redo of a local edit, table or block action, format toggle | 100 ms | 200 ms |
| 3. Whole-document operation | open, reload, mode switch, Replace All and its Undo, Select All with Copy or Cut, Save | no single main-thread task over 100 ms; input is accepted between tasks; progress is shown when the total exceeds 1 s | the same, with 200 ms |
| 4. Background work | diagram rendering, idle proofs | no single task over 100 ms, except the one-time render of a visible diagram, which is cached | the same |

- A limit never permits a regression: a row that is already under its limit is gated on its recorded baseline plus the noise margin of the measurement.
- A task may set a different limit for one operation only with its own `jev_decide` record.
- Reasons for the scheme: typing already meets 50 ms at factor 1; a single-run 50 ms gate is not stable (the same code gives 5 to 14 rows above 50 ms at factor 4); whole-document operations need a rule about blocking, not about total time.

## Proposed work

1. Add a nightly probe job at factor 1 with retries 0 that stores its results as JSON.
2. Assert on deterministic counters, and on the median of 3 runs for each timed row.
3. Add rows for open, Save, Select All, Find and Replace, and one table action.
4. Store a baseline and a regression threshold beside the specs.

## Acceptance

- [ ] The nightly job fails when the median of 3 runs of a row exceeds its class limit above, when a row that was under its limit rises above its baseline by more than the noise margin, or when a counter rises above its baseline.
- [ ] Three consecutive runs on unchanged code pass (noise check).
- [ ] The job never runs at the same time as another real-VS-Code invocation on the same machine.
- [ ] `DEVELOPMENT.md` describes the tier and how to update a baseline.

## Test layer

Real VS Code (nightly).
