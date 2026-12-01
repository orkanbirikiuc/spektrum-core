# Plan

## Current milestone: The loop on both machines
Goal: a tray-only app with one persisted buffer, built as the thinnest slice of the real app and put into the owner's daily use. It is also the go/no-go for Tauri.
Done when: the bar for the loop in docs/decisions.md holds on the Mac and the Windows PC, the text survives quit and relaunch, and idle memory and CPU are recorded and accepted by the owner.
- Scaffold the app, `scripts/verify`, and CI that builds for macOS and Windows (main)
- Window: tray-only, shown and hidden by a global shortcut, focus returned on hide (main)
- Gate: the owner runs the bar on both machines. If Tauri fails it and cannot be fixed, rebuild this slice on Wails before any storage work (main)
- Editor: plain text with Markdown highlighting (main)
- Store: SQLite with migrations, one buffer saved on every change (main)
- Measure keypress-to-shown time and idle memory and CPU on both machines (main)

## Later
- First release: tabs titled from their first line, reopen a closed tab, exact restore (text, tab order, cursor and scroll; not undo history), shortcut settings that report a shortcut that fails to register, a shortcut that parks the clipboard in a new tab, an optional copy-and-hide shortcut for the owner to try, find and replace, launch at login, signed builds (an Apple Developer account exists; Windows signing is undecided).
- Snippets and templates: labelled saved text with fast insertion and search, first for the environment and convention blocks the owner restates in every prompt, templates with fields to fill in, and search over closed tabs.
- Sync through a self-hosted server in its own repository (the owner prefers Go and Docker Compose and has three Ubuntu VPSs). Open: the algorithm, end-to-end encryption against a vault the server must read, and tabs that never sync.
- A remote vault on that server, for the owner's notes and as context for agents.
