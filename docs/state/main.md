# main

Owns: the whole client app, until the work is large enough to split.

## Now
The first slice is built and waits at the gate: the owner has not yet run the bar on either machine.

- Scaffold: Tauri 2.13, React 19, TypeScript 7, Vite 8, CodeMirror 6, Biome, Vitest. npm. A Cargo workspace at the root so `cargo check` runs from there.
- `scripts/verify` passes on the Mac. CI (`.github/workflows/ci.yml`) runs it on macOS and Windows, bundles, and uploads the Windows installer and exe as the artifact `spektrum-windows`. It passes on both, and a Windows round trip takes about 8 minutes. Pushes that touch only docs do not start it.
- Window (`src-tauri/src/window/`): one hidden window, shown and hidden by `Alt+Space` (Option+Space on the Mac), always on top, moved to the display under the pointer when summoned from another display. A click into it while another app has the keyboard lands in the editor. Its native background follows the system appearance.
  - macOS: a non-activating NSPanel through tauri-nspanel 2.1.1 from crates.io, so spektrum never becomes the active app.
  - Windows: remembers the foreground window on show and hands the foreground back before hiding. Reapplies the tool-window style after each show to stay out of Alt+Tab.
- Tray: Show and Quit. If the shortcut cannot be registered the menu says so.
- Editor (`src/editor/`): CodeMirror with Markdown highlighting, Esc hides. Built before the gate because the gate judges focus into the real editing surface, and the editor would survive a move to Wails.
- Nothing is stored. Text survives hide, not quit.

## Next
- The owner runs the bar on the Mac with `target/release/bundle/macos/spektrum.app` (rebuild with `npx tauri build`), and on the Windows PC with the CI artifact.
- Fix what the bar finds. Windows fixes go through `scripts/check-windows` and then CI.
- Once the gate passes: the store (rusqlite and migrations, one buffer saved on every change), then the measurements.

## Open problems
Checked on the Mac by this scope, in a dev build, without real key presses to the shortcut:
- The process is a UI element (no Dock entry). The window sits at level 4, above normal windows.
- Showing it did not make spektrum the front app. The editor had DOM focus on arrival, and keys the owner happened to type while it was up reached the editor with no click.
- Esc, dispatched as a synthetic DOM event, hid the window and the window lost key status.

Not checked by anyone yet, on the Mac: a real press of the shortcut, the next keystroke landing in the field the owner came from, Cmd+X/C/V/A in the editor, showing over a full-screen app, a second display, and whether showing has a visible delay.

Observed, cause not established:
- At the moment the window gains focus the webview reports `visibilityState` hidden, and visible 150 ms later. Whether that is seen as a delay is for the owner's eye.
- Around the first test launch the front app changed from Safari to Ghostty. Two repeats showed no change. The trigger was a second instance started from Ghostty, not the shortcut, and the owner was using the machine.

Windows: the app builds and bundles in CI, and nothing has run. Still unverified from before any code was written:
- Showing a hidden WebView2 window may flash white or lag. The native background now matches the theme, which is untested as a remedy.
- A shortcut held by another app can fail to register without an error.
Unverified, new: whether the tool-window style applied after show keeps the window out of Alt+Tab, and whether an undecorated tool window keeps Windows 11 rounded corners.

## Leftovers
- Window size and position are not kept across a relaunch.
- "The display in use" is taken as the display under the pointer. The display of the focused window is the alternative, if the pointer proves the wrong signal.
- No Rust tests exist. The core has no logic worth one until the store.
- The JS bundle is 722 kB (243 kB gzipped), mostly language packages that `@codemirror/lang-markdown` brings in. It loads once from disk and is not on the show path.
- Fenced code blocks are not highlighted by language.
- App and tray icons are placeholders (`src-tauri/icons/source/`).
- The macOS bundle reports a minimum system of 10.13, the Tauri default.
- Windows builds are x64 only.

## Candidates
For the decisions file:
- Lint and format with Biome. Why: typescript-eslint does not support TypeScript 7 (peer range ends below 6.1), and one fast tool covers both. Rejected: ESLint with typescript-eslint, which would hold TypeScript back a major version.
- npm is the package manager. Why: it ships with Node and CI needs no extra setup. Rejected: pnpm and bun, which add a tool for nothing this project needs.
- The design language is a set of CSS custom properties in `src/styles/tokens.css`, following the system light and dark appearance. No component or CSS framework yet. Why: the UI is one editor surface. Bring in headless primitives (Base UI or Radix) when tabs and settings need real components. Not yet confirmed by the owner.
- The window is always on top while shown. Why: "stays until dismissed" beside other apps means a click elsewhere must not bury it. Not yet confirmed by the owner.
- Cmd+Q is not bound on macOS. Why: a stray Cmd+Q would silently end a tray app and the shortcut with it. Quit is in the tray menu. Not yet confirmed by the owner.
- The summon shortcut defaults to Alt+Space on both systems. Not yet confirmed by the owner.
- The bundle identifier is `io.github.orkanbirikiuc.spektrum`. It fixes the app data directory, so it should be settled before the store lands. Not yet confirmed by the owner.

For the loader:
- Verify: the line "None of these checks exist until the app is scaffolded" no longer holds.
- Working here: `scripts/check-windows` lints the Windows build from the Mac in seconds, with a stand-in for `llvm-rc`. It links nothing, so CI is still the build.
- Working here: `cargo check` needs `dist/` to exist. A fresh clone runs `npm ci && npm run build` first.

For the decisions file, a correction: the macOS Edit menu (cut, copy, paste, select all) must stay in the app menu, since WKWebView handles those keys only through it. Undo and redo are left out on purpose so CodeMirror's history gets them.
