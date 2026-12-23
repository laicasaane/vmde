# Task 751 — One locale source for the webview UI strings

**Status:** planned (2026-12-23).
**Origin:** backlog review 2026-12-23. Split out of parked Task 30, whose Phase 0 was marked "not parked" inside a parked file and so was never scheduled.
**Severity:** low to medium. A non-English VS Code shows a translated core toolbar beside English or mixed labels.
**Tech stack:** `media-src/src/util/lang.ts`, the init payload, the host locale resolver in `src/app/markdown-editor-provider.ts`.
**Depends on:** none. The rest of Task 30 (host strings through `vscode.l10n`, more languages) stays parked.

## Problem

- Vditor's core UI follows the VS Code display language (`vscode.env.language`, resolved on the host).
- The strings this project added (wiki buttons, table menu, notifications) follow `navigator.language` (`media-src/src/util/lang.ts`). The two can disagree.
- The project's own table is complete only for `en_US` and `zh_CN`. Other locales have a few keys, so labels can be mixed.

## Proposed work

1. Pass the host-resolved locale in the init payload; `lang.ts` uses it and no longer reads `navigator.language`.
2. Make a missing key fall back to English explicitly, for every locale Vditor ships.
3. Add a test that fails on a missing-key lookup returning `undefined`.

## Acceptance

- [ ] With a forced init locale, the project's labels and Vditor's labels use the same language, or English where no translation exists.
- [ ] No label shows "undefined" in any shipped locale.
- [ ] Vitest for locale resolution and table fallback, a Chromium e2e boot with a forced locale, a focused real-VS-Code spec, and `npm run quality` pass.

## Test layer

Vitest. Chromium e2e. Real VS Code.
