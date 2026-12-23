# Task 740 — Automated performance regression tier

**Status:** ✅ done (2026-12-23). The timed baseline of the nightly machine is still to be recorded (see Open).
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

50 ms stays the design goal for every class. The limits are the pass/fail values, measured as the median of 3 runs per probe row. Size factor 1 is the generated table-heavy document of Task 733 (`tableHeavyMarkdown(1)`): 13.7 KB, two tables with 130 and 65 rows; factor 4 is 51 KB and factor 16 is 209 KB. (Corrected 2026-12-23: this text named 67 KB, 270 KB and 1 MB, which are not the sizes of the fixture.)

| Class | Operations | Limit up to factor 4 (51 KB) | Limit at factor 16 (209 KB) |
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

- [x] The nightly job fails when the median of 3 runs of a row exceeds its class limit above, when a row that was under its limit rises above its baseline by more than the noise margin, or when a counter rises above its baseline.
- [x] Three consecutive runs on unchanged code pass (noise check).
- [x] The job never runs at the same time as another real-VS-Code invocation on the same machine.
- [x] `DEVELOPMENT.md` describes the tier and how to update a baseline.

## Test layer

Real VS Code (nightly).

## Implementation

- `npm run test:perf` (`scripts/perf-tier.mjs`) runs `edit-latency-probe.spec.ts` and the new `operation-latency-probe.spec.ts` three times each in fresh VS Code windows, without retries, at factor 1. It judges the medians with `scripts/perf-gate.mjs` (pure rules) against `test/vscode-e2e/perf-baseline.json`.
- 40 rows: the 31 edit rows, and open, Select All with Copy, a Find query, Replace All and its Undo, a table row insert, Save, and the switch to WYSIWYG and back. Every step waits for its effect, so a step that did nothing is a failure.
- Class 1 and 2 rows are judged on the response time; an action the host starts is timed from its message to the paint. Every row is judged on its longest main-thread task. Class 3 rows are also judged on their total time against the baseline.
- `nightly.yml` runs the tier after the full suite in the same job and keeps the JSON as an artifact. `scripts/e2e-lock.mjs` and the tier refuse to run beside each other across all checkouts of a machine.

## Decisions

- D1 (provisional): a row over its limit today is a named exception with its owning task. It may not get worse than its baseline, every report names it, and the tier fails when it meets its limit until the exception is removed. `jev_decide`: `recorded_exception` 0.98.
- D2 (provisional): timed baselines are per machine profile (`local`, `github`), counters are shared. `named_profiles` 0.99.
- D3 (provisional): the margin is the largest of 16 ms, a quarter of the baseline and the spread of the recording runs. `spread_with_floor` 0.77.
- D4: from the independent `opus-high` design review (6 must-fix, 10 should-fix), with its `jev_decide` calls: observers from document start 0.95, host actions timed from message to paint 0.94, only timer-independent counters judged 0.99, exceptions per profile 0.98, values under the observation threshold count as the threshold 0.85, total time for class 3 0.98.
- D5: not followed as proposed: a machine check in the tier only (0.69). The check works both ways, because a run in another checkout could otherwise start during a measurement. Separate checkouts may still run the normal suites side by side.

## Exceptions recorded on 2026-12-23 (profile `local`, longest main-thread task)

| Row | Median | Limit | Owner |
| --- | --- | --- | --- |
| Open | 589 ms | 100 ms | Task 735 |
| Switch IR to WYSIWYG | 345 ms | 100 ms | Task 735 |
| Switch WYSIWYG to IR | 383 ms | 100 ms | Task 735 |
| Replace All | 585 ms | 100 ms | Task 737 |
| Select All with Copy | 120 ms | 100 ms | Task 737 |

All 31 edit rows, the Find query (24 ms), the table row insert (52 ms), Save and Undo of Replace All meet their limits.

## Open

- The `github` profile has no timed baseline yet. Until one is recorded from the artifact of a nightly run (`DEVELOPMENT.md`, "Performance tier"), the nightly judges limits and counters only and reports the exceptions above without holding them to a value.

## Verification (2026-12-23)

- Three consecutive runs on unchanged code passed: 40 rows, 3 runs each, about 11.5 minutes per run.
- A baseline lowered for one timed row and one counter: two violations, exit code 1.
- With the lock of a running tier held, `e2e-lock.mjs` refuses; the runs of the tier itself pass it.
- Vitest for the rules: 23 passed. `lint:ci`, `knip`, `jscpd`, `depcruise`, `audit` and `typecheck:vscode-e2e` exit 0. `typecheck` and `typecheck:strict` fail as before this task.
- Unit coverage run: 12,674 passed, 2 failed on the 5 s unit limit while type checks and other work loaded the machine; both files pass alone (63 passed). The run therefore wrote no coverage summary and the module ratchet had nothing to read. No product code changed since the last clean run of both.
- The nightly workflow itself has not run yet with the new step.
- `jev_gate`: all five completion claims verified (0.79 to 1.00). Its patch review asked for a second look with low confidence on the test gap, because the lock and the runner have no unit test; both were exercised by hand as listed above.
