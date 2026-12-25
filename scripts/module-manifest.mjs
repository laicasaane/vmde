#!/usr/bin/env node
// Task 460 — single source of truth for the module decomposition (host `src/` + webview
// `media-src/src/`). Checked in from `tmp/modmap3.mjs`'s `G` map (Fable's corrected grouping),
// reconciled against the tree as it stands NOW — modmap3.mjs was measured 2026-07-30 and a
// session's worth of new files landed since (code-ref-*, escape-*, outline-keyboard,
// roving-tabindex, same-doc-anchor, toolbar-icons, wiki-chip-a11y on the webview side;
// heading-slug, code-ref-core on the host side; `list-tight.ts` was deleted). The one-line
// reasoning for every reconciled file is in the phase-0 report, not reproduced here as prose —
// see inline comments below for the short version.
//
// IDs are bare basenames (no extension, no directory) keyed against the WHOLE tree — verified
// globally unique across `src/` + `media-src/src/` (187 files, 187 distinct basenames, including
// `diagram-engines/`, `stubs/`; the build-artifact `media/` dir is excluded). Each entry has a
// `dir` (the file's TARGET directory relative to its root) AND a `module` (its identity for
// grouping/cycle-check purposes) — these are DIFFERENT fields, not derived from each other.
//
// Corrected in phase 3 (task 460): the original version derived module identity FROM `dir`,
// which meant nesting a subdirectory under an existing module silently invented a new module.
// `diagrams/engines/`, `diagrams/d2/engines/` and `chrome/stubs/` are directories INSIDE the
// `diagrams`, `diagrams/d2` and `chrome` modules respectively (per the task table's own
// `engines/{...}` shorthand) — not siblings. Left un-split, the phase-3 cycle re-check reported a
// `diagrams <-> diagrams/engines` bidirectional pair that was never real: under the original
// `tmp/modmap3.mjs` grouping (one flat `diagrams` bucket including the engine files),
// `custom-diagrams -> vega` and `vega -> faithful-render` were intra-module edges, invisible to a
// cross-group scan — that's why the original measurement reported 1 pair, not 2. A manifest that
// conflates directory with module identity would have baked that false cycle straight into
// phase 4's boundary meta-test. `moduleDirFor(id)` still answers "where does this file go"; the
// new `moduleIdFor(id)` answers "which module is this file part of" — phase 4 and any cycle check
// must use the latter for grouping, never the manifest object's own keys (those are dir-shaped,
// not module-shaped, by construction — see WEBVIEW_MODULES below).
//
// This file is DATA + assertion tooling, not the codemod. `scripts/codemod-module-move.mjs`
// resolves import targets by scanning the tree (basename -> current absolute path), not by
// walking these tables at rewrite time — see that file's header for why that's the design that
// makes "no-op on an already-correct tree" hold. The manifest's job is (a) this totality/
// disjointness assertion, (b) telling `git mv` where each file goes in phases 1-2, (c) the
// phase-4 boundary meta-test (cycles, allowlist, `shared/` no-sibling-imports).
//
// Run directly (`node scripts/module-manifest.mjs`) to assert the manifest is TOTAL and
// DISJOINT against the tree on disk, wherever files currently sit (pre-move flat, or post-move
// in their module dirs — both are valid states this checks).

import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const HOST_ROOT = path.join(ROOT, 'src')
const WEBVIEW_ROOT = path.join(ROOT, 'media-src', 'src')

