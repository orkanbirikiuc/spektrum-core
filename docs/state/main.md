# main

Owns: the whole client app, until the work is large enough to split.

## Now
The owner has run the loop and the store on the Mac and the Windows PC and reports that everything works on both. The gate is passed and Tauri stays. What is left of the milestone is the measurements.

- Stack: Tauri 2.13, React 19, TypeScript 7, Vite 8, CodeMirror 6, Biome, Vitest, rusqlite with bundled SQLite. npm. A Cargo workspace at the root so `cargo check` runs from there.
- Checks: `scripts/verify` passes on the Mac. CI (`.github/workflows/ci.yml`) runs it on macOS and Windows, bundles, and uploads the Windows installer and exe as the artifact `spektrum-windows`. A Windows round trip takes about 8 minutes. Pushes that touch only docs do not start it.
- Window (`src-tauri/src/window/`): one hidden window, shown and hidden by `Alt+Shift+Space` (Shift+Option+Space on the Mac), always on top. It never moves by itself. The shortcut brings it to the display under the pointer and, on the Mac, to the active Space.
  - macOS: a non-activating NSPanel through tauri-nspanel 2.1.1 from crates.io, so spektrum never becomes the active app.
  - Windows: remembers the foreground window on show and hands the foreground back before hiding. Reapplies the tool-window style after each show to stay out of Alt+Tab.
