# Task 745 — Make the virtual-workspace statements match the code

**Status:** planned (2026-12-23).
**Origin:** backlog review 2026-12-23 (feature review; no existing task).
**Severity:** low effort, visible. The documentation promises what the code refuses.
**Tech stack:** `README.md` (requirements section), `package.json` (`capabilities.virtualWorkspaces.description`), `src/platform/tab-targeting.ts`, `src/app/commands.ts`.
**Depends on:** none. Task 586 restores the wider wording when virtual documents really open.

## Problem

- The README says "Local, untitled, and virtual `.md` / `.markdown` documents can be edited", and the manifest description says "Editing works" in virtual workspaces.
- The code accepts only the `file` and `untitled` schemes (`SupportedSchemes` in `src/platform/tab-targeting.ts`), and the open command reports "Markdown editor can only open local markdown files." (`src/app/commands.ts`).
- A user on a virtual file system reads that editing works and gets an error.

## Proposed work

1. Reword the README and the manifest description: local and untitled files are supported; virtual file systems are planned (Task 581).
2. Make the command error text say the same.
3. Pin the three texts with a manifest test, so Task 586 must change them together.

## Acceptance

- [ ] README, manifest description and command error agree with the scheme rule in the code.
- [ ] A Vitest manifest test fails if they diverge.
- [ ] `npm run quality` passes.

## Test layer

Vitest (manifest test). Documentation otherwise.