// ---------------------------------------------------------------------------------------------
// Host `src/` -> 9 modules (47 files: task file's 44 baseline + heading-slug + code-ref-core +
// product-identity; `platform/` split into `app/`+`platform/` in phase 3, see below).
//
// DECIDED (phase-0 review, team-lead): `heading-slug.ts` AND `md-scan.ts` both go in `shared/`.
// `heading-slug` is imported cross-side by `media-src/src/same-doc-anchor.ts` — the criterion for
// `shared/` is "part of the cross-side contract," not "is a leaf," so it qualifies by definition.
// `md-scan` comes with it because `heading-slug` needs it and `md-scan` is itself a true level-0
// leaf (task doc's own measurement), so it cannot violate "`shared/` imports nothing from
// siblings" (phase-4 assertion). `markdown/`'s remaining files (minimal-diff-writeback,
// outline-tree) now import from `shared/` — the same relationship every other
// module already has to it. The rejected alternative (heading-slug -> markdown/ + a phase-4
// allowlist exception for a webview -> markdown/ cross-side edge) would have put a hole in "the
// webview reaches into src/shared/ and nowhere else" on day one — not worth the one avoided move.
export const HOST_MODULES = {
  shared: {
    module: 'shared', dir: 'shared',
    ids: [
      'protocol',
      'block-types', // Task 298 — shared transform labels/status vocabulary for host and webview.
      'message-shape',
      'theme-registry',
      'mermaid-palettes',
      'echarts-theme',
      'echarts-gallery',
      'front-matter', // Task 207 — pure front-matter properties model (the `yaml` parse), host-reusable.
      'front-matter-edit', // Task 725 — pure byte-preserving front-matter edit core (the `yaml` CST), host-reusable.
      'wiki-core',
      'code-ref-core', // NEW (task 229) — true leaf, only importer is webview code-ref-decorate.ts
      'incremental-admission', // Task 537 — pure host/webview complexity contract + reason codes.
      'heading-slug', // NEW (task 243) — see the DECIDED note above
      'id-target', // Task 556 — pure HTML ID-target scanner shared by host and webview.
      'md-scan', // moved from markdown/ alongside heading-slug, see the DECIDED note above
      'section-move', // Task 222 exact source section planner shared by host and webview.
      'block-move', // Task 259 — exact block/list ownership and separator-aware move planner.
      'product-identity', // Task 519 expands the custom-editor authority into all product IDs;
      // header comment for why (a package.json-declared id, zero deps, needed by both platform/
      // and wiki/; MarkdownEditorViewType moved here out of platform/tab-targeting.ts).
      // MOVED from wiki/ (phase 3 finding: webview links/ leaked into wiki/, not shared/, via
      // same-doc-anchor.ts). Zero imports; own header comment already said "Shared with task
      // 243" before the layout agreed.
      'link-target',
      // MOVED from lute/ (phase 3 finding: closes the ORIGINAL lute-gap-repair leak named in
      // this task's own opening ground-truth measurement — phase 0 moved 6 of the 7 leaked host
      // modules into shared/ and left this one behind). lute-block-repair comes with it exactly
      // as md-scan came with heading-slug: lute-gap-repair's only dependency, itself zero
      // imports, own header comment already said "the extension host... and the webview...
      // share this module." lute-host.ts stays in lute/ and imports both from shared/ now — the
      // ordinary relationship every module has to it.
      'lute-gap-repair',
      'lute-block-repair',
      // NEW (task 499) — `clamp(v, lo, hi)`, the one numeric primitive both trees had been
      // hand-rolling as `Math.max(lo, Math.min(v, hi))`. Zero imports; lives here rather than in
      // either tree because host (session/reveal-range.ts) and webview (source-map, caret,
      // echarts-retheme, d2-geometry, …) both call it.
      'clamp',
      // NEW (task 580) — the shared shortcut table (command, title, identity, keys, `when`,
      // route), the single owner of every VMDE shortcut since CP3-1 absorbed task 505's
      // `format-hotkeys` (deleted; do not re-add). Imports only protocol.ts types; host
      // (app/commands.ts) imports it directly, webview (chrome/toolbar.ts, bridge/message-router.ts)
      // reaches across the tree — the same cross-side-contract relationship as protocol.ts.
      'editor-shortcuts',
      // NEW (task 704) — code-span-aware table-cell reading (pre-parse escape, IR DOM escape, save-path
      // form restore, Lute patch); moved from markdown/table-pipe-escape. Imports only md-scan; the
      // webview table commands and preload.ts import it directly, host importers (lute-host, doc-sync,
      // editor-session, minimal-diff-writeback) likewise.
      'table-code-pipes',
      // NEW (task 726) — padding of a backtick at a code span's edge in the DOM Lute reads. Zero
      // imports; installed by lute-host.ts and the webview's preload.ts.
      'code-span-edges',
      // NEW (task 733) — table row byte-preserving splice and cell round-trip helpers, moved from
      // markdown/minimal-diff-writeback; the host file imports them back and the webview text model reuses them.
      'table-row-splice',
    ],
  },
  markdown: { module: 'markdown', dir: 'markdown', ids: ['diff-lines', 'minimal-diff-writeback', 'outline-tree', 'reading-time'] },
  lute: { module: 'lute', dir: 'lute', ids: ['lute-host'] },
  writeback: { module: 'writeback', dir: 'writeback', ids: ['writeback-controller', 'history-coupling', 'git-diff', 'git-conflict', 'doc-sync', 'sync-state', 'delta-validate', 'delta-writer'] },
  wiki: { module: 'wiki', dir: 'wiki', ids: ['wiki', 'wiki-cache', 'wiki-front-matter', 'wiki-key-store', 'wiki-session'] },
  'webview-host': { module: 'webview-host', dir: 'webview-host', ids: ['html-builder', 'webview-message-shape', 'diagram-cache-host', 'panel-config'] },
  // Split from the original single `platform/` (phase 3 finding 3, measured before moving):
  // `platform/` held both composition-root SINKS (extension, markdown-editor-provider — import
  // nearly everything) and LEAVES (host-log, state-keys, active-panels, tab-targeting,
  // editor-config, default-mode, host-session-state — imported by nearly everything). A module
  // holding both structurally cycles with every module in between — measured 3 bidirectional
  // pairs (platform<->session, platform<->webview-host, platform<->wiki) where the task's
  // "host src/ is an acyclic DAG" claim was a FILE-level fact, never checked at module level.
  // `app` = the sinks; `platform` keeps the leaves. Verified: this resolves platform<->session
  // and platform<->webview-host outright; platform<->wiki needed a separate fix (see
  // shared/product-identity.ts's header) since it wasn't a sink/leaf artifact.
  app: { module: 'app', dir: 'app', ids: ['extension', 'markdown-editor-provider', 'commands', 'status-bar'] },
  platform: {
    module: 'platform', dir: 'platform',
    ids: [
      'active-panels',
      'tab-targeting',
      'state-keys',
      'host-log',
      'host-session-state',
      'editor-config',
      'edit-perf', // Task 538 — E2E-only bounded host stage correlation; no production telemetry.
      'default-mode',
      'copy-files-destination', // Task 88 — VS Code markdown.copyFiles.destination-compatible glob/template resolver.
      'last-write-wins', // Task 657 — memento writes that survive stale storage broadcasts.
    ],
  },
  session: {
    module: 'session', dir: 'session',
    ids: [
      'editor-session',
      'preview-task-checkbox-edit', // Task 220 — guarded one-marker host edit planner.
      'reveal-caret',
      'reveal-range',
      'image-asset-watcher', // NEW (task 513) — per-document watcher over the local image files the
      // markdown references; its only importer is editor-session.ts, intra-module.
      // MOVED from wiki/ (phase 3 finding: platform<->wiki cycle). asset-link-actions.ts's ONLY
      // real importer, repo-wide, was session/editor-session.ts (measured — nothing in wiki/
      // imports it) — it handles link routing, cross-file link resolution, asset upload, and
      // code references (task 229); wiki-link opening is one branch, not its identity, same
      // shape as escape-toolbar's toolbar destination not being its identity. Its own 2 imports
      // from platform/ (editor-config's cfgFor/getAssetsFolder, active-panels' findPanelForUri)
      // were the entire wiki->platform direction of the cycle — moving it collapses that
      // direction to zero, leaving only platform->wiki via tab-targeting->isWikiFile (acyclic,
      // no reverse edge into platform/ from wiki/ or app/).
      'asset-link-actions',
      'recovered-edits', // Task 733 / 036 (E2) — the untitled "Recovered edits" document of refused replay edits.
      'reading-position-store', // Task 275 — capped workspaceState LRU for per-document positions.
      'emoji-recents-store', // Task 576 feedback-path pass — renamed from `emoji-recents` (the
      // basename collided with the unrelated webview `editing/emoji-recents.ts`, tripping the
      // manifest's cross-tree uniqueness check); per-workspace recent-emoji persistence, only
      // importer is editor-session.ts, intra-module.
    ],
  },
}

