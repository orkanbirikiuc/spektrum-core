# Plan

## Current milestone: First release
Goal: the scratchpad the owner keeps open all day: several tabs that come back exactly as they were, settings for the shortcuts, and builds that install without warnings.
Done when: the owner works from a signed, installed build on both machines, and quitting and relaunching brings back every tab with its text, order, cursor and scroll.
- Tabs: a tab strip in the title bar, titled from the first line, with new, close, switch and reopen-closed on the keyboard. Closing keeps the text (main)
- Exact restore: tab order, the active tab, cursor and scroll per tab, and the window's size and position. Not undo history (main)
- Settings: the summon shortcut, reporting a chord that fails to register (main)
- A shortcut that parks the clipboard in a new tab, and an optional copy-and-hide shortcut for the owner to try (main)
- Find and replace (main)
- Launch at login (main)
- Signed builds: Developer ID and notarisation on macOS (an Apple Developer account exists), and a decision on Windows signing (main)

## Later
- Snippets and templates: labelled saved text with fast insertion and search, first for the environment and convention blocks the owner restates in every prompt, templates with fields to fill in, and search over closed tabs.
- Sync through a self-hosted server in its own repository (the owner prefers Go and Docker Compose and has three Ubuntu VPSs). Open: the algorithm, end-to-end encryption against a vault the server must read, and tabs that never sync.
- A remote vault on that server, for the owner's notes and as context for agents.