- Tray: Show and Quit. If the shortcut cannot be registered the menu says so.
- Editor (`src/editor/`): CodeMirror with Markdown highlighting, Esc hides.
- Store (`src-tauri/src/store.rs`): `spektrum.db` in the app data folder, WAL mode. One table, `buffers`, with a UUIDv7 id, content, a revision counter, timestamps and a soft-delete column. Migrations are an append-only list tracked by `user_version`, and a file from a newer build is refused. The UI loads the one buffer on start and writes changes within 250 ms, and at once when the window loses focus. A failed save shows in the title bar.
- Timing (`src-tauri/src/measure.rs`): with `SPEKTRUM_MEASURE` set, every show appends `shown_ms` (request to native window shown) and `painted_ms` (request to the webview's first frame) to `measure.log` in the app data folder.
- Identity: `sh.spektrum.desktop`. Dev builds run with `npm run app:dev` as `sh.spektrum.desktop.dev`, with their own data folder and the chord `Ctrl+Alt+Shift+Space`, so they run beside the installed app and never touch its data.

## Next
- Collect the timing: the owner's own presses on each machine, read from `measure.log`. On the Mac the installed copy at `target/install/spektrum.app` was left running in timing mode on 2026-12-02, so its log fills as the owner uses it. On Windows the owner starts it with the variable set and sends the log and the idle numbers.
- Record the numbers here and ask the owner to accept them. That closes the milestone.
- Then the first release. Its breakdown into plan items is proposed under Candidates and waits for the owner.

## Open problems
None open. The owner reports the bar holding on both machines.

Measured on the Mac (M-series, macOS 27, release build, hidden, 2026-12-02): 0.00 s of CPU over 30 s across all four processes. Memory footprint 27 MB for spektrum, 25 MB WebContent, 11 MB GPU, 6 MB Networking, about 69 MB together. The helpers were matched to the app by having started with it.

Timing so far comes only from a dev build, which is not the number to record: shown in 2 to 12 ms, first frame in 39 to 66 ms, one outlier at 150 ms.

Not reported on in detail, so unknown rather than confirmed: showing over a full-screen app, a second display on the Mac (the owner has none there), Windows virtual desktops, and whether Alt+Shift+Space disturbs input-language switching on Windows with two languages installed.

Observed on the Mac, cause not established: at the moment the window gains focus the webview reports `visibilityState` hidden, and visible within 150 ms. The owner has not reported a visible delay.

## Leftovers
- Window size and position are not kept across a relaunch.
- "The display in use" is taken as the display under the pointer. The display of the focused window is the alternative, if the pointer proves the wrong signal.
- If the data folder or database cannot be opened, the app exits at startup with nothing shown to the owner on Windows.
- Text typed in the last 250 ms before the process is killed is not saved. Quit from the tray cannot reach that window in practice.
- The JS bundle is 722 kB (243 kB gzipped), mostly language packages that `@codemirror/lang-markdown` brings in. It loads once from disk and is not on the show path.
- Fenced code blocks are not highlighted by language.
- App and tray icons are placeholders (`src-tauri/icons/source/`).
- The macOS bundle is unsigned beyond the linker's ad hoc signature (`codesign --verify --deep` complains about resources) and reports a minimum system of 10.13, the Tauri default. Signing belongs to the first release.
- Windows builds are x64 only.
- The first Windows build installed under the old identifier `io.github.orkanbirikiuc.spektrum`. If the owner used the installer, that copy is uninstalled by hand.
- A push did not start CI once (0c35b4c, 2026-12-02) and the run was started by hand with `gh workflow run CI --ref main`. Cause not established. The push before it was a docs-only force-push from another machine.

## Candidates
For the decisions file:
- Lint and format with Biome. Why: typescript-eslint does not support TypeScript 7 (peer range ends below 6.1), and one fast tool covers both. Rejected: ESLint with typescript-eslint, which would hold TypeScript back a major version.
- npm is the package manager. Why: it ships with Node and CI needs no extra setup. Rejected: pnpm and bun, which add a tool for nothing this project needs.
- The window never moves by itself, and the shortcut brings it to where the owner is. Why: the owner found it following across desktops odd and prefers it to stay put. Decided with the owner on 2026-12-02. Rejected: joining all Spaces.
- The summon shortcut defaults to Alt+Shift+Space on both systems. Why: Alt+Space is held by launchers and assistant apps on Windows and failed there, and one chord on the same physical keys serves both machines. It becomes a setting in the first release. Rejected: Ctrl+Shift+Space (1Password, editors and Office on Windows), Ctrl+Alt combinations (AltGr on the owner's Turkish layout, input source switching on macOS), Win combinations (reserved).
- The bundle identifier is `sh.spektrum.desktop`. Why: the owner may take the spektrum.sh domain for the project. The domain is not rented yet. The identifier fixes the data folder, so a later change means moving data.
- Dev builds have their own identifier, data folder and shortcut. Why: sessions run on the Mac where the owner's real text lives, and a dev build must not open or migrate it.
- Migrations are a hand-written append-only list tracked by `user_version`. Why: about twenty lines, and no crate to keep in step with rusqlite. Rejected: rusqlite_migration.
- Saving every change means within 250 ms and on losing focus, with the whole text sent from the UI. Why: a write per keystroke of a long prompt is wasted work, and the loss window is shorter than anyone can quit in.
- The design language is a set of CSS custom properties in `src/styles/tokens.css`, following the system light and dark appearance. No component or CSS framework yet. Why: the UI is one editor surface. Bring in headless primitives (Base UI or Radix) when tabs and settings need real components. Raised with the owner, who did not object.
- The window is always on top while shown. Why: "stays until dismissed" beside other apps means a click elsewhere must not bury it. Raised with the owner, who did not object.
- Cmd+Q is not bound on macOS. Why: a stray Cmd+Q would silently end a tray app and the shortcut with it. Quit is in the tray menu. Raised with the owner, who did not object.
- A correction to keep: the macOS Edit menu (cut, copy, paste, select all) must stay in the app menu, since WKWebView handles those keys only through it. Undo and redo are left out on purpose so CodeMirror's history gets them.

For the loader:
- Verify: the line "None of these checks exist until the app is scaffolded" no longer holds.
- Working here: `scripts/check-windows` lints the Windows build from the Mac in seconds, with stand-ins for the resource compiler, C compiler and archiver. It links nothing, so CI is still the build.
- Working here: `cargo check` needs `dist/` to exist. A fresh clone runs `npm ci && npm run build` first.
- Working here: run the app in development with `npm run app:dev`, never plain `tauri dev`, which would use the owner's real identity and data.
- Working here: the owner runs a copy of the app day to day. Do not rebuild a bundle over a running copy. Build to another target folder and let the owner switch.

For the plan, the first release as the next milestone, in the order this scope would build it:
- Tabs: several buffers in a tab strip in the title bar, titled from the first line, with new, close, switch and reopen-closed on the keyboard. Closing keeps the text.
- Exact restore: tab order, the active tab, cursor and scroll per tab, and the window's size and position.
- Settings, first for the summon shortcut, reporting a chord that fails to register. This is where headless UI primitives come in.
- A shortcut that parks the clipboard in a new tab, and the optional copy-and-hide shortcut.
- Find and replace.
- Launch at login.
- Signed builds: Developer ID and notarisation on macOS, and a decision on Windows signing.

For the decisions file:
- The gate is passed: Tauri met the bar on both machines on 2026-12-02. The Wails fallback in the Tauri decision can go.
