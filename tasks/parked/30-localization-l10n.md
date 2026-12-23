# Task: Localization (vscode.l10n + package.nls.json)

> **Review note 2026-12-23 (backlog review):** Phase 0 below (one locale source for the webview UI strings) is now Task 751 in the active backlog. The remaining phases stay parked.

> **Status:** ⏸ Parked (2026-05-31) — EXCEPT Phase 0 below (added 2026-07-03), which is a
> small actionable hygiene fix independent of the parked scope. Unblocked (engines floor
> already `^1.110`), but deferred by decision — broad string churn that only pays off if a
> non-English (PL) UI is actually wanted. Revisit when localization is a goal.
> **Source:** vMark VS Code stable-API audit (`vscode.l10n` localization)
> **Value / Risk:** 🟡 nice-to-have (PL + others) / medium
> **Engines:** ⚠️ `vscode.l10n` API ≈ `^1.73` — requires an engines bump (moot if
> task 33 already raises the floor to `^1.110`; see README engines note)

## Phase 0 — unify the fork-UI locale source (2026-07-03, absorbs task 227; NOT parked)

Two locale sources can disagree today: Vditor's core UI follows VS Code's display language
(`resolveVditorI18nLang(vscode.env.language)`, `src/extension.ts:1314`, 12 bundles) while
the fork-added strings (`media-src/src/lang.ts` — wiki buttons, table menu, toasts) key off
`navigator.language`, with a full table only for en_US/zh_CN (ja/ko have just "save"). A
Japanese VS Code shows a translated core toolbar with English fork buttons — or mixed.

- [ ] Pass the host-resolved locale in the init payload; `lang.ts` consumes it (drop the
      `navigator.language` read) — ONE source of truth.
- [ ] Fill the fork table for the locales Vditor ships, or explicit en fallback for missing
      keys (no more partial tables; a missing-key fallback test enforces the invariant).
- [ ] Verify: L1 lang-resolution unit (host locale wins, unknown → en, table completeness);
      L2 harness boot with a forced init locale → fork labels match; L3 default-locale
      smoke (no "undefined" strings).

## Scope (parked phases)
Two separate string surfaces:
- **Extension host** (`src/extension.ts`, `src/wiki.ts`): `showError` /
  `showInformationMessage` / `showWarningMessage`, `showQuickPick` titles &
  placeholders, the "Create Page" action label, etc.
- **package.json contributions**: command `title`s, setting `description`s.
- **Webview** already has its own `Langs` table (`media-src/src/lang.ts`) — leave
  that mechanism, just make sure new strings go through it too.

## Steps
1. `package.json` command/setting titles → replace literals with `%key%` and add
   `package.nls.json` (default/en) + `package.nls.<locale>.json` (e.g. `pl`).
2. Extension-host strings → wrap in `vscode.l10n.t(...)`; add bundle files under
   `l10n/` (`bundle.l10n.json`, `bundle.l10n.pl.json`) and point
   `package.json` `"l10n": "./l10n"`.
3. Bump `engines.vscode` + `@types/vscode` to at least `^1.73` (or the task-33 floor).
4. Provide a Polish translation as the first non-English locale.

## See also
- `33-themeicon-tab.md` — if taken, the engines floor is `^1.110` and this bump is free.

## Verify
Switch VS Code display language to `pl` → command titles, settings descriptions, and
runtime messages appear in Polish; English fallback intact otherwise.
