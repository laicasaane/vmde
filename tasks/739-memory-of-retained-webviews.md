# Task 739 — Memory of retained webviews

**Status:** planned (2026-12-23). Measure first.
**Origin:** backlog review 2026-12-23 (performance review). Replaces Task 41, whose premise was reversed.
**Impact:** medium. Memory grows with every editor tab left open, and nothing measures it.
**Tech stack:** `src/app/extension.ts` (`retainContextWhenHidden: true`), webview engine loaders and caches (`media-src/src/diagrams/render-cache-client.ts`), `visibilitychange` handling in the webview.
**Depends on:** none.

## Problem

- Hidden webviews are always retained (`src/app/extension.ts`; the setting was removed on 2026-07-01). Each one keeps Lute (3.75 MB script) and every engine it loaded (Mermaid 5.76 MB, PlantUML 3.95 MB plus stdlib maps, KaTeX, highlight.js).
- No test reads heap or process memory. The cost per hidden tab is unknown.
- Bounded caches exist (`LOCAL_CACHE_MAX = 200` in `render-cache-client.ts`; the host disk cache is capped), but engine state is never released.

## Proposed work

1. Add a probe that reads the JS heap and the process memory with 1, 5 and 10 editor tabs of mixed diagram content. Record the baseline.
2. If the baseline justifies it, release heavy engine state and caches when a webview becomes hidden, and rebuild them on demand.
3. Keep instant tab switching: a restored tab must accept input at once.

## Acceptance

- [ ] A recorded baseline per tab count.
- [ ] If a release step is built: the heap of a hidden tab after release is at least 30% below the baseline, and a restored tab accepts the first input within the class 1 limit of Task 740 (50 ms).
- [ ] If no release step is built: the reason and the numbers are recorded and the task closes as measured.
- [ ] Vitest for the release and restore logic, and `npm run quality` pass.

## Test layer

Real VS Code probe. Vitest for the release and restore logic.
