# Task 736 — Restore the main bundle and startup budgets

**Status:** done (closed by the Owner 2026-12-25). Budgets are enforced again and evaluation is measured. The 25 % cut is dropped as a goal: measured, a split shows no clear gain on opening.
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

- [x] `npm run check:bundle-size` and `npm run check:startup-cost` exit 0, and the release pipeline runs them.
- [ ] The eager bundle is at least 25% smaller than 1,464 KB. (Not met; dropped by the Owner 2026-12-25.)
- [x] Evaluation of the eager bundle is measured in the real webview and recorded. It follows the class 3 rule of Task 740: no single main-thread task over 100 ms during open. If the bundle cannot meet that, the measured value and the reason are recorded with a `jev_decide` limit.
- [ ] (Does not apply: no lazy feature ships.) The first use of each lazy feature meets its class limit from Task 740 after its bundle has loaded (100 ms for a block-scoped action); a load failure shows an error and leaves the document unchanged.
- [x] New bundles are served from the webview origin; the CSP is unchanged.
- [ ] (First-use specs do not apply.) Focused real-VS-Code specs for the first use of each lazy feature, and `npm run quality` pass.

## Test layer

Budget scripts. Real VS Code (first use of each lazy feature). Chromium e2e for the loaders.

## Measurements (2026-12-23, real VS Code, `test/vscode-e2e/open-eval-probe.spec.ts`)

- The bundle has 1,466,463 bytes (1432 KB) in 433 modules; the largest is `bridge/model-session.ts` with 55.7 KB.
- From the arrival of `main.js` to the end of its evaluation, on a plain document: median 7 to 8 ms per open (cached runs 6 to 16 ms). The first two opens of a VS Code window take 67 to 115 ms and 34 to 49 ms, before V8 has cached the code.
- On the table-heavy document (factor 1) the same interval is about 126 ms. The bundle is the same, so about 120 ms of it is parse and layout of the prerendered page. That belongs to Task 735.

The explicit commands (Find and Replace, table format, list commands, Math, SUB/SUP/U, ID, picture, Details, emoji, Git change bars) were moved into a lazy chunk (ES modules with esbuild code splitting, CSP unchanged). The change was complete, reviewed and green in its own real-VS-Code spec. Then both variants were compared from the same source, two builds each, 8 opens per document:

| Median | One classic script | Module with lazy chunk |
| --- | --- | --- |
| Eager bytes | 1,466,463 | 1,408,528 (−4 %) |
| Open to ready, plain | 689 and 674 ms | 720 and 718 ms |
| Open to ready, table-heavy | 1354 and 1336 ms | 1341 and 1308 ms |
| Evaluation, plain, warm | 7 and 8 ms | 18 and 19 ms |

The plain document opens about 40 ms slower with the split and the table-heavy one about 20 ms faster. Two runs of one more variant (a deferred classic script: 662 and 759 ms, plain) show that medians move by about 50 ms between runs, so neither difference is proof.

## Decisions (provisional)

- D1: only commands that run on an explicit user action were considered for lazy loading. `jev_decide` `commands_then_stop` 0.86. The largest possible set (about 60 modules, with Preview, folding, front matter, callouts, diagrams and tables) was measured at 1,108 to 1,112 KB, still above the 1,098 KB target, and an independent review found raw YAML flashes, late fold glyphs, changed link-click order and lost selections on that route.
- D2: the split was withdrawn after the comparison above. It shows no clear gain on opening, saves 4 % and gives every command a new way to fail. `jev_decide` `withdraw_split` 0.99.
- D3: the ceilings are the measured values plus 1 % (1446 KB, 437 modules) and 60 KB for the largest module. `jev_decide` for the headroom 0.84.
- D5 (Owner, 2026-12-25): Task 735 took the bundle to 1459 KB and 440 modules, over both ceilings. They are raised to 1474 KB and 444 modules, the measured values plus 1 %. The largest-module ceiling stays at 60 KB. These two checks are not part of `npm run quality`.
- D4: both checks run in the Azure release and preview pipelines right after the packaging build and before any publication step. 0.92. `ci.yml` ran them already.

## Not met

- The eager bundle is not 25 % smaller. Evaluating the whole bundle costs 6 to 8 ms, so a quarter less would save about 2 ms per open. If size itself is the goal, the remaining routes are lazy loading on the boot path as in D1, building Vditor's WYSIWYG mode on demand (52 KB), and a second minifier pass (24 KB).
- No lazy feature ships, so the first-use item and its specs do not apply.

## Verification (2026-12-23)

- `node build.mjs --production`, then `check:bundle-size` (1432 of 1446 KB) and `check:startup-cost` (433 of 437 modules, 56 of 60 KB): exit 0.
- `open-eval-probe.spec.ts` in real VS Code: 1 passed per run; the numbers above are its output.
- `azure-pipelines.test.ts` covers the order of the new steps. The pipelines themselves have not run with them yet.
- `lint:ci`, `knip`, `jscpd`, `depcruise`, `audit`, `typecheck:vscode-e2e`: exit 0. `typecheck` and `typecheck:strict` fail as before this task.
- Unit coverage run: 12,677 passed, 1 failed on the default 5 s limit (`model-fixture-agreement.test.ts`, 5.2 s under coverage, 1.4 s alone). It now has its own limit like its neighbours and passes. That run therefore wrote no coverage summary; no product code changed.
- `jev_gate`: all five completion claims verified; two with low confidence (cached evaluation time, no faster open), after which their wording here was made exact. Its patch review asked for a second look because the scripts have no unit test of their own.
