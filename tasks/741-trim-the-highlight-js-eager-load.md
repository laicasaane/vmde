# Task 741 — Trim the highlight.js eager load

**Status:** planned (2026-12-23). Measure first.
**Origin:** backlog review 2026-12-23 (performance review; no existing task covers it).
**Impact:** medium. Every document with a code fence parses a 1.05 MB script before `main.js` runs.
**Tech stack:** `src/webview-host/html-builder.ts` (highlight.js preload), `media-src/src/editing/wysiwyg-code-highlight.ts`, vendored `media/vditor/dist/js/highlight.js/`, the vendor audit (`npm run audit`).
**Depends on:** none. Related: done Task 145 (the preload itself), done Task 170.

## Problem

- When the document has a code fence, `html-builder.ts` preloads `highlight.min.js` (1,049,508 bytes, all languages) and `third-languages.js` as blocking scripts before `main.js`.
- The preload exists for a good reason: a lazy load was starved behind the diagram render burst. The size of what is preloaded was never reduced.
- The parse time of this script per open has not been measured.

## Proposed work

1. Measure the parse and evaluation time of the preload on a code-heavy document.
2. Preload a core with the common languages; load other languages on first use per fence language.
3. Keep the unknown-language fallback and the D2 highlighting path working.
4. Add any new or rebuilt vendored asset to the vendor audit with a pinned SHA-256.

## Acceptance

- [ ] The preloaded script is 250 KB or smaller.
- [ ] Every language in the fixtures still colours: the existing highlight specs pass.
- [ ] Script time before `main.js` on a code-heavy open is at least 50% lower than the measured baseline.
- [ ] `npm run audit` covers the new asset. The CSP is unchanged.
- [ ] Focused real-VS-Code spec, Vitest for the language map, and `npm run quality` pass.

## Test layer

Real VS Code. Chromium e2e. Vitest for the language map.
