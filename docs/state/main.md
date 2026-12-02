# main

Owns: the whole client app, until the work is large enough to split.

## Now
The first milestone is closed: the owner ran the loop and the store on the Mac and the Windows PC and reports both smooth. Tauri stays. The first release is the current milestone. Its first item, tabs, is built, and the owner has tried it on both machines and finds it right. The rest of the milestone is listed in the plan and has not been planned in detail with the owner.

- Stack: Tauri 2.13, React 19, TypeScript 7, Vite 8, CodeMirror 6, Biome, Vitest, rusqlite with bundled SQLite. npm. A Cargo workspace at the root so `cargo check` runs from there.
- Checks: `scripts/verify` passed on the Mac at handoff, 2026-12-03 (20 frontend tests, 14 store tests). CI (`.github/workflows/ci.yml`) runs it on macOS and Windows, bundles, and uploads the Windows installer and exe as the artifact `spektrum-windows`. A Windows round trip takes about 8 minutes. Pushes that touch only docs do not start it.
- Window (`src-tauri/src/window/`): one hidden window, shown and hidden by `Alt+Shift+Space` (Shift+Option+Space on the Mac), always on top. It never moves by itself. The shortcut brings it to the display under the pointer and, on the Mac, to the active Space.
  - macOS: a non-activating NSPanel through tauri-nspanel 2.1.1 from crates.io, so spektrum never becomes the active app.
  - Windows: remembers the foreground window on show and hands the foreground back before hiding. Reapplies the tool-window style after each show to stay out of Alt+Tab. WebView2's own shortcuts are off.
- Tray: Show and Quit. If the shortcut cannot be registered the menu says so.
- Store (`src-tauri/src/store.rs`): `spektrum.db` in the app data folder, WAL mode. One table, `buffers`: UUIDv7 id, content, revision, timestamps, a soft-delete column and a position. Migrations are an append-only list tracked by `user_version` (now 2), and a file from a newer build is refused.
- Tabs: an open buffer is a tab, ordered by a dense `position`. Closing soft-deletes a buffer that has text and removes a blank one. The last one closed is replaced by a fresh buffer. Reopen restores the most recently closed buffer at its old position.
- UI (`src/`): `Workspace` (`workspace.ts`) is a plain class that owns the tabs and the one CodeMirror view. Each tab keeps its own `EditorState`, so text, selection, scroll and undo history survive switching while the app runs. React renders the tab strip from it (`TabStrip.tsx`) and hosts the view (`EditorHost.tsx`). Every app shortcut is a CodeMirror key binding in `src/editor/extensions.ts`, since the editor always has the focus: Mod+T new, Mod+W close, Mod+Shift+T reopen, Ctrl+Tab and Ctrl+Shift+Tab to switch (also Cmd+Shift+] and [ on the Mac, Ctrl+PageDown and PageUp on Windows), Mod+1 to 8 by place, Mod+9 last, Esc to hide. Changes are written within 250 ms, and at once when the window loses focus or a tab closes. A failed save or tab operation shows in the title bar.
- Timing (`src-tauri/src/measure.rs`): with `SPEKTRUM_MEASURE` set, every show appends `shown_ms` (request to native window shown) and `painted_ms` (request to the webview's first frame) to `measure.log` in the app data folder.
- Installed builds: both machines run commit 06d712e, the Mac from `target/install/spektrum.app` and the Windows PC from the `spektrum-windows` artifact of CI run 46955391101. Only a test and docs have changed since.
- Identity: `sh.spektrum.desktop`. Dev builds run with `npm run app:dev` as `sh.spektrum.desktop.dev`, with their own data folder and the chord `Ctrl+Alt+Shift+Space`, so they run beside the installed app and never touch its data.

## Next
Plan the rest of the first release with the owner before building. What the owner has already decided, on 2026-12-03:
- Easier installation comes sooner. Signed builds moved up in the plan and an updater was added after them.
- Backup waits for the server and comes with sync.
- The owner wants to reach the cloud features early, once the core covers their daily work.

Still to settle with the owner, proposed by this scope and not answered (see Candidates): what the tab strip does with many tabs, a tab switcher that includes closed tabs, blank tabs not surviving a restart, and launch at login as an early tray item.

This scope's recommended order: the scrolling strip with the + edge and the blank-tab rule, exact restore, the tab switcher, launch at login, signed builds and the updater, settings for the shortcut, find and replace, the clipboard shortcuts. Exact restore needs a migration for the per-tab view state and somewhere for the active tab and the window frame.

## Open problems
None open.

Measurements, release builds, the owner's own key presses:
- Windows PC, 20 shows: native window shown in 13.6 ms median (7.8 to 20.4), first frame in 24.6 ms median (14.4 to 56.0).
- Mac (Apple silicon, macOS 27), 4 shows: native window shown in 7.8 ms median (7.1 to 34.2), first frame in 131 ms median (100 to 137).
- Mac idle, hidden, 30 s sample: 0.00 s of CPU across all four processes. Memory footprint 27 MB for spektrum, 25 MB WebContent, 11 MB GPU, 6 MB Networking, about 69 MB together.

Not reported on in detail, so unknown rather than confirmed: showing over a full-screen app, a second display on the Mac (the owner has none there), Windows virtual desktops, and whether Alt+Shift+Space disturbs input-language switching on Windows with two languages installed.

## Leftovers
- Tabs cannot be reordered by dragging.
- With many tabs the strip only shrinks them, down to 44 px each. It does not scroll. The owner wants another way than squeezing, see Candidates.
- The owner finds the room to the right of the + button too wide. It is the 32 px kept free for dragging the window when the strip is full.
- Blank tabs left open survive a restart, each as a row with empty text. The owner asked whether they build up.
- Closed buffers are kept for ever. Search over closed tabs belongs to the snippets milestone, and a retention rule has not been discussed.
- The active tab, cursor and scroll are lost on quit, and window size and position on relaunch. Exact restore is the next plan item.
- "The display in use" is taken as the display under the pointer. The display of the focused window is the alternative, if the pointer proves the wrong signal.
- If the data folder or database cannot be opened, the app exits at startup with nothing shown to the owner on Windows.
- Text typed in the last 250 ms before the process is killed is not saved. Quit from the tray cannot reach that window in practice.
- The JS bundle is about 730 kB (245 kB gzipped), mostly language packages that `@codemirror/lang-markdown` brings in. It loads once from disk and is not on the show path.
- Fenced code blocks are not highlighted by language.
- App and tray icons are placeholders (`src-tauri/icons/source/`).
- The macOS bundle is unsigned beyond the linker's ad hoc signature (`codesign --verify --deep` complains about resources) and reports a minimum system of 10.13, the Tauri default. Signing is a plan item.
- Windows builds are x64 only.
- A push did not start CI once (0c35b4c, 2026-12-02) and the run was started by hand with `gh workflow run CI --ref main`. Cause not established. The push before it was a docs-only force-push from another machine.

## Candidates
For the plan, proposed to the owner on 2026-12-03 and not yet answered:
- Add: the tab strip scrolls sideways instead of squeezing, by swipe or wheel, with the active tab kept in view and the + pinned. Rejected in the proposal: a sidebar of tabs, which takes width and the window's simplicity.
- Add: a tab switcher, one shortcut that lists every tab and filters as you type. Pull "search over closed tabs" forward from the snippets milestone into it. Why: no strip works at hundreds of tabs, and finding closed text again is what makes closing feel safe.
- Add: blank tabs do not survive a restart, keeping one when nothing else is open.
- Reorder: launch at login early, as a tray menu item, since it needs no settings window.
