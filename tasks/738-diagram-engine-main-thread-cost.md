# Task 738 — Diagram engine main-thread cost

**Status:** planned (2026-12-23). Measure first; the worker question is an Owner decision.
**Origin:** backlog review 2026-12-23 (performance review). Re-evaluates parked Tasks 139, 168, 182 and 352.
**Impact:** medium to high for diagram-heavy documents. Typing and scrolling stop while an engine parses or renders.
**Tech stack:** `media-src/src/diagrams/` (engines, `render-cache-client.ts`, `diagram-retheme.ts` viewport gate), `media-src/src/editing/preview-render.ts` (`createViewportGate`), vendored engines, webview CSP (`src/webview-host/html-builder.ts`).
**Depends on:** none. Related: parked Tasks 139, 168, 182, 352; done Tasks 170, 184, 412.

## Problem

- Parked Tasks 139, 168, 182 and 352 were parked before any latency target existed, on the grounds that the cost is paid once or only delays the diagram. The targets in Task 740 (class 4) accept the one-time render of a visible diagram, which is cached. They do not accept blocking work for diagrams outside the viewport, or an engine load and parse that blocks typing.
- Their numbers are out of date. Mermaid is now 12.4.1 (`mermaid.min.js` 5.76 MB; the 204 ms parse task in done Task 170 was measured at 3.2 MB). PlantUML is now v1.2026.7.
- Recorded costs: PlantUML C4 about 2 s per render (Task 352), first PlantUML block 0.9–1.15 s (Task 139), d2 about 365 ms and Mermaid about 55 ms per render (Task 182).
- The initial IR render is not viewport-gated (Task 168). The Preview pane and the theme-flip pass already use a viewport gate.
- Task 182 says the CSP allows `blob:` workers. It does not: `worker-src` has no `blob:` (`html-builder.ts`). A worker design would loosen the CSP.

## Proposed work

1. Re-measure parse and render long tasks for the current Mermaid, PlantUML, d2 and ECharts builds in real VS Code.
2. Gate the initial IR render by viewport, reusing `createViewportGate`.
3. Write one decision per engine: gate, yield between diagrams, move off the main thread, or accept with a recorded reason.
4. Put the `blob:` worker question to the Owner as a separate decision with the security trade-off. Do not loosen the CSP inside this task.
5. Update or close parked Tasks 139, 168, 182 and 352 with the result.

## Acceptance

- [ ] A measured table per engine: load, parse and render long tasks at the current versions.
- [ ] A document with 15 diagrams processes the first input after at most 2 diagram renders.
- [ ] No single task over 100 ms outside the one-time render of a visible diagram (Task 740, class 4), or a recorded `jev_decide` limit for each exception.
- [ ] No scroll drift over 1 px in the existing scroll specs.
- [ ] Focused real-VS-Code spec and `npm run quality` pass.

## Test layer

Real VS Code (probe plus a focused spec).
