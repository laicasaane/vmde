# Task 736 — Restore the main bundle and startup budgets

**Status:** planned (2026-12-23).
**Origin:** backlog review 2026-12-23 (performance review). Replaces Task 417, whose premise was out of date.
**Impact:** high. Every webview open and reload parses and evaluates the whole eager bundle.
**Tech stack:** `media-src/build.mjs` (esbuild entries and lazy IIFE bundles), `scripts/check-bundle-size.mjs`, `scripts/check-startup-cost.mjs`, `media/dist/main.meta.json`, the CI pipeline.
**Depends on:** none. Related: Task 733 (its text model and unit code are the largest recent growth), Task 592 (web payload).

## Problem

- Measured 2026-12-23 on the build of 2026-12-06: `media/dist/main.js` is 1,464,451 bytes against a 608 KB ceiling, and the eager graph has 431 modules against a ceiling of 294.
- `node scripts/check-bundle-size.mjs` and `node scripts/check-startup-cost.mjs` both exit with "budget EXCEEDED". Project records treat them as reporting only, and the pipeline that publishes previews does not run them. Nothing stops further growth.
- The main bundle has one dynamic `import()` (`media-src/src/diagrams/plantuml/plantuml-render.ts`). Every editing feature loads eagerly, including rarely used commands (math insertion, block transform, rewrap, Find and Replace, the link popover, the emoji picker).
- The parse and evaluation time of the bundle per webview open has never been measured. The module count is only a proxy for it.

## Proposed work

1. Measure parse and evaluation time of `main.js` per webview open with a CDP profile in real VS Code. Record it with the size and module count.
2. Move rarely used command modules to lazy bundles, following the `front-matter-main.js` pattern. Each lazy feature needs a first-use loader and a failure path.
3. Set new ceilings from the measured values and write the reason beside each one, as the scripts already do.
4. Run both checks in the pipeline that gates releases, so a breach fails the build again.

## Acceptance

- [ ] `npm run check:bundle-size` and `npm run check:startup-cost` exit 0, and the release pipeline runs them.
- [ ] The eager bundle is at least 25% smaller than 1,464 KB.
- [ ] Evaluation of the eager bundle is measured in the real webview and recorded. It follows the class 3 rule of Task 740: no single main-thread task over 100 ms during open. If the bundle cannot meet that, the measured value and the reason are recorded with a `jev_decide` limit.
- [ ] The first use of each lazy feature meets its class limit from Task 740 after its bundle has loaded (100 ms for a block-scoped action); a load failure shows an error and leaves the document unchanged.
- [ ] New bundles are served from the webview origin; the CSP is unchanged.
- [ ] Focused real-VS-Code specs for the first use of each lazy feature, and `npm run quality` pass.

## Test layer

Budget scripts. Real VS Code (first use of each lazy feature). Chromium e2e for the loaders.
