# main

Owns: the whole client app, until the work is large enough to split.

## Now
The first release is the current milestone. Tabs, exact restore and the scrolling tab strip are built. The owner checked exact restore and reported no problem. The signing secrets are in GitHub and proven. Signed builds are the next item and nothing of them is started: there is no release workflow, no updater, and the version is still 0.1.0 in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`.

- Stack: Tauri 2.13, React 19, TypeScript 7, Vite 8, CodeMirror 6, Biome, Vitest, rusqlite with bundled SQLite. npm. A Cargo workspace at the root so `cargo check` runs from there.
- Checks: `scripts/verify` passed on the Mac at handoff, 2026-12-08 (27 frontend tests, 20 store tests). CI (`.github/workflows/ci.yml`) runs it on macOS and Windows, bundles, and uploads the Windows installer and exe as the artifact `spektrum-windows`. A Windows round trip takes about 5 to 8 minutes. Pushes that touch only docs do not start it.
- Signing check (`.github/workflows/check-signing.yml`, run by hand with `gh workflow run check-signing.yml`): proves the secrets without building the app. It signs and notarises a one-line program, asks the notary whether it knows the API key, and signs a file with the updater key, each in its own job, printing results and never values. All three jobs passed in run 48108280143 on 2026-12-08.
- Window (`src-tauri/src/window/`): one hidden window, shown and hidden by `Alt+Shift+Space` (Shift+Option+Space on the Mac), always on top. It never moves by itself. The shortcut brings it to the display under the pointer and, on the Mac, to the active Space.
  - macOS: a non-activating NSPanel through tauri-nspanel 2.1.1 from crates.io, so spektrum never becomes the active app.
  - Windows: remembers the foreground window on show and hands the foreground back before hiding. Reapplies the tool-window style after each show to stay out of Alt+Tab. WebView2's own shortcuts are off.
- Window frame: each platform module has its own `Frame` (points from the bottom left on the Mac, physical pixels with the scale on Windows), saved as JSON in `local_state` half a second after the first move or resize event of a burst, only once the window has been placed. At creation the saved size is applied, and the saved place if the frame's centre is on a display, in which case the first show does not centre it. Moving to another display shrinks a window that does not fit there.
- Tray: Show and Quit. If the shortcut cannot be registered the menu says so.
- Store (`src-tauri/src/store.rs`): `spektrum.db` in the app data folder, WAL mode. `buffers`: UUIDv7 id, content, revision, timestamps, a soft-delete column, a position, and `view`, a text column the core stores for the UI without reading it. `local_state` is a key and value table for what belongs to this installation alone: `active_buffer` and `window_frame`. Migrations are an append-only list tracked by `user_version` (now 3), and a file from a newer build is refused.
- Tabs: an open buffer is a tab, ordered by a dense `position`. Closing soft-deletes a buffer that has text and removes a blank one. The last one closed is replaced by a fresh buffer. Reopen restores the most recently closed buffer at its old position, with its cursor and scroll.
- Restore: the UI asks for a session (`open_session`): the open buffers and the id of the one in front. It writes each tab's cursor and scroll with `save_view`, at most every 250 ms, and the tab in front with `set_active` on every switch. Saving a view does not count as a revision. When the store opens it deletes blank open buffers, except the one in front, and renumbers the rest.
- Scroll (`src/editor/viewState.ts`): a view is `{anchor, head, line, offset}`: the selection, the start of the line at the top edge, and that line's top relative to the edge in pixels. One mechanism restores it after a tab switch and after a launch: a CodeMirror scroll effect marked as a snapshot through a field outside its public interface. `viewState.test.ts` compares it with `scrollSnapshot()` and fails if a CodeMirror update changes that shape. The public routes were weighed and are worse: `scrollIntoView` aligns on glyph boxes and drifts by the half-leading, and setting `scrollTop` in a measure request paints one empty frame.
- UI (`src/`): `Workspace` (`workspace.ts`) is a plain class that owns the tabs and the one CodeMirror view. Each tab keeps its own `EditorState`, so text, selection and undo history survive switching while the app runs. React renders the tab strip from it (`TabStrip.tsx`) and hosts the view (`EditorHost.tsx`). Every app shortcut is a CodeMirror key binding in `src/editor/extensions.ts`, since the editor always has the focus: Mod+T new, Mod+W close, Mod+Shift+T reopen, Ctrl+Tab and Ctrl+Shift+Tab to switch (also Cmd+Shift+] and [ on the Mac, Ctrl+PageDown and PageUp on Windows), Mod+1 to 8 by place, Mod+9 last, Esc to hide. Text is written within 250 ms, and at once when the window loses focus or a tab closes. A failed save of text or a failed tab operation shows in the title bar.
- Tab strip (`TabStrip.tsx`, `app.css`): tabs narrow from 168 px to 112 px, then the list scrolls sideways with no scrollbar and the + stays pinned after it, 16 px from the window's edge. A vertical wheel over the strip scrolls it. The active tab is scrolled into view whenever the strip changes. The gaps and the bands above and below the tabs still drag the window. No test renders the strip. Its layout was measured in a hidden dev build with thirteen tabs at 720 px wide: the list is 668 px over 1480 px of content, the + ends 16 px from the edge, activating the first tab scrolls back to 0, and a wheel turn of 240 moves it 240.
- Timing (`src-tauri/src/measure.rs`): with `SPEKTRUM_MEASURE` set, every show appends `shown_ms` (request to native window shown) and `painted_ms` (request to the webview's first frame) to `measure.log` in the app data folder.
- Identity: `sh.spektrum.desktop`. Dev builds run with `npm run app:dev` as `sh.spektrum.desktop.dev`, with their own data folder and the chord `Ctrl+Alt+Shift+Space`, so they run beside the installed app and never touch its data. The dev build is not running. Its database holds text the owner typed into it on 2026-12-03.
- Installed builds:
  - Mac: `target/install/spektrum.app` is built from a15a158 (exact restore, no scrolling strip) and has run without a restart since 2026-12-03. The strip's build (3e70d7e) waits in `target/install-build/release/bundle/macos/spektrum.app` and replaces it only once the owner has quit the running copy.
  - Windows PC: the owner said on 2026-12-08 that it runs the latest build, which is the `spektrum-windows` artifact of CI run 47000454845, with the strip.
  - The Mac's database files from before schema 3 are in `~/Library/Application Support/sh.spektrum.desktop/before-exact-restore/`, for the owner to delete.

## Next
1. Signed builds: Developer ID and notarisation on macOS, built by GitHub Actions. Windows stays unsigned for now, by the owner's decision.
   - The secrets, set by the owner and never seen by a session: `APPLE_CERTIFICATE` (base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_P8` (the key file's text, which the workflow must write to a file for `APPLE_API_KEY_PATH`), `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
   - The Developer ID certificate is valid from 2026-12-02 to 2028-01-01. By then it must be renewed and `APPLE_CERTIFICATE` replaced.
   - The updater's public key is in `check-signing.yml` and in `~/.tauri/spektrum.key.pub`, and belongs in `plugins.updater.pubkey`. The private key file is `~/.tauri/spektrum.key`, and the owner was asked to keep it and its password in their password manager.
   - Not yet settled, and the owner's to hear before it is built: how a release is cut (this scope would tag a version when a round is ready for the owner, not release every push, since an update that installs itself replaces the daily copy and schema changes cannot be undone), how an update is applied (this scope would offer it in the tray menu and let the owner choose the moment), and where the Mac copy lives once CI builds it (an install in `/Applications` from a notarised disk image, in place of `target/install/`).
2. The updater, so a new version installs itself on both machines.
3. The owner's view of the scrolling strip, which they have used on Windows and not commented on: the width at which tabs stop narrowing, the room right of the +, dragging the window with a full strip, and the hard edge where tabs scroll out of sight.
4. Launch at login, the tab switcher, settings, find and replace, the clipboard shortcuts, as the plan lists them.

Looked up on 2026-12-03 for the release work, with the source of each:
- The Tauri bundler imports the certificate into a temporary keychain itself when `APPLE_CERTIFICATE` and its password are set, so the workflow needs no `security` steps (tauri-bundler `macos/sign.rs` at tauri-v2.13.0). The docs' example workflow still does it by hand.
- Notarisation by API key reads `APPLE_API_KEY`, `APPLE_API_ISSUER` and `APPLE_API_KEY_PATH`. Without credentials the build only warns that it skips notarisation (tauri-bundler `macos/sign.rs` and `macos/app.rs`).
- Hardened runtime is on by default and no entitlements file is set. Not confirmed from Apple or Tauri that a plain WKWebView app needs none.
- `tauri-plugin-updater` and its npm package are at 2.14.1. `bundle.createUpdaterArtifacts`, `plugins.updater.pubkey` and `endpoints`. For GitHub Releases the endpoint is `https://github.com/<owner>/<repo>/releases/latest/download/latest.json`. `tauri-apps/tauri-action` is at v1 and still writes `latest.json`.
- The updater checks only its own signature on macOS, so it does not depend on notarisation.
- Tauri issue 16449 is open: a relaunch after an update leaves a second Dock tile. Not known whether it touches an accessory app. Issue 16458 (relaunch stole focus) is fixed in 2.12.6.
- Windows: an update the plugin downloads carries no mark of the web, so SmartScreen should not stop it. No statement from Microsoft was found that confirms this.

The owner asked on 2026-12-08 whether development could move to Claude Code cloud sessions for a while, and decided the same day to stay on the Mac. What the docs said then (code.claude.com/docs/en: `cloud-environments`, `claude-code-on-the-web`, `claude-projects`, `plugins/install`), should it come up again: a session is a fresh Linux machine that can neither build nor run the app, it delivers through a branch and a pull request, plugins loaded from a folder on the Mac (harvest here) do not carry over, and whether it can read Actions results is not documented. The crate does not compile on Linux as it is, since `window/mod.rs` has a platform module for macOS and Windows only. None of it was tried.

## Open problems
None open.

Seen working, and by whom:
- Exact restore: the owner, asked to check both machines, reported on 2026-12-03 that their tests ran without a problem, and on 2026-12-08 that they had used the builds for days.
- On the Mac, read from outside a hidden dev build: a window frame planted in the database was applied at launch and written back.
- Not reported on: the tab in front and the scroll after a relaunch with many tabs, and the window frame on Windows across displays of different scales.

Measurements, release builds, the owner's own key presses:
- Windows PC, 20 shows: native window shown in 13.6 ms median (7.8 to 20.4), first frame in 24.6 ms median (14.4 to 56.0).
- Mac (Apple silicon, macOS 27), 4 shows: native window shown in 7.8 ms median (7.1 to 34.2), first frame in 131 ms median (100 to 137).
- Mac idle, hidden, 30 s sample: 0.00 s of CPU across all four processes. Memory footprint 27 MB for spektrum, 25 MB WebContent, 11 MB GPU, 6 MB Networking, about 69 MB together.

Not reported on in detail, so unknown rather than confirmed: showing over a full-screen app, a second display on the Mac (the owner has none there), Windows virtual desktops, and whether Alt+Shift+Space disturbs input-language switching on Windows with two languages installed.

## Leftovers
- Tabs cannot be reordered by dragging.
- Tabs that scroll out of sight are cut off at a hard edge, with no fade to show there are more.
- The owner found the room right of the + too wide at 32 px. It is 16 px now. With a full strip that, the gaps and the bands above and below the tabs are all there is to drag the window by.
- Undo history does not survive a restart, by the plan.
- A keystroke that lands before the first frame after a launch replaces the pending scroll restore with CodeMirror's scroll to the cursor.
- A window frame changed in the last half second before the process ends is not saved.
- A failed save of a view or of the tab in front goes to the console only, not to the title bar, so it cannot hide a failed save of text.
- The frame code for Windows was linted from the Mac (`scripts/check-windows`). Its handling of displays with different scales is arithmetic no one has tested.
- Closed buffers are kept for ever. Search over closed tabs comes with the tab switcher, and a retention rule has not been discussed.
- "The display in use" is taken as the display under the pointer. The display of the focused window is the alternative, if the pointer proves the wrong signal.
- If the data folder or database cannot be opened, the app exits at startup with nothing shown to the owner on Windows.
- Text typed in the last 250 ms before the process is killed is not saved. Quit from the tray cannot reach that window in practice.
- Quit does not close the database, so the write-ahead log is not folded into `spektrum.db` and was 865 kB beside a 4 kB main file on the Mac. SQLite reads it back on open. A copy of the data needs all three files.
- The JS bundle is about 730 kB (245 kB gzipped), mostly language packages that `@codemirror/lang-markdown` brings in. It loads once from disk and is not on the show path.
- Fenced code blocks are not highlighted by language.
- App and tray icons are placeholders (`src-tauri/icons/source/`).
- The macOS bundle is unsigned beyond the linker's ad hoc signature (`codesign --verify --deep` complains about resources) and reports a minimum system of 10.13, the Tauri default. Signing is the next plan item.
- Windows builds are x64 only.
- The Developer ID certificate is also in the Mac's System keychain, where it was first installed apart from its private key. The copy in the login keychain, beside the key, is the one that works. The System copy is harmless and needs an administrator to remove.
- A push did not start CI once (0c35b4c, 2026-12-02) and the run was started by hand with `gh workflow run CI --ref main`. Cause not established. The push before it was a docs-only force-push from another machine.

## Candidates
For the decisions file:
- View state is the UI's, stored opaquely by the core. Why: the core owns persistence but not editing, so cursor and scroll are a text column it never reads, and the UI can change the shape without a migration. A view it cannot read is no view. Rejected: typed columns for selection and scroll.
- State of one installation lives apart from content, in `local_state`: the tab in front and the window frame. Why: it must never be mistaken for content when sync is designed. Per-buffer view state sits on the buffer row for the same lifetime as the text.
- Everything the owner can change is saved when it changes, never at exit. Why: a tray app ends by shutdown, update or crash more often than by Quit. Text and views within 250 ms, the window frame within half a second.
- Blank tabs do not survive a launch, except the one in front. Why: the owner agreed blank tabs should not pile up (2026-12-03). The exception is this scope's, and the owner agreed to it on 2026-12-03: if the blank tab in front vanished, the next paste would land in whichever tab took its place.
- Windows builds stay unsigned for now. Why: no certificate gives immediate SmartScreen reputation, Microsoft's signing service takes individuals only in the United States and Canada, and the open-source routes need a public project. Decided with the owner on 2026-12-03. Revisit at the open-source release.
- Own code for the window frame. Rejected: tauri-plugin-window-state, because the summon rule (move to the display under the pointer) has to decide together with the saved frame, and its behaviour on a hidden non-activating panel is unknown.
- Development stays on the owner's Mac. Why: the owner weighed Claude Code cloud sessions on 2026-12-08 and chose to stay. A cloud session can neither build nor run the app, so it would fit only once signed releases and the updater deliver every build to both machines.

For the loader, under Working here:
- The dev build shows on the owner's screen and takes the keyboard like the real one, and the owner may be using it. Before restarting it or editing under `src/` or `src-tauri/` while it runs, check that it is idle: a change in `src-tauri/` rebuilds and restarts it, and a change in `src/` reloads its page.
- A session can read the dev build's state without seeing the window: the database in `~/Library/Application Support/sh.spektrum.desktop.dev/`, and window frames through `CGWindowListCopyWindowInfo`, which needs no permission for bounds.
- The signing secrets live in GitHub Actions and were set by the owner. A session never asks for their values. After any of them changes, `gh workflow run check-signing.yml` proves them in a few minutes.