// ---------------------------------------------------------------------------------------------
// Webview `media-src/src/` -> the task table's 13 named modules (`diagrams` further splits into
// diagrams/{engines,d2,d2/engines,plantuml,mermaid} sub-dirs; `chrome` gains a `stubs` sub-dir) —
// 141 files: task file's 132 baseline, minus deleted `list-tight`, plus 9 new files reconciled
// against the current tree, plus `stubs/vditor-toolbar-stubs.ts`. `diagram-engines/` is renamed
// `engines/` and nested under `diagrams/` (and `diagrams/d2/` for the d2 engine file) per the
// task table's own `engines/{...}` shorthand.
export const WEBVIEW_MODULES = {
  testing: {
    module: 'testing', dir: 'testing',
    ids: [
      'edit-counters', // Task 733 — end-to-end-only edit-path counters; installed by finish-init
      'e2e-readiness', // task 512 — gated test-only lifecycle observability; zero imports
      'real-lute', // Task 574 — test-only vendored-Lute loader for serializer-parity units
      'budget-harness', // Task 733 / 012-19 — test-only counted budget harness (fixtures, DOM counts, cost clock, fake lanes)
    ],
  },
  util: {
    module: 'util', dir: 'util',
    ids: [
      'unit-changes', // Task 733 — live unit types shared by editing and bridge.
      'webview-log',
      'wrap-hint-mark', // Task 640 — wrap-hint span definition, own-write proof for observers and HTML strip.
      'screen-reader', // Task 265 — editor labels plus the single polite live-region authority.
      'reduced-motion', // Task 266 — OS preference and scripted-scroll behavior authority.
      'theme-kind', // Task 267 — four-value workbench theme and high-contrast class authority.
      'source-map',
      'math-source', // Task 551 — source-byte helpers shared by GitHub inline-math rendering tests.
      'stream-chunk',
      'slice-plan', // Task 735 — pure top-level slice plan (row groups for large tables) of the sliced open.
      'document-text', // Task 643 — the document text while no edit view is built.
      'open-metrics', // Task 643 — open timings read by the real-VS-Code timing spec.
      'preview-chunk', // Task 643 — pure full-Preview chunk and footnote plan.
      'debounce',
      'selection-write', // Task 664 — marked selection writes; caret.ts registers its intent retirer here.
      'background-budget', // Task 733 / 012-19 — one budgeted scheduler (frame and idle lanes) for background jobs.
      'deep-merge',
      'disposables',
      'observe-coalesce',
      'block-action-declines', // Task 733 — test-only counts of declined block actions (end-to-end runs only).
      'mutation-impact', // Task 535 — neutral mutation classifier shared by chrome/nav/diagram
      // consumers; keeping it in util avoids cycles back through the editing module.
      'format-timestamp',
      'lang',
      'platform',
      'load-script',
      'utils',
      'types',
      'inner-vditor',
      'roving-tabindex', // NEW (task 456/458) — generic composite-widget primitive; used by
      // outline-keyboard (nav/) today and designed for escape-toolbar (chrome/) too — 2 unrelated
      // domain callers is exactly the util/ criterion (decision #2 in the task file).
      'vscode-api', // MOVED from bridge/ (task 460 addendum, post-close): both its imports are
      // type-only, so it is a true zero-value-import leaf — it lives topically near "host
      // messaging" but has no dependency on bridge/, and its 4 non-bridge importers
      // (chrome/clipboard/links/util, all bare side-effect `import`) closed 4 real bridge<->X
      // cycles the original from-only extraction never saw. See module-boundaries.test.ts.
      'caret-gesture', // NEW (tasks 457/459 unification) — the shared Ctrl/Cmd+Enter caret-gesture
      // dispatcher both links/link-click-fix.ts and editing/callout-popover-keys.ts register
      // against. Lives in util/ (not either caller's own module) because BOTH already have an
      // allowed edge to util/ — links->util and editing->util — so this needed zero new allowlist
      // entries; placing it in either caller's module would have needed one (task 460's standing
      // rule: move the file rather than widen the allowlist).
    ],
  },
  'diagram-kit': {
    module: 'diagram-kit', dir: 'diagram-kit',
    ids: [
      'engine-registry',
      'diagram-dom',
      'diagram-error',
      'diagram-loading',
      'diagram-note',
      'diagram-surfaces',
      'diagram-palette',
      'd2-config',
      'native-offscreen',
      'diagram-config-delta',
      'svg-recolor', // NEW (task 502) — shared SVG foreground-to-currentColor repaint pulled out
      // of graphviz-render.ts and plantuml-render.ts (jscpd duplication cleanup); intra-module
      // edge, no allowlist change.
    ],
  },
  boot: {
    module: 'boot', dir: 'boot',
    ids: ['vditor-theme', 'main', 'preload', 'finish-init', 'toolbar-flow-install', 'init-payload', 'deferred-edit-view', 'vditor-init', 'vditor-options', 'live-config', 'editor-session-state',
      'build-gate', // Task 735 — the input gate and lock of a sliced build.
      'frame-pace', // Task 735 — the pause between the held observers of a sliced build.
      'sliced-update', // Task 735 — a whole-text host update rendered in place in slices.
      'sliced-switch', // Task 735 — the sliced IR <-> WYSIWYG switch (cover, build, prebuilt commit).
    ],
  },
  // `editor-actions` (task 580) — the gated dispatcher for `editor-action` host messages; its only
  // production importer is message-router, an intra-module edge.
  // Task 730 — `line-reveal`: the reveal-line surface dispatch (IR/WYSIWYG via nav, Split, Preview).
  // Task 733 — `change-set` (pure text-change arithmetic), `unit-lute` (per-unit Lute string functions), `text-model` (units, pairing, proof, rebind), `model-sync` (leaf sync) and `model-structure` (root, table and list windows); `unit-dom` (the DOM adapter and mutation observer of the model) `unit-schedule` (idle and pre-touch proofs, pre-touch listeners, rotating audit) and `model-session` (the per-editor model, its build points and the shadow comparison). `boot` imports `model-session`; the model session calls `installModelSync()` (model-structure) once at start-up, and `sync()` returns `sync-error` until then. `model-block-units` maps the confirmed units to the source-block index units (injected by `boot/finish-init.ts`; `nav` never imports it). `unit-feed` provides the IR session's live units and per-frame unit changes to `editing`, `nav`, `links` and `chrome` through `util/unit-changes` (provided by `boot/finish-init.ts`). `delta-sync` publishes the model's changes as `edit-delta` messages and handles `baseline` and `restore-baseline`. `unit-capture` (task 004) captures and restores the HTML of changed units for the unit history engine. `apply-text` (task 010) plans and commits an apply (a text change written into the IR DOM unit by unit); `unit-dom` installs it. `definition-units` (task 017) scans and lists the model-only kinds `definition`, `footnote` and `toc` and holds their Lute string helpers; `definition-index` (task 017) indexes definitions, footnotes and their references and re-renders the dependents of a definition change in background jobs. `replay-target` (task 733 / 036) holds the target, logical and rendered coordinate spaces of an exact history replay; `replay-budget` (task 733 / 036) times its atomics and charged deferred work against the 15 ms replay budget.
  bridge: { module: 'bridge', dir: 'bridge', ids: ['message-router', 'editor-actions', 'edit-sync', 'edit-sync-tuning', 'save-flush', 'pending-edit', 'incremental-md', 'sv-source-relation', 'line-reveal', 'change-set', 'unit-lute', 'text-model', 'model-sync', 'model-structure', 'unit-dom', 'unit-schedule', 'model-session', 'model-block-units', 'unit-feed', 'delta-sync', 'unit-capture', 'apply-text', 'definition-units', 'definition-index', 'sv-chunks', 'sv-units', 'replay-target', 'replay-budget'] },
  editing: {
    module: 'editing', dir: 'editing',
    ids: [
      'switch-events', // Task 735 — the applied edit-mode switch, for readers that assumed a synchronous switch.
      'details-source', // Task 574 — Details source index, block-range resolver and status classifier.
      'details-selection-state', // Task 574 — passive Details state from the shared source index.
      'sv-selection-edit', // Task 619 — pure ownership predicate and text model for VMDE-owned SV selection edits at a line start.
      'ir-whole-document-edit', // Task 617 — document-level beforeinput route that replaces a whole-document IR selection DOM-exactly (a closing fence's hidden marker survives the native delete).
      'sv-selection-edit-dom', // Task 619 — document-level beforeinput/keydown routes and the synchronous cut hook that perform the owned SV edit.
      'caret',
      'caret-preserve',
      'caret-scroll',
      'editor-caret',
      'ir-page-navigation', // Task 612 — redoes a stalled PageUp/PageDown next to collapsed inline code in IR.
      'initial-caret',
      'focus-restore',
      'text-field-history', // Task 603 item 2 — VMDE-owned Undo/Redo history of the webview's text fields (Find, Replace, popovers); the router's Undo/Redo branch uses it instead of execCommand.
      'gap-paragraph',
      'trailing-paragraph', // NEW (task 472) — split out of gap-paragraph.ts to break the
      // caret<->gap-paragraph import cycle; intra-module edge, no allowlist change.
      'nav-geometry', // NEW (task 473) — pure caret/block geometry shared by callout-nav.ts,
      // gap-nav.ts and gap-paragraph.ts (jscpd duplication cleanup); intra-module edge, no
      // allowlist change.
      'gap-boundary', // NEW (task 292) — the pure "which boundaries have no reachable caret
      // position" rule; intra-module edge (reads trailing-paragraph's isAtomicBlock).
      'gap-nav', // REPLACES 'hr-nav' (task 292) — hr-nav.ts was retired into it so a single
      // keydown handler owns every void boundary, not one per bug.
      'gap-click', // NEW (task 292) — the same boundaries reached with the mouse; the only part
      // that needs real layout (hit-testing the thin strips between rendered blocks).
      'gap-nav-fixture', // NEW (task 292) — jsdom scaffolding SHARED by gap-nav.test.ts and
      // gap-click.test.ts (stubbed rects: jsdom has no layout, and both movers read it). Not a
      // `.test.ts` file — vitest would collect it as an empty suite — so the manifest, which
      // ignores `*.test.ts` and nothing else, has to carry it like any other module file.
      'list-backspace',
      'code-block-enter', // Task 627 — capture-phase relocation of Enter from a code block preview into its code.
      'block-transform', // Task 298 — pure exact-source block planner and target metadata.
      'block-transform-command', // Task 298 — retained, guarded editor transaction.
      'block-action-client', // Task 259 guarded webview host-action adapter.
      'selection-bubble-state', // Task 285 pure selection/IME eligibility and wiki target validation.
      'selection-format-actions', // Task 285 shared IR/WYS formatting dispatch.
      'selection-bubble', // Task 285 selection-local formatting and Turn Into UI.
      'selection-link-plan', // Task 285 exact selected source Link/Wiki splice.
      'selection-link-actions', // Task 285 guarded text-only authoring adapter.
      'link-popover-plan', // Task 297 exact inline link/image candidate and rewrite planner.
      'link-popover', // Task 297 source-proven IR link/image actions outside the editor DOM.
      'list-normalize', // NEW (task 255) — "Fix list numbering" / "Renormalize all lists";
      // shares list-backspace.ts's spin-outerHTML-through-Lute primitive.
      // 'list-tight' DELETED since modmap3.mjs was measured — do not re-add.
      'fix-table-ir',
      'spin-skip-fence',
      'spin-strip',
      'toc-invalidation',
      'wysiwyg-code-highlight',
      'code-source',
      'edit-activity',
      'unit-spin', // Task 733 — unit spin decision and DOM write for a key in a table cell or list item.
      'html-comment',
      'svg-data-image-adapter',
      'rewrap-markdown', // Task 273 — pure Markdown-aware range formatter shared by manual and automatic wrapping.
      'rewrap-command', // Task 273 — mode-aware selection, caret, undo, and command transaction adapter.
      'auto-wrap', // Task 516 — cancellable trailing-debounce controller for eligible prose input.
      'live-line-breaks', // Task 516 — lossless soft/hard break identity across Lute render/spin/serialize.
      'table-hotkey',
      'vditor-chord-actions', // Task 580 CP2-10 — heading 1–6, edit-mode and task-checkbox commands as contained Vditor chords.
      'table-source-selection', // Task 553 — exact detached-cell canonical offset proof for ordinary tables.
      'html-subscript', // Task 553 — reversible reading-state presentation for authored SUB markers.
      'html-inline-token', // Task 553 — strict Vditor html-inline token parser shared with authoring.
      'html-subscript-action', // Task 553 — pure canonical SUB action classification and splices.
      'html-subscript-command', // Task 553 — guarded SUB toolbar transaction and directional selection restore.
      'math-insertion', // Task 551 — retained-selection transaction for GitHub inline Math.
      'id-insertion', // Task 556 — More-menu HTML ID target transaction.
      'inline-picture', // Task 557 — source-faithful inline PICTURE reader and More-menu transaction.
      'history-store', // Task 003 — the HistoryStore interface and the old-engine adapter over Vditor's Undo.
      'unit-history', // Task 004 — the IR unit history engine: entries of changed-unit captures, history deltas, the store delegate.
      'undo-keybind',
      'undo-boundaries', // Task 293 — explicit event/syntax-promotion history checkpoints.
      'undo-snapshot-neutral', // Task 610 — Undo caret-marker snapshots as source-neutral index scopes.
      'caret-block-rendering', // Renders the caret's new block before a key acts natively (large documents).
      'undo-restore-caret', // Task 597 — Undo/Redo caret fallback for snapshots without a usable marker.
      'replay-selection', // Task 733 / 036 — the caret of a unit an exact history replay renders, and the change of an input from its captured intent.
      'undo-block-restore', // Task 720 — block-scoped Undo/Redo snapshot restore for the patched Vditor renderDiff.
      'format-hotkey-context', // Task 596 — pure live-selection gate for the toolbar hotkey classes.
      'undo-redo-keys', // Task 733 / 036 D-18 — parser and matcher of the IR-owned Undo/Redo chords.
      'format-hotkey-guard', // NEW (task 505) — capture-phase preventDefault-only guard blocking
      // the browser's native contenteditable execCommand for Ctrl/Cmd+B/I/U whatever the user
      // binds (task 580 policy 7), plus the command selection snapshot; see its own header.
      'find-engine', // Task 196 rework — pure literal find/replace engine over exact source.
      'preview-find', // Task 643 — Find over the rendered Preview text.
      'find-source', // Task 196 rework — exact Find source and matches keyed by source identity.
      'find-align', // Task 196 rework — bounded exact↔rendered offset alignment (pure).
      'find-map', // Task 196 rework — lazy per-block exact-match → DOM range mapping.
      'wrap-hint-runs', // Task 640 S2c — layout-free DOM side of the engine: hintable text, runs, rewriting a run's hints.
      'wrap-hint-engine', // Task 640 S2b — DOM engine: near-viewport observer, budgeted reads, one write phase, inline code first.
      'wrap-hints', // Task 640 — pure wrap-hint break positions and tiered planner for words too wide for their line.
      'selection-source-proof', // Task 604 — marker-free DOM selection → exact-source proof through Find's rendered plan.
      'sv-source-proof', // Task 605 — marker-free SV selection → exact-source proof and rendered-span splice.
      'selection-scope', // Tasks 506/288 — capture-phase word expansion plus shared IR structural
      // scope walking/staged selection; pairs with format-hotkey-guard and keeps one eager module.
      'callouts',
      'details', // Task 257 — paired HTML-block edit-mode disclosure controller.
      'details-toggle', // Task 533 — source transform, transaction, and toolbar state.
      'snippet-templates', // Task 257/221 — shared ;; registry and hint undo boundary.
      'callout-nav',
      'front-matter-table', // Task 207 — YAML front matter as a read-only properties table.
      'front-matter-entry', // Task 207 — esbuild entry of the lazy front-matter parser bundle (like d2-entry).
      'front-matter-editor', // Task 725 — cell editors, row actions and the exact-source edit transaction.
      'front-matter-edit-model', // Task 725 — lazy-bundle table model and whole-document edit (the `yaml` side).
      'callout-popover-keys', // NEW (task 459) — Ctrl/Cmd+Enter (shared dispatcher, tasks 457/459
      // unification) focuses the callout popover controls + Escape returns focus to the editor
      'preview-caret', // Task 652 — restores the editor selection after Preview is turned off.
      'preview-morph',
      'sv-input-spin', // Task 733 / 015 — window hooks of the Source input and mode-switch patches (V-S1, V-S2).
      'split-preview-units', // Task 733 / 015 — the Split pane renders the Source units that changed (V-S4).
      'preview-render', // Task 643 — VMDE full-Preview renderer (chunked Md2HTML assembly).
      'preview-state', // Task 530 — content/config generations and explicit Preview reuse authority.
      'preview-task-checkboxes', // Task 220 — source-owned Preview/SV checkbox click controller.
      // Moved from chrome/ (phase 3 finding: chrome<->editing cycle). escape-arm/escape-toolbar
      // are a capture-phase keydown interceptor bound to the editing surface — same shape as
      // undo-keybind/table-hotkey/gap-nav/callout-nav above, all already here; it also restores
      // the caret. The toolbar is its destination, not its identity. roving-tabindex (util/) and
      // inner-vditor (util/) don't follow — nothing else in escape-toolbar's own dependency set
      // was chrome-specific.
      'escape-arm', // MOVED from chrome/ (task 456) — toolbar-escape state machine
      'escape-toolbar', // MOVED from chrome/ (task 456) — drives toolbar DOM + roving tabindex
      'dblclick-word-select', // NEW (task 485) — trims a double-click word selection's trailing
      // whitespace (Windows-only Chromium over-selection); document-level listener, intra-module.
      'emoji-insertion', // Task 576 reconciliation — emoji vendor: retained-selection insertion transaction.
      'emoji-picker', // Task 576 reconciliation — emoji vendor: More-menu picker UI.
      'emoji-recents', // Task 576 reconciliation — emoji vendor: webview-side recent-emoji state.
      'github-color-literals', // Task 576 reconciliation — GitHub inline color-swatch source transform.
      'list-normalize-source', // Task 576 reconciliation — pure list-renumbering source planner,
      // split out alongside list-normalize.ts.
      'list-normalize-source-command', // Task 576 reconciliation — guarded transaction over
      // list-normalize-source.ts.
      'table-actions', // Task 576 reconciliation — table row/column insert/delete source actions.
      'table-cell-selection', // Task 576 reconciliation — table cell-range selection state.
      'table-format', // Task 576 reconciliation — pure table column alignment/format planner.
      'table-format-command', // Task 576 reconciliation — guarded transaction over table-format.ts.
      'table-operations', // Task 576 reconciliation — shared table structural-edit primitives.
      'table-wysiwyg-controls', // Task 576 reconciliation — WYSIWYG table row/column control affordances.
    ],
  },
  clipboard: { module: 'clipboard', dir: 'clipboard', ids: ['clipboard-line', 'paste-transform', 'paste-inline-code', 'paste-table', 'image-convert', 'upload-handler', 'upload-name', 'code-copy'] },
  links: {
    module: 'links', dir: 'links',
    ids: [
      'link-click',
      'link-click-fix',
      'sv-source-link', // Task 542 — pure source-faithful resolver for Lute's flat SV link spans.
      'reference-source', // Task 550 — exact reference-definition source index and edit planner.
      'link-open-policy',
      'link-url',
      'raw-href',
      'wiki-serialize',
      'wiki-keys', // Task 636 — chip restyle + `[[` loading row while the host's wiki page keys are pending.
      'custom-renderer',
      'code-ref-decorate', // NEW (task 229) — "link cluster" per the task list; clickable code refs
      'code-ref-resolve', // NEW (task 229) — host round-trip for the above, paired 1:1
      'same-doc-anchor', // NEW (task 243) — "link cluster"; same-document #fragment anchor links
      'caret-link', // NEW (task 457) — pure "which link-like element is the caret in" + its decoration
      'image-refresh', // NEW (task 513) — revalidates the cached resource URL of an image whose file
      // was replaced on disk. Lives in links/ (the "resolve a URL the document points at" cluster,
      // next to raw-href/link-url); its only importer is bridge/message-router, an allowed edge.
      'caret-link-decorate', // NEW (task 457) — selectionchange DOM wiring for caret-link's pure core
      'link-like-semantics', // Task 265 — shared accessible roles/names for wiki and code-ref chips.
      'bare-url-match', // Task 655 — pure GFM extended-autolink matcher (www., http(s)://, email).
      'bare-url-decorate', // Task 655 — DOM decorator: bare URLs as links in IR/WYSIWYG/Preview/Split preview.
      'link-tooltip', // Task 731 — link and image hover tooltips (target as written), all four surfaces.
      'html-link', // Task 654 — pure recognition of inline raw HTML anchors (open token href, caret lookup); editing/html-subscript.ts imports it.
    ],
  },
  nav: {
    module: 'nav', dir: 'nav',
    ids: [
      'outline',
      'outline-resize',
      'outline-state', // Task 650 remembered Outline open state.
      'outline-reorder', // Task 222 delegated webview heading reorder.
      'outline-move-routes', // Task 630 host-planned outline move handshake (both routes).
      'block-handle', // Task 259 external block handle and indicator.
      'unit-pairing', // Task 733 — DOM-to-source pairing helpers moved out of block-handle.
      'source-block-index', // Task 574 shared per-revision source block index (injected deps).
      'heading-align',
      'preview-scroll-preserve',
      'split-scroll-sync',
      'viewport-gate',
      'outline-keyboard', // NEW (task 458) — outline tree keyboard nav, co-located with outline.ts
      'outline-viewport-sync', // NEW (task 517) — persistent outline-to-content viewport projection
      'section-range', // NEW (task 289) — shared hierarchical heading-section primitive
      'section-hoist', // NEW (task 289) — IR/WYS view scoping, breadcrumb and reveal lifecycle
      'section-indent', // Task 649 — pure heading-level depth core for section indentation.
      'preview-raw-headings', // Task 660 — Preview-only source mask that marks raw HTML headings.
      'section-fold', // Task 258 — persisted heading/list folding and navigation auto-unfold.
      'block-anchor', // Task 275/274 — shared resilient DOM-block identity primitive.
      'reading-position', // Task 275 — post-settle restore and debounced webview persistence.
    ],
  },
  chrome: {
    module: 'chrome', dir: 'chrome',
    ids: [
      'toolbar',
      'toolbar-actions',
      'toolbar-dismiss',
      'toolbar-scroll-guard',
      'floating-overlay', // Task 285 body-owned overlay manager shared with later link popover.
      'native-popover-position', // Task 570 measured Vditor element-panel placement.
      'busy-cursor',
      'prerender-overlay',
      'sv-gutter-plan', // Task 645 — pure planning for the Split View source gutter (digits, rows, labels).
      'sv-gutter', // Task 645 — Split View source gutter overlay (line numbers and wrapped-row marks).
      'open-preview',
      'responsive-tables',
      'diff-markers',
      'toolbar-icons', // NEW (task 470) — extracted out of toolbar.ts, only importer is toolbar.ts
      'toolbar-overflow', // NEW (task 492) — responsive row measurement + DOM reparenting shell
      'source-pane-state', // Task 733 — data-vmde-source-pane on .vditor-content from .vditor-sv visibility.
      'toolbar-collapse', // Task 631 — collapse/expand toggle: state key, class, aria and icon swap.
      'toolbar-flow', // Task 642 — pure row/More flow planner (no DOM).
      'toolbar-tips', // Task 642 — tooltip descriptions and tip direction (no state).
      'toolbar-row-hover', // Shared hover box for More and Math rows (replaces the native title).
      'hover-tip', // Task 732 — toolbar-style hover box for outline, link and image tooltips.
      'toolbar-layout', // Task 563 — explicit row ownership shared by toolbar, overflow and roving focus.
      'toolbar-menu-position', // Task 563 — bounded toolbar flyout placement at viewport edges.
      // 'toolbar-hotkey-dedupe' DELETED (task 505) — dedupe is no longer needed: every toolbar
      // item a command clicks has `hotkey: ''` (chrome/toolbar.ts); do not re-add.
      'toolbar-submenu-aria', // NEW (task 492 Phase 5) — aria-haspopup/expanded + menu semantics for emoji/headings/edit-mode
      'table-resize', // Task 576 reconciliation — table column/row drag-resize DOM affordance.
      'table-column-widths', // Task 639 — pure content-aware column width allocation.
      'webview-context', // Task 576 reconciliation — shared context-menu command wiring for the webview surface.
    ],
  },
  diagrams: {
    module: 'diagrams', dir: 'diagrams',
    ids: [
      'diagram-retheme',
      'echarts-retheme',
      'flowchart-retheme',
      'custom-diagrams',
      'diagram-runtime',
      'diagram-zoom',
      'diagram-controls', // Task 531 — renderer-independent semantic viewport toolbar.
      'diagram-semantics', // Task 265 — registry-derived role/name stamping and error announcements.
      'diagram-viewport-controller', // Task 531 — registry-derived viewport adapter authority.
      'diagram-fullscreen', // Task 157 — custom overlay that moves the shared wrapper/bar/controller.
      'diagram-zoom-gate',
      'diagram-zoom-keys-gated', // NEW (task 459) — +/-/0 keyboard zoom for markmap/mindmap/geojson/topojson
      'render-cache-client',
      'faithful-render',
      'stream-render',
      'sliced-render', // Task 735 — sliced IR/WYSIWYG build into the live root, beside the large-file stream.
      'abc-fit',
      'echarts-apply',
      'echarts-fit',
      'markmap-fit',
      'graphviz-render',
      'smiles-render',
    ],
  },
  'diagrams/engines': { module: 'diagrams', dir: 'diagrams/engines', ids: ['geojson-topojson', 'nomnoml', 'stl', 'vega', 'wavedrom'] },
  'diagrams/d2': {
    module: 'diagrams/d2', dir: 'diagrams/d2',
    ids: ['d2-entry', 'd2-geometry', 'd2-refine', 'd2-render', 'd2-sketch', 'd2-wasm', 'astar', 'elk-layout', 'elk-entry', 'elk-bundled-shim', 'boot-elk', 'd2-consts', 'd2-layout', 'd2-svg-paths', 'd2-style', 'd2-svg-shapes'],
  },
  'diagrams/d2/engines': { module: 'diagrams/d2', dir: 'diagrams/d2/engines', ids: ['d2'] },
  'diagrams/plantuml': { module: 'diagrams/plantuml', dir: 'diagrams/plantuml', ids: ['plantuml-render', 'plantuml-stdlib', 'plantuml-timing', 'plantuml-retheme'] },
  'diagrams/mermaid': { module: 'diagrams/mermaid', dir: 'diagrams/mermaid', ids: ['mermaid-c4-colors', 'mermaid-elk', 'mermaid-elk-entry', 'mermaid-report', 'mermaid-retheme', 'mermaid-theme'] },
  // stubs/ is redirected to via esbuild-shared.mjs:101's `new URL(...)`, not an import specifier
  // — the codemod's import-rewrite pass will NOT catch that reference; see phase-0 report.
  'chrome/stubs': { module: 'chrome', dir: 'chrome/stubs', ids: ['vditor-toolbar-stubs'] },
}

