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
For the decisions file:
- The gate is passed: Tauri met the bar on both machines on 2026-12-02. The Wails fallback in the Tauri decision can go.
- Lint and format with Biome. Why: typescript-eslint does not support TypeScript 7 (peer range ends below 6.1), and one fast tool covers both. Rejected: ESLint with typescript-eslint, which would hold TypeScript back a major version.
- npm is the package manager. Why: it ships with Node and CI needs no extra setup. Rejected: pnpm and bun, which add a tool for nothing this project needs.
- The window never moves by itself, and the shortcut brings it to where the owner is. Why: the owner found it following across desktops odd and prefers it to stay put. Decided with the owner on 2026-12-02. Rejected: joining all Spaces.
- The summon shortcut defaults to Alt+Shift+Space on both systems. Why: Alt+Space is held by launchers and assistant apps on Windows and failed there, and one chord on the same physical keys serves both machines. It becomes a setting in the first release. Rejected: Ctrl+Shift+Space (1Password, editors and Office on Windows), Ctrl+Alt combinations (AltGr on the owner's Turkish layout, input source switching on macOS), Win combinations (reserved).
- The bundle identifier is `sh.spektrum.desktop`. Why: the owner may take the spektrum.sh domain for the project. The domain is not rented yet. The identifier fixes the data folder, so a later change means moving data.
- Dev builds have their own identifier, data folder and shortcut. Why: sessions run on the Mac where the owner's real text lives, and a dev build must not open or migrate it.
- Migrations are a hand-written append-only list tracked by `user_version`. Why: about twenty lines, and no crate to keep in step with rusqlite. Rejected: rusqlite_migration.
- Saving every change means within 250 ms and on losing focus, with the whole text sent from the UI. Why: a write per keystroke of a long prompt is wasted work, and the loss window is shorter than anyone can quit in.
- A tab is an open buffer. Closing a tab with text keeps it as a closed buffer, and closing a blank tab deletes it. Why: nothing typed is ever destroyed, and reopen is not cluttered with empties. The owner has used it and said they feel safe knowing closed tabs keep their text.
- Tab state lives in a plain class outside React, with one editor view and one `EditorState` per tab. Why: undo history, selection and scroll then survive tab switches for free, and the logic is tested without rendering. Rejected: one editor view per tab (memory and focus juggling), and tab state in React (editor state does not belong in render state).
- Every app shortcut is a CodeMirror key binding. Why: the editor always holds the focus, so one keymap is the whole truth. On macOS this depends on the app menu not claiming those keys.
- The design language is a set of CSS custom properties in `src/styles/tokens.css`, following the system light and dark appearance. No component or CSS framework yet. Why: the UI is one editor surface and a tab strip. Bring in headless primitives (Base UI or Radix) when settings need real components. Raised with the owner, who did not object.
- The window is always on top while shown. Why: "stays until dismissed" beside other apps means a click elsewhere must not bury it. Raised with the owner, who did not object.
- Cmd+Q is not bound on macOS. Why: a stray Cmd+Q would silently end a tray app and the shortcut with it. Quit is in the tray menu. Raised with the owner, who did not object.
- A correction to keep: the macOS Edit menu (cut, copy, paste, select all) must stay in the app menu, since WKWebView handles those keys only through it. Undo and redo are left out on purpose so CodeMirror's history gets them.

For the decisions file, under Intent and constraints, a fact about how the owner works: in Notepad++ they only ever opened tabs and left the old ones, passing 300 tabs many times. They call it a bad habit and want to change it now that closed tabs keep their text, but the app should stay usable with many tabs. Told to this scope on 2026-12-03.

For the plan, proposed to the owner on 2026-12-03 and not yet answered:
- Add: the tab strip scrolls sideways instead of squeezing, by swipe or wheel, with the active tab kept in view and the + pinned. Rejected in the proposal: a sidebar of tabs, which takes width and the window's simplicity.
- Add: a tab switcher, one shortcut that lists every tab and filters as you type. Pull "search over closed tabs" forward from the snippets milestone into it. Why: no strip works at hundreds of tabs, and finding closed text again is what makes closing feel safe.
- Add: blank tabs do not survive a restart, keeping one when nothing else is open.
- Reorder: launch at login early, as a tray menu item, since it needs no settings window.

For the decisions file, decided by the owner on 2026-12-03:
- Backup of the client's data comes with the server, not before. Why: the owner means to reach the cloud features early, once the core covers their daily work. Rejected: a local periodic copy of the database now, which this scope proposed.
- Installing a new version should become easy early: signed builds, then an updater. Why: every round is installed by hand on two machines, with warnings.

For the loader:
- Verify: the line "None of these checks exist until the app is scaffolded" no longer holds.
- Working here: `scripts/check-windows` lints the Windows build from the Mac in seconds, with stand-ins for the resource compiler, C compiler and archiver. It links nothing, so CI is still the build.
- Working here: `cargo check` needs `dist/` to exist. A fresh clone runs `npm ci && npm run build` first.
- Working here: run the app in development with `npm run app:dev`, never plain `tauri dev`, which would use the owner's real identity and data.
- Working here: the owner runs a copy of the app day to day at `target/install/spektrum.app`. Do not rebuild a bundle over a running copy. Build with `CARGO_TARGET_DIR="$PWD/target/install-build" npx tauri build` and copy it over only when no copy is running.
- Working here: sessions have no screen-recording or accessibility permission on the Mac, so they cannot see the window or press keys. A dev build can be driven and inspected from a temporary script appended to `src/main.tsx`.
