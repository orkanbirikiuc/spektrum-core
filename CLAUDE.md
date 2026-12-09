# spektrum

A fast, minimal scratchpad for macOS and Windows that shows and hides with a global shortcut, with a library of kept texts that syncs through the owner's own server. Built first for its owner's daily prompt writing. This repository is the client app and holds the docs of the whole project. The sync server is in its own repository, beside this one at `../spektrum-server`.

## Docs
- Decisions: docs/decisions.md
- Plan: docs/plan.md
- State: docs/state/
- Reference: docs/signing.md (the signing secrets, the certificate and the updater key: where each is kept; read before touching signing, releases or the updater)
- Reference: docs/infrastructure.md (the sync server's machines: what runs where, how each is reached, where each secret is kept; read before touching the running server)

These docs are kept with harvest. A session begun with /harvest:start works on a scope. Any other session reads them and leaves them unchanged.

## Verify
- Default: `cargo check` and `tsc --noEmit`. Enough for small and visual changes. `cargo check` on the Mac skips code behind `cfg(windows)`; `scripts/check-windows` lints it from here in seconds. It links nothing, so CI is still the build.
- Before handoff: `scripts/verify` (clippy, Rust tests, frontend lint and tests, a build; pass or fail), run in the background. A change to window, shortcut or focus code also needs the owner to run "The bar for the loop" in docs/decisions.md by hand on each machine it affects.
- The server: `go vet ./... && go test ./...` in its repository by default, `scripts/verify` there before handoff. With that repository beside this one and Go installed, `scripts/verify` here also tests sync against the server built from it, and says whether it did.
- Intent: keep the core solid without keeping me waiting. Judge each change by that.

## Working here
- Sessions run on the owner's Mac. The Windows app cannot be built or run here, nor in the owner's WSL2. GitHub Actions builds it and the owner tests it on the Windows PC.
- Run the app with `npm run app:dev`, never plain `tauri dev`, which would open the owner's real data. The dev build has its own identifier and data folder.
- A running dev build is on the owner's screen and takes the keyboard like the real one, and the owner may be typing in it. An edit under `src-tauri/` rebuilds and restarts it and an edit under `src/` reloads its page, so before either, or before restarting it, make sure the owner is not in it.
- The owner's day-to-day copy on the Mac is `/Applications/spektrum.app`, and it updates itself from releases. Leave no other bundle named spektrum on the Mac: Spotlight offers it, and the owner has launched a stale one by mistake.
- `scripts/release <version>` publishes a release, which is public and is offered to the owner's installed copies. Cut one only at the owner's word for that version.
- Sessions cannot see the window or press keys on the Mac: they have no screen-recording or accessibility permission. They can read the dev build's database in `~/Library/Application Support/sh.spektrum.desktop.dev/`, and window frames through `CGWindowListCopyWindowInfo`, which needs no permission for bounds. `scripts/preview` photographs the page in headless Chrome into `target/preview/`, which shows layout and colour, though the app's WebKit can lay out differently. Only the owner can judge how the app feels. Ask them to run the bar; do not assume it holds.
- Sync follows `docs/protocol.md`, the contract between the client and the server. A change to sync on either side starts there. The scopes change it as they change code.
- The server at `sync.spektrum.toys` holds the owner's real library. Change what runs there only with `scripts/update` on the machine, never reset its database without the owner's word, and never point a dev build or a test at it: sync is tested against a server started on the Mac, as `scripts/verify` does.
- Work is saved as small commits straight to `main`, pushed to `origin`, in both repositories.

Set up with harvest 0.1.0.