// Non-.ts files the task calls out to relocate explicitly rather than leave stranded. Not part
// of the id-based .ts manifest above (checkManifest doesn't scan non-.ts files).
// `media/` (media-src/src/media/) is a BUILD ARTIFACT directory — leave in place, not listed.
export const EXTRA_RELOCATIONS = {
  // only importers are d2-quality.test.ts / d2-theme.test.ts, both moving to diagrams/d2/.
  'media-src/src/__fixtures__/d2-raw-layouts.json': 'media-src/src/diagrams/d2/__fixtures__/d2-raw-layouts.json',
}

// ---------------------------------------------------------------------------------------------

function flatten(modules) {
  const idToDir = new Map()
  const idToModule = new Map()
  const dupes = []
  for (const { module, dir, ids } of Object.values(modules)) {
    for (const id of ids) {
      if (idToDir.has(id)) dupes.push(id)
      idToDir.set(id, dir)
      idToModule.set(id, module)
    }
  }
  return { idToDir, idToModule, dupes }
}

// Where does this file live (or need to move to)? A directory, not a module.
export function moduleDirFor(id) {
  const { idToDir: hostMap } = flatten(HOST_MODULES)
  if (hostMap.has(id)) return { side: 'host', dir: hostMap.get(id) }
  const { idToDir: webviewMap } = flatten(WEBVIEW_MODULES)
  if (webviewMap.has(id)) return { side: 'webview', dir: webviewMap.get(id) }
  return undefined
}

