# Task 744 — Restrict privacy-relevant settings in untrusted workspaces

**Status:** planned (2026-12-23). Reproduce first.
**Origin:** backlog review 2026-12-23 (feature review; security finding, no existing task).
**Severity:** high (security and privacy). A cloned repository can switch on remote content for the person who opens it.
**Tech stack:** `package.json` (`capabilities.untrustedWorkspaces`), `src/platform/editor-config.ts`, `src/app/markdown-editor-provider.ts` (CSP inputs), `src/webview-host/html-builder.ts`.
**Depends on:** none.

## Problem

- `capabilities.untrustedWorkspaces` is `limited` but lists no `restrictedConfigurations`.
- `vmde.image.allowRemote`, `vmde.css.external`, `vmde.css.custom` and `vmde.diagram.geo.basemap` have `resource` scope, so a workspace `.vscode/settings.json` can set them.
- The only trust check in the host guards file writes (`src/session/asset-link-actions.ts`). The remote-image setting is read without one.
- Expected result, from VS Code's documented handling of workspace settings in Restricted Mode (not yet reproduced in a running VS Code; step 2 below confirms or refutes it): a repository's own settings can enable remote images or inject CSS. Opening a file can then disclose the user's IP address and that the file was opened. The README says remote images are off by default for this reason.

## Proposed work

1. Add `restrictedConfigurations` for `vmde.image.allowRemote`, `vmde.css.external`, `vmde.css.custom` and `vmde.diagram.geo.basemap`. Review `vmde.wiki.root` and `vmde.image.saveFolder` and record the decision for each.
2. Confirm in real VS Code that a restricted setting from the workspace is ignored until trust is granted, and that a user-level value still applies.
3. Apply the new values when trust is granted, without reopening the editor where that is possible.
4. Document the behavior in the README security section.

## Acceptance

- [ ] In an untrusted workspace with a workspace-level `vmde.image.allowRemote: true`, the webview CSP `img-src` has no `https:` source.
- [ ] The same holds for external and custom CSS and for the map basemap: no workspace-supplied value reaches the webview before trust.
- [ ] After trust is granted the workspace values apply.
- [ ] A manifest test pins the restricted list, so a new privacy-relevant setting cannot ship without a decision.
- [ ] Focused real-VS-Code spec (untrusted folder, CSP check), Vitest, and `npm run quality` pass.

## Test layer

Vitest (manifest and configuration read). Real VS Code (untrusted folder).
