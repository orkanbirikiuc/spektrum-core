# Decisions

## Intent and constraints

spektrum is a scratchpad the owner summons with a global shortcut, to write long prompts for LLM agents and to park copied text. The product is one loop done very well: summon it with the shortcut, type or paste, dismiss it, and be back in the app they came from. The owner is the first user, and it may later be released as open source. "spektrum" is a working name.

- It runs on current macOS (Apple silicon) and Windows 11 only, and feels native on both.
- It keeps several tabs, never asks to save, and never destroys text when a tab closes.
- It is tray-only: no dock, taskbar or app-switcher entry.
- A solid, simple foundation matters more than features.
- Later stages are snippets and templates, then sync through a self-hosted server, then a remote vault. None is designed. Do not build toward them.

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
Rejected: Electron (too heavy to run all day). Two native apps (double the codebase for good). Forking an existing editor (the owner wants their own foundation). Wails v3 (stable only since October 2026, one security advisory only partly fixed at release, and coding agents know its API poorly). Wails stays the fallback if Tauri cannot meet the bar for the loop.

### UI in TypeScript and React, editor in CodeMirror 6 with Markdown highlighting
Why: CodeMirror is proven for plain text. React is a low-stakes pick for coding-agent reliability and can be changed without regret.
Rejected: nothing seriously weighed.

### The core owns data, windows, shortcuts and persistence. The UI owns editing.
Why: editing state lives in CodeMirror, and routing it through Rust puts a hop on the typing path.
Rejected: making every user action a named core command, and a command framework or palette, until something needs one.

### SQLite owned by the core, saving every change
Why: atomic writes, full-text search when it is needed, and soft deletes that let a closed tab keep its text. Records carry a stable ID, timestamps and a revision counter, and the schema changes only through migrations.
Rejected: designing sync metadata now. The sync algorithm is open and decides what metadata is needed, so sync will bring its own migration. Do not treat the schema as sync-ready.

### The window stays until dismissed
Why: the owner rereads and reformats text beside other apps. Revisit after a week of daily use.
Rejected: hiding when focus leaves, as Spotlight does.

### Copying never hides the window or changes the text
Why: the owner is not settled on a copy that also hides, and is fine with the window and text staying. Copy works as in any editor. A separate copy-and-hide shortcut is an optional feature to try, and nothing in the core may depend on it.
Rejected: making copy-and-hide the centre of the loop, as the brief proposed.

### No archive of copied text
Why: it would silently store everything copied, secrets included, for features that are not designed. The owner keeps clipboard history off.
Rejected: logging each copy as searchable history and a later training corpus.

### Windows is built by GitHub Actions and tested by the owner
Why: sessions run on the Mac, cross-compiling Tauri to Windows from macOS is not dependable, and the owner's Windows Claude Code runs in WSL2. If Windows window work needs faster iteration than a CI round trip, the owner can install Claude Code natively on the Windows PC.
Rejected: setting up a native Windows session before knowing it is needed.

Last curated: 2026-12-02
