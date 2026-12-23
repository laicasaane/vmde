# Task 750 — Remote-host check: SSH, WSL, Dev Containers, Codespaces

**Status:** planned (2026-12-23).
**Origin:** backlog review 2026-12-23 (feature review; no existing task).
**Severity:** medium. No evidence exists that the extension works on a remote extension host.
**Tech stack:** `package.json` (`extensionKind`), host file access through URIs and `fsPath`, webview resource URIs, image upload, wiki index.
**Depends on:** none. Related: Task 585 (URI path helpers) for any path defect found.

## Problem

- The extension runs on the workspace side, which is correct in principle. No test and no document covers Remote SSH, WSL, Dev Containers or Codespaces.
- Open, edit, save, image paste, wiki links and the diagram disk cache all touch paths. A path or URI defect there would only show on a remote host.

## Proposed work

1. Write a manual checklist in `DEVELOPMENT.md`: open, edit, save, paste an image, follow and create a wiki link, render a cached diagram, reopen.
2. Run it once on each environment that is available and record the result per environment.
3. Fix path or URI defects found, each with a Vitest case; file larger ones as tasks.

## Acceptance

- [ ] The checklist is in `DEVELOPMENT.md` and is part of the release steps.
- [ ] Results are recorded for at least WSL or Remote SSH, and for Dev Containers or Codespaces.
- [ ] Each defect found is fixed with a test or filed.

## Test layer

Manual (real-VS-Code e2e cannot attach a remote host). Vitest for any path fix.
