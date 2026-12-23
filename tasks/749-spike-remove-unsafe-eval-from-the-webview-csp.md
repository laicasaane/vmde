# Task 749 — Spike: remove `'unsafe-eval'` from the main webview CSP

**Status:** planned — spike, no product change (2026-12-23).
**Origin:** backlog review 2026-12-23 (feature review; security finding). The directive was accepted in done Tasks 148 and 185; no task asks whether it can go.
**Severity:** medium (security hardening). Any script that passes sanitization can use `eval`.
**Tech stack:** `src/webview-host/html-builder.ts` (CSP), the WaveDrom, Vega and three.js renderers, sandboxed frames.
**Depends on:** none.

## Problem

- `script-src` keeps `'unsafe-eval'` for the whole webview because three renderers need it: WaveDrom evaluates its relaxed-JSON source, Vega compiles expressions with `new Function`, and three.js carries `eval`. Narrowing to `'wasm-unsafe-eval'` broke them (Task 185).
- The WASM engines would work with `'wasm-unsafe-eval'` alone.
- The cost of isolating the three renderers has not been measured.

## Proposed work

1. Measure each of the three renderers under a CSP without `'unsafe-eval'`: what fails and where.
2. Evaluate two routes: strict-parse or interpreter modes of the libraries, and rendering those three engines in a sandboxed frame with its own CSP.
3. Report bundle size, latency (against the targets in Task 740) and the security gain and cost of each route.

## Acceptance

- [ ] A written decision record with measurements for each renderer and each route.
- [ ] No product change in this task. A route that loosens any directive goes to the Owner.
- [ ] If a route is chosen, a follow-up implementation task is filed.

## Test layer

Real VS Code (renderer specs under the candidate CSP), run as a probe.
