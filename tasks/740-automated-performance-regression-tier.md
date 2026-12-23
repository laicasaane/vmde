# Task 740 — Automated performance regression tier

**Status:** planned (2026-12-23).
**Origin:** backlog review 2026-12-23 (performance review; no existing task covers it).
**Impact:** high for stability of the 50 ms rule. Today a latency regression is found only when the Owner reports it, as with Task 733.
**Tech stack:** `test/vscode-e2e/playwright.config.ts` (`@probe` exclusion), `test/vscode-e2e/edit-latency-probe.spec.ts` (`VMDE_PERF_ASSERT`), the counter-gate specs, the nightly pipeline.
**Depends on:** none. Tasks 735 and 737 add rows that this tier then keeps.

## Problem

- 45 real-VS-Code spec files carry `@probe`. Probes are excluded from every tier, the full and nightly tiers included (`playwright.config.ts`).
- `edit-latency-probe.spec.ts` asserts only when `VMDE_PERF_ASSERT=1` is set by hand.
- Never measured: open, Save, Select All, Find and Replace on large documents, table actions, diagram-heavy documents, memory, and bundle evaluation time.
- Probe results vary between runs of the same code, so a single run cannot be a gate.

## Proposed work

1. Add a nightly probe job at factor 1 with retries 0 that stores its results as JSON.
2. Assert on deterministic counters, and on the median of 3 runs for each timed row.
3. Add rows for open, Save, Select All, Find and Replace, and one table action.
4. Store a baseline and a regression threshold beside the specs.

## Acceptance

- [ ] The nightly job fails when the median of a factor-1 row exceeds 50 ms or a counter rises above its baseline.
- [ ] Three consecutive runs on unchanged code pass (noise check).
- [ ] The job never runs at the same time as another real-VS-Code invocation on the same machine.
- [ ] `DEVELOPMENT.md` describes the tier and how to update a baseline.

## Test layer

Real VS Code (nightly).
