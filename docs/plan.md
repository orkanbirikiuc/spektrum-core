# Plan

## Current milestone: First release
Goal: the scratchpad the owner keeps open all day: several tabs that come back exactly as they were, settings for the shortcuts, and builds that install without warnings.
Done when: the owner works from a signed, installed build on both machines, and quitting and relaunching brings back every tab with its text, order, cursor and scroll.
- An updater, so a new version installs itself on both machines (main)
- Launch at login, once the app runs from a signed install (main)

## Later
- Snippets and templates: labelled saved text with fast insertion and search, first for the environment and convention blocks the owner restates in every prompt, and templates with fields to fill in.
- Sync through a self-hosted server in its own repository (the owner prefers Go and Docker Compose and has three Ubuntu VPSs). Backup of the client's data comes with it. Open: the algorithm, end-to-end encryption against a vault the server must read, and tabs that never sync.
- A remote vault on that server, for the owner's notes and as context for agents.
