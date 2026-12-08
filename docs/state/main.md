# main

Owns: the whole client app, until the work is large enough to split.

## Now
The first release is the current milestone. Tabs are confirmed on both machines. On 2026-12-03 the owner approved this scope's order and its four proposals, and the plan now carries them. Exact restore is done: the owner, asked to check it on both machines, reported that their tests ran without a problem. The scrolling tab strip is built. The owner's signing secrets are in, and one of them holds the wrong certificate.

- Stack: Tauri 2.13, React 19, TypeScript 7, Vite 8, CodeMirror 6, Biome, Vitest, rusqlite with bundled SQLite. npm. A Cargo workspace at the root so `cargo check` runs from there.
- Checks: `scripts/verify` passed on the Mac on 2026-12-03 with exact restore in (27 frontend tests, 20 store tests), and `scripts/check-windows` is clean. CI (`.github/workflows/ci.yml`) runs `scripts/verify` on macOS and Windows, bundles, and uploads the Windows installer and exe as the artifact `spektrum-windows`. A Windows round trip takes about 8 minutes. Pushes that touch only docs do not start it. `.github/workflows/check-signing.yml`, run by hand (`gh workflow run check-signing.yml`), proves the signing secrets without building the app: it signs and notarises a one-line program, asks the notary whether it knows the API key, and signs a file with the updater key, each in its own job, printing results and never values.
- Window (`src-tauri/src/window/`): one hidden window, shown and hidden by `Alt+Shift+Space` (Shift+Option+Space on the Mac), always on top. It never moves by itself. The shortcut brings it to the display under the pointer and, on the Mac, to the active Space.
  - macOS: a non-activating NSPanel through tauri-nspanel 2.1.1 from crates.io, so spektrum never becomes the active app.
  - Windows: remembers the foreground window on show and hands the foreground back before hiding. Reapplies the tool-window style after each show to stay out of Alt+Tab. WebView2's own shortcuts are off.
