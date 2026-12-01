# spektrum

A fast, minimal scratchpad for macOS and Windows that shows and hides with a global shortcut. Built first for its owner's daily prompt writing. This repository is the client app; a sync server may follow in its own repository.

## Docs
- Decisions: docs/decisions.md
- Plan: docs/plan.md
- State: docs/state/

These docs are kept with harvest. A session begun with /harvest:start works on a scope. Any other session reads them and leaves them unchanged.

## Verify
- Default: `cargo check` and `tsc --noEmit`. Enough for small and visual changes.
- Before handoff: `scripts/verify` (clippy, Rust tests, frontend lint and tests, a build; pass or fail), run in the background. A change to window, shortcut or focus code also needs the owner to run "The bar for the loop" in docs/decisions.md by hand on each machine it affects.
- Intent: keep the core solid without keeping me waiting. Judge each change by that.
- None of these checks exist until the app is scaffolded. The scaffold creates them.

## Working here
- Sessions run on the owner's Mac. The Windows app cannot be built or run here, nor in the owner's WSL2. GitHub Actions builds it and the owner tests it on the Windows PC.
- Only the owner can judge how the app feels. Ask them to run the bar; do not assume it holds.
- Work is saved as small commits straight to `main`, pushed to `origin`.

Set up with harvest 0.1.0.
