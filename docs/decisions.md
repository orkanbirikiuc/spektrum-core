# Decisions

## Intent and constraints

spektrum is a scratchpad the owner summons with a global shortcut, to write long prompts for LLM agents and to park copied text. The product is one loop done very well: summon it with the shortcut, type or paste, dismiss it, and be back in the app they came from. The owner is the first user, and it may later be released as open source. "spektrum" is a working name.

- It runs on current macOS (Apple silicon) and Windows 11 only, and feels native on both.
- It keeps several tabs, never asks to save, and never destroys text when a tab closes.
- It stays usable with hundreds of tabs open. The owner used to open tabs and never close them, past 300, and means to change that.
- It is tray-only: no dock, taskbar or app-switcher entry. Only Quit in the tray menu ends it, so Cmd+Q is not bound.
- A solid, simple foundation matters more than features.
- Later stages are snippets and templates, then sync through a self-hosted server, then a remote vault. The owner wants to reach the server stages early, once the core covers their daily work. None is designed. Do not build toward them.

### The bar for the loop

This holds on both machines, and the owner checks it by hand.

- The shortcut shows the window over any app, including a full-screen one, on the display in use. Typing lands with no click and no visible delay.
- Hiding it, by the shortcut or Esc, puts the next keystroke in the field the owner came from, every time.

## Decisions

### A scratchpad, not a file editor
Why: every use the owner described is the loop, and none opens or saves a file. This keeps encodings, unsaved-changes state and file watching out of the foundation.
Rejected: a Notepad++-like file editor, which was the original request.

### One app, whose boundary is the scratchpad plus snippets
Why: sync is an enabler and the vault is a separate later feature. Memory, model training and agent collaboration are separate projects that would reach spektrum's data through an API. A larger library or settings view is another window of this app.
Rejected: a plugin system, and a second, fuller application. Neither is needed for anything in sight.

### Local-first
Why: local data is the source of truth and the app works fully offline. A daily tool must not wait on a server, and an open-source release stays usable by anyone.
Rejected: building the server first. Templates cut prompt-writing time without one.

### Tauri 2 shell: Rust core, system webview
Why: it is light enough for a utility that runs all day, and tray, global shortcut, hidden dock icon, launch at login and updates are established there.
Rejected: Electron (too heavy to run all day). Two native apps (double the codebase for good). Forking an existing editor (the owner wants their own foundation). Wails v3 (stable only since October 2026, one security advisory only partly fixed at release, and coding agents know its API poorly).

### UI in TypeScript and React, editor in CodeMirror 6 with Markdown highlighting
Why: CodeMirror is proven for plain text. React is a low-stakes pick for coding-agent reliability and can be changed without regret.
Rejected: nothing seriously weighed.

### The core owns data, windows, the global shortcut and persistence. The UI owns editing and the keys pressed in the window.
Why: editing state lives in CodeMirror, and routing it through Rust puts a hop on the typing path.
Rejected: making every user action a named core command, and a command framework or palette, until something needs one.

### SQLite owned by the core, saving every change
Why: atomic writes, full-text search when it is needed, and soft deletes that let a closed tab keep its text. Records carry a stable ID, timestamps and a revision counter, and the schema changes only through migrations. Nothing waits for exit to be saved: a tray app ends by shutdown, update or crash more often than by Quit. What belongs to one installation, such as the tab in front and the window frame, is kept in `local_state`, apart from content, so that it is never taken for content when sync is designed.
Rejected: designing sync metadata now. The sync algorithm is open and decides what metadata is needed, so sync will bring its own migration. Do not treat the schema as sync-ready.

### The window stays until dismissed, on top, where it was shown
Why: the owner rereads and reformats text beside other apps, so a click elsewhere must not bury it. They found it odd when it followed them across desktops. It moves only when the shortcut brings it to the display and desktop in use. Revisit staying open after a week of daily use.
Rejected: hiding when focus leaves, as Spotlight does. Joining all Spaces. tauri-plugin-window-state for keeping the window's size and place across launches: the saved frame and the move to the display in use have to be decided together, and the plugin is untried on a hidden non-activating panel.

### The summon shortcut defaults to Alt+Shift+Space on both systems
Why: one chord on the same physical keys serves both machines. Alt+Space is held by launchers and assistant apps on Windows and failed to register there.
Rejected: Ctrl+Shift+Space (1Password, editors and Office on Windows). Ctrl+Alt chords (AltGr on the owner's Turkish layout, input source switching on macOS). Win chords (reserved by Windows).

### The identifier is `sh.spektrum.desktop`
Why: the owner may take the spektrum.sh domain for the project. It is not rented yet. The identifier fixes the data folder on both machines, so changing it means moving the owner's data.
Rejected: nothing weighed.

### Copying never hides the window or changes the text
Why: the owner is not settled on a copy that also hides, and is fine with the window and text staying. Copy works as in any editor. A separate copy-and-hide shortcut is an optional feature to try, and nothing in the core may depend on it.
Rejected: making copy-and-hide the centre of the loop, as the brief proposed.

### No archive of copied text
Why: it would silently store everything copied, secrets included, for features that are not designed. The owner keeps clipboard history off.
Rejected: logging each copy as searchable history and a later training corpus.

### Windows is built by GitHub Actions and tested by the owner
Why: sessions run on the Mac, cross-compiling Tauri to Windows from macOS is not dependable, and the owner's Windows Claude Code runs in WSL2. If Windows window work needs faster iteration than a CI round trip, the owner can install Claude Code natively on the Windows PC.
Rejected: setting up a native Windows session before knowing it is needed.

### Windows builds stay unsigned for now
Why: every way to sign them is closed to the project or buys nothing yet. Revisit at the open-source release.
Rejected: a bought certificate (none gives SmartScreen reputation at once). Microsoft's signing service (takes individuals only in the United States and Canada). The open-source routes (need a public project).

### A release is a version tag cut at the owner's word, and an update installs only when the owner picks it
Why: an update replaces the daily copy and cannot be taken back, a schema change cannot be undone, and the app must never restart under the owner. The tray offers a new version and waits.
Rejected: a release on every push. Installing updates without asking.

### Updates come from this repository's public GitHub Releases
Why: the owner chose this for 0.1.1, knowing the signed builds become public downloads. Installed copies read the releases without signing in and fail quietly, so updates stop unnoticed if the repository goes private, which the owner has said it may. Decide where updates come from before that.
Rejected: nothing. What replaces it if the repository goes private is undecided.

### The release job takes the signing secrets only for the bundling step
Why: they sign what the owner's machines install by themselves. `scripts/verify` compiles everything first, so no build script or macro from a dependency runs beside them.
Rejected: tauri-action or any other third-party action, and a build cache. Each puts code or files the project does not control beside the secrets.

Last curated: 2026-12-09
