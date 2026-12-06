# Task 734 — Deprecate and remove the dagre and ELK Mermaid layouts once Layered is final

**Status:** parked (2026-12-06). Blocked until Mermaid's `layered` layout is out of beta. Do not start before that.
**Origin:** Owner request, 2026-12-06, while adding Layered layout support (Mermaid 12.4.1, `vmde.diagram.mermaid.layout=layered`).
**Severity:** low. Cleanup and size reduction; nothing is broken today.
**Tech stack:** `package.json` setting `vmde.diagram.mermaid.layout`, `media-src/src/diagrams/mermaid/*` (`mermaid-theme.ts`, `mermaid-elk.ts`, `mermaid-elk-entry.ts`, `mermaid-report.ts`), `media-src/src/diagrams/diagram-retheme.ts`, vendored `media-src/vendor/mermaid-layout-elk/`, `media-src/scripts/fetch-mermaid-layout-elk.mjs`, `scripts/check-bundle-size.mjs`, `media-src/build.mjs` (`mermaidElkOptions`), the shared main-thread ELK (`diagrams/d2/boot-elk.ts`, `elk-bundled-shim.ts`; D2 still needs it).
**Depends on:** Layered layout support (this session's change) and Mermaid publishing `layered` as stable.

## Goal

When Mermaid's Layered layout is final (no longer beta), make it the only Mermaid graph layout VMDE offers and remove the dagre and ELK code paths.

## Trigger (do not start until all hold)

1. The Mermaid release notes or docs mark `layered` as stable, not beta/experimental.
2. A released Mermaid version with stable `layered` is vendored (via `media-src/scripts/fetch-mermaid.mjs`).
3. Layered visual quality is accepted by the Owner on the sample corpus (flowchart, class, state, ER, the `mermaid-label-clip` fixture, and the combat diagrams used by the `mermaid-report` spec).

## Plan

1. **Deprecation release first.** Keep all three values. Mark `dagre` and `elk` deprecated in the `package.json` `enumDescriptions` and `deprecationMessage`. Change the default from `dagre` to `layered`. Add a CHANGELOG note. Existing users who chose `dagre` or `elk` keep working for one release.
2. **Removal release (after at least one release cycle).**
   - Narrow the `vmde.diagram.mermaid.layout` enum to `layered` (or remove the setting if nothing else is selectable); decide how a stale stored `dagre`/`elk` value migrates (treat as `layered`).
   - `mermaid-theme.ts`: drop the `dagre` and `elk` branches of `resolveMermaidLayout` and the `|elk` signature fold; inject `layered`.
   - Delete the ELK adapter path: `mermaid-elk.ts`, `mermaid-elk-entry.ts`, `mermaid-report.ts` ELK fallback logic (`mayRequestElk`, `elkFallbackApplies`, `layout-fallback` warning), `media-src/vendor/mermaid-layout-elk/`, `fetch-mermaid-layout-elk.mjs`, the `mermaidElkOptions` build target, and the `mermaid-elk-main.js` entry in `scripts/check-bundle-size.mjs`. Keep the shared ELK (`boot-elk.ts`, `elk-bundled-shim.ts`) because D2 uses it.
   - Handle per-diagram `layout: dagre|elk` in user documents: decide whether to leave Mermaid to resolve it natively or to report a warning in place; document the choice.
   - Remove or rewrite specs and tests tied to the removed layouts: `mermaid-elk.spec.ts`, the `layout-fallback` parts of `mermaid-report.spec.ts` (case C is already `test.fixme`), `mermaid-elk*.test.ts`, and the dagre/elk cases in `mermaid-theme.test.ts`.
   - Update docs and skills that mention dagre/ELK (`README.md` credits, `.agents/skills/vmde-renderer-theming/SKILL.md`, `DEVELOPMENT.md`).
3. Re-measure bundle sizes and the diagram render latency; record before and after.

## Verification

- Focused Vitest for `mermaid-theme` and `diagram-retheme`.
- Real-VS-Code `mermaid-layered`, `mermaid-label-clip`, `mermaid-report` (cases A/B), `mermaid-style-scope` specs pass after `node build.mjs`, under `xvfb-run`.
- A document that still sets `layout: elk` or `layout: dagre` renders without a blank block (documented fallback or warning).
- `npm run quality` passes; `check-vendored-usage` reports no dead vendored ELK adapter.

## Risks

- Layered may not support every diagram type that dagre/ELK cover; confirm per type before removal and keep a fallback if not.
- Users with a stored `dagre`/`elk` value or per-diagram `layout:` directives see changed output; the deprecation release exists to give notice.
- Layered is beta today: its output or config keys may change between Mermaid releases, so re-run the label-clip spec on each Mermaid bump.