- Tray: Show and Quit. If the shortcut cannot be registered the menu says so.
- Store (`src-tauri/src/store.rs`): `spektrum.db` in the app data folder, WAL mode. `buffers`: UUIDv7 id, content, revision, timestamps, a soft-delete column, a position, and `view`, a text column the core stores for the UI without reading it. `local_state` is a key and value table for what belongs to this installation alone: `active_buffer` and `window_frame`. Migrations are an append-only list tracked by `user_version` (now 3), and a file from a newer build is refused.
- Restore: the UI asks for a session (`open_session`): the open buffers and the id of the one in front. It writes each tab's cursor and scroll with `save_view`, at most every 250 ms, and the tab in front with `set_active` on every switch. Saving a view does not count as a revision. When the store opens it deletes blank open buffers, except the one in front, and renumbers the rest.
- Scroll (`src/editor/viewState.ts`): a view is `{anchor, head, line, offset}`: the selection, the start of the line at the top edge, and that line's top relative to the edge in pixels. One mechanism restores it after a tab switch and after a launch: a CodeMirror scroll effect marked as a snapshot through a field outside its public interface. `viewState.test.ts` compares it with `scrollSnapshot()` and fails if a CodeMirror update changes that shape. Read before adopting: the public `scrollIntoView` path aligns on glyph boxes and drifts by the half-leading, and setting `scrollTop` in a measure request paints one empty frame.
- Window frame (`src-tauri/src/window/`): each platform module has its own `Frame` (points from the bottom left on the Mac, physical pixels with the scale on Windows), saved as JSON half a second after the first move or resize event of a burst, only once the window has been placed. At creation the saved size is applied, and the saved place if the frame's centre is on a display, in which case the first show does not centre it. Moving to another display now shrinks a window that does not fit there.
- Tab strip (`TabStrip.tsx`, `app.css`): tabs narrow from 168 px to 112 px, then the list scrolls sideways with no scrollbar and the + stays pinned after it, 16 px from the window's edge. A vertical wheel over the strip scrolls it. The active tab is scrolled into view whenever the strip changes. The gaps and the bands above and below the tabs still drag the window. No test renders the strip. Its layout was measured once in a hidden dev build, through a temporary script in `src/main.tsx` that opened twelve tabs and wrote the numbers into the dev database: at 720 px wide the list is 668 px with 1480 px of content, the + ends 16 px from the edge, activating the first tab scrolls back to 0, and a wheel turn of 240 moves it 240.
- Tabs: an open buffer is a tab, ordered by a dense `position`. Closing soft-deletes a buffer that has text and removes a blank one. The last one closed is replaced by a fresh buffer. Reopen restores the most recently closed buffer at its old position.
- UI (`src/`): `Workspace` (`workspace.ts`) is a plain class that owns the tabs and the one CodeMirror view. Each tab keeps its own `EditorState`, so text, selection, scroll and undo history survive switching while the app runs. React renders the tab strip from it (`TabStrip.tsx`) and hosts the view (`EditorHost.tsx`). Every app shortcut is a CodeMirror key binding in `src/editor/extensions.ts`, since the editor always has the focus: Mod+T new, Mod+W close, Mod+Shift+T reopen, Ctrl+Tab and Ctrl+Shift+Tab to switch (also Cmd+Shift+] and [ on the Mac, Ctrl+PageDown and PageUp on Windows), Mod+1 to 8 by place, Mod+9 last, Esc to hide. Changes are written within 250 ms, and at once when the window loses focus or a tab closes. A failed save or tab operation shows in the title bar.
- Timing (`src-tauri/src/measure.rs`): with `SPEKTRUM_MEASURE` set, every show appends `shown_ms` (request to native window shown) and `painted_ms` (request to the webview's first frame) to `measure.log` in the app data folder.
- Installed builds: the Mac has run `target/install/spektrum.app` built from a15a158 (exact restore, no scrolling strip) without a restart since 2026-12-03. The strip's build (3e70d7e) waits in `target/install-build/release/bundle/macos/spektrum.app` and replaces it only once the owner has quit the running copy. On 2026-12-08 the owner said the Windows PC runs the latest build, which is the `spektrum-windows` artifact of CI run 47000454845 with the strip, and that they have used both for days without a problem. They have not commented on the strip itself. The database files from before schema 3 are still in `~/Library/Application Support/sh.spektrum.desktop/before-exact-restore/`, for the owner to delete.
- The dev build is not running. Its database holds text the owner typed into it on 2026-12-03.
- Identity: `sh.spektrum.desktop`. Dev builds run with `npm run app:dev` as `sh.spektrum.desktop.dev`, with their own data folder and the chord `Ctrl+Alt+Shift+Space`, so they run beside the installed app and never touch its data.

## Next
1. The owner exports the right certificate. All eight secrets were set on 2026-12-08 and checked in run 48104492344 of `check-signing.yml`: the updater key opens with its password and is the pair of `~/.tauri/spektrum.key.pub`, and the notary accepts the API key. `APPLE_CERTIFICATE` opens with its password but holds one identity that is not a Developer ID Application one. The Mac's keychain has two, "Apple Distribution" and "Developer ID Application", so the other row was exported. The owner was told to export the Developer ID row from My Certificates, set `APPLE_CERTIFICATE` and `APPLE_CERTIFICATE_PASSWORD` again, and rerun the check.
2. Signed builds, then the updater. The secret names are `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_P8` (the release workflow must write it to a file for `APPLE_API_KEY_PATH`), `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. The updater's public key is in `check-signing.yml` and belongs in `plugins.updater.pubkey`.
3. The owner looks at the scrolling strip on the Mac, and says what they make of it on Windows: the width at which tabs stop narrowing, the room right of the +, dragging the window with a full strip, and the hard edge where tabs scroll out of sight.
4. Windows stays unsigned for now, by the owner's decision.
5. Launch at login, the tab switcher, settings, find and replace, the clipboard shortcuts, as the plan lists them.

The owner asked on 2026-12-08 whether development could move to Claude Code cloud sessions for a while, perhaps through the Projects beta, and back later. Not decided, and not before a milestone that allows it. From the Claude Code docs read that day (code.claude.com/docs/en: `cloud-environments`, `claude-code-on-the-web`, `claude-projects`, `plugins/install`):
- A session is a fresh Ubuntu 24.04 x86_64 machine with Rust, Node and `gh`, cloned from GitHub. A setup script can install system packages, cached for about a week. npm, crates.io and GitHub are reachable by default.
- It pushes a branch and opens a pull request on request. Committing straight to `main`, this project's way, is not documented as an option.
- The repository's `CLAUDE.md` and `.claude/` carry over. User settings and plugins loaded from a folder on the Mac do not, and harvest is loaded that way here. Marketplace plugins are enabled on claude.ai. Output styles are not mentioned.
- `gh` works over REST only. Whether a session can read Actions results and artifacts is not documented.
- A project holds repositories, files, a cloud environment, instructions and memory, and each thread is its own session and branch.
- `claude --teleport` brings a cloud session's branch back to the local terminal.
- This scope's reading: it can neither build nor run the app, so it fits once signed releases and the updater deliver every build to both machines. The crate does not compile on Linux as it is: `window/mod.rs` has a platform module for macOS and Windows only. None of this was tried.

Looked up on 2026-12-03 for the release work, with the source of each:
- The Tauri bundler imports the certificate into a temporary keychain itself when `APPLE_CERTIFICATE` and its password are set, so the workflow needs no `security` steps (tauri-bundler `macos/sign.rs` at tauri-v2.13.0). The docs' example workflow still does it by hand.
- Hardened runtime is on by default and no entitlements file is set. Not confirmed from Apple or Tauri that a plain WKWebView app needs none.
- Apple: only a team API key can notarise, not an individual key.
- `tauri-plugin-updater` and its npm package are at 2.14.1. `bundle.createUpdaterArtifacts`, `plugins.updater.pubkey` and `endpoints`. For GitHub Releases the endpoint is `https://github.com/<owner>/<repo>/releases/latest/download/latest.json`. `tauri-apps/tauri-action` is at v1 and still writes `latest.json`.
- The updater checks only its own signature on macOS, so it does not depend on notarisation.
- Tauri issue 16449 is open: a relaunch after an update leaves a second Dock tile. Not known whether it touches an accessory app. Issue 16458 (relaunch stole focus) is fixed in 2.12.6.
- Windows: Microsoft Artifact Signing (was Trusted Signing) takes individuals only in the United States and Canada. Certum's open-source certificate (EUR 49 in the cloud) and SignPath Foundation (free) need a public open-source project. No certificate gives immediate SmartScreen reputation, EV included. The owner agreed on 2026-12-03 to leave Windows unsigned for now.

## Open problems
None open.

Measurements, release builds, the owner's own key presses:
- Windows PC, 20 shows: native window shown in 13.6 ms median (7.8 to 20.4), first frame in 24.6 ms median (14.4 to 56.0).
- Mac (Apple silicon, macOS 27), 4 shows: native window shown in 7.8 ms median (7.1 to 34.2), first frame in 131 ms median (100 to 137).
- Mac idle, hidden, 30 s sample: 0.00 s of CPU across all four processes. Memory footprint 27 MB for spektrum, 25 MB WebContent, 11 MB GPU, 6 MB Networking, about 69 MB together.

Not reported on in detail, so unknown rather than confirmed: showing over a full-screen app, a second display on the Mac (the owner has none there), Windows virtual desktops, and whether Alt+Shift+Space disturbs input-language switching on Windows with two languages installed.

## Leftovers
- Tabs cannot be reordered by dragging.
- Tabs that scroll out of sight are cut off at a hard edge, with no fade to show there are more.
- Undo history does not survive a restart, by the plan.
- A keystroke that lands before the first frame after a launch replaces the pending scroll restore with CodeMirror's scroll to the cursor.
- A window frame changed in the last half second before the process ends is not saved.
- A failed save of a view or of the tab in front goes to the console only, not to the title bar, so it cannot hide a failed save of text.
- The frame code for Windows was linted from the Mac (`scripts/check-windows`) and never run. Displays with different scales are handled by arithmetic no one has tested.
- The owner found the room right of the + too wide at 32 px. It is 16 px now and they have not seen it. With a full strip that, the gaps and the bands above and below the tabs are all there is to drag the window by.
- Closed buffers are kept for ever. Search over closed tabs comes with the tab switcher, and a retention rule has not been discussed.
- "The display in use" is taken as the display under the pointer. The display of the focused window is the alternative, if the pointer proves the wrong signal.
- If the data folder or database cannot be opened, the app exits at startup with nothing shown to the owner on Windows.
- Text typed in the last 250 ms before the process is killed is not saved. Quit from the tray cannot reach that window in practice.
- Quit does not close the database, so the write-ahead log is not folded into `spektrum.db` and was 865 kB beside a 4 kB main file on the Mac. SQLite reads it back on open. A copy of the data needs all three files.
- The JS bundle is about 730 kB (245 kB gzipped), mostly language packages that `@codemirror/lang-markdown` brings in. It loads once from disk and is not on the show path.
- Fenced code blocks are not highlighted by language.
- App and tray icons are placeholders (`src-tauri/icons/source/`).
- The macOS bundle is unsigned beyond the linker's ad hoc signature (`codesign --verify --deep` complains about resources) and reports a minimum system of 10.13, the Tauri default. Signing is a plan item.
- Windows builds are x64 only.
- A push did not start CI once (0c35b4c, 2026-12-02) and the run was started by hand with `gh workflow run CI --ref main`. Cause not established. The push before it was a docs-only force-push from another machine.

## Candidates
For the decisions file:
- View state is the UI's, stored opaquely by the core. Why: the core owns persistence but not editing, so cursor and scroll are a text column it never reads, and the UI can change the shape without a migration. A view it cannot read is no view. Rejected: typed columns for selection and scroll.
- State of one installation lives apart from content, in `local_state`: the tab in front and the window frame. Why: it must never be mistaken for content when sync is designed. Per-buffer view state sits on the buffer row for the same lifetime as the text.
- Everything the owner can change is saved when it changes, never at exit. Why: a tray app ends by shutdown, update or crash more often than by Quit. Text and views within 250 ms, the window frame within half a second.
- Blank tabs do not survive a launch, except the one in front. Why: the owner agreed blank tabs should not pile up (2026-12-03). The exception is this scope's, and the owner agreed to it on 2026-12-03: if the blank tab in front vanished, the next paste would land in whichever tab took its place.
- Windows builds stay unsigned for now. Why: no certificate gives immediate SmartScreen reputation, Microsoft's signing service takes individuals only in the United States and Canada, and the open-source routes need a public project. Decided with the owner on 2026-12-03. Revisit at the open-source release.
- Own code for the window frame. Rejected: tauri-plugin-window-state, because the summon rule (move to the display under the pointer) has to decide together with the saved frame, and its behaviour on a hidden non-activating panel is unknown.

For the loader, under Working here:
- The dev build shows on the owner's screen and takes the keyboard like the real one, and the owner may be using it. Before restarting it or editing under `src/` or `src-tauri/` while it runs, check that it is idle: a change in `src-tauri/` rebuilds and restarts it, and a change in `src/` reloads its page.
- A session can read the dev build's state without seeing the window: the database in `~/Library/Application Support/sh.spektrum.desktop.dev/`, and window frames through `CGWindowListCopyWindowInfo`, which needs no permission for bounds.