// Which MODULE is this file part of, for grouping/cycle-check/allowlist purposes? Not the same
// as moduleDirFor's `dir` — `diagrams/engines/*.ts` files answer 'diagrams' here, not
// 'diagrams/engines' (see the header comment on WEBVIEW_MODULES for why that distinction exists).
export function moduleIdFor(id) {
  const { idToModule: hostMap } = flatten(HOST_MODULES)
  if (hostMap.has(id)) return { side: 'host', module: hostMap.get(id) }
  const { idToModule: webviewMap } = flatten(WEBVIEW_MODULES)
  if (webviewMap.has(id)) return { side: 'webview', module: webviewMap.get(id) }
  return undefined
}

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'media') continue // build artifact dir, left in place
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p, out)
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(p)
  }
}

// Assert totality + disjointness against the tree ON DISK, wherever files currently sit.
export function checkManifest({ verbose = true } = {}) {
  let ok = true
  const report = (msg) => {
    if (verbose) console.log(msg)
  }

  for (const [label, modules, rootDir] of [
    ['HOST', HOST_MODULES, HOST_ROOT],
    ['WEBVIEW', WEBVIEW_MODULES, WEBVIEW_ROOT],
  ]) {
    const { idToDir, dupes } = flatten(modules)
    if (dupes.length) {
      ok = false
      report(`[${label}] DUPLICATE ids in manifest: ${dupes.join(', ')}`)
    }

    const onDisk = []
    walk(rootDir, onDisk)
    const diskIds = new Set(onDisk.map((f) => path.basename(f, '.ts')))

    const missingFromManifest = [...diskIds].filter((id) => !idToDir.has(id))
    if (missingFromManifest.length) {
      ok = false
      report(`[${label}] ON DISK but not in manifest: ${missingFromManifest.sort().join(', ')}`)
    }

    const missingFromDisk = [...idToDir.keys()].filter((id) => !diskIds.has(id))
    if (missingFromDisk.length) {
      ok = false
      report(`[${label}] in manifest but MISSING from disk: ${missingFromDisk.sort().join(', ')}`)
    }

    report(
      `[${label}] modules=${Object.keys(modules).length} manifestIds=${idToDir.size} onDisk=${onDisk.length}` +
        ` ok=${!dupes.length && !missingFromManifest.length && !missingFromDisk.length}`,
    )
  }

  // Global uniqueness: no basename may appear on both sides (the codemod's target-resolution
  // relies on this — see codemod-module-move.mjs header).
  const { idToDir: hostIds } = flatten(HOST_MODULES)
  const { idToDir: webviewIds } = flatten(WEBVIEW_MODULES)
  const crossCollisions = [...hostIds.keys()].filter((id) => webviewIds.has(id))
  if (crossCollisions.length) {
    ok = false
    report(`CROSS-TREE basename collisions (host vs webview): ${crossCollisions.join(', ')}`)
  }

  return ok
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ok = checkManifest()
  if (!ok) {
    console.error('\nmodule-manifest: FAILED — not total/disjoint against the tree on disk.')
    process.exit(1)
  }
  console.log('\nmodule-manifest: OK — total and disjoint.')
}
