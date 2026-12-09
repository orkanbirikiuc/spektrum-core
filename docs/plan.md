# Plan

## Current milestone: The library and its sync
Goal: texts the owner keeps under a name and reuses while writing prompts, the same on both machines.
Done when: the owner uses the library in daily prompt writing, and a text kept on one machine can be found and inserted on the other within a minute.
- The library in the client: kept texts in their own table, a palette to find, insert and copy them, keeping from a tab or a selection, and working copies in tabs (main)
- The sync protocol and the server, in its own repository, running on one of the owner's servers with a copy of its data on a second (server, a scope to open)
- Sync of the library in the client, with a section for it in the settings (main)

## Later
- Fields to fill in inside a kept text, for templates.
- Tabs on the server: a backup of the client's data, and tabs that sync if the owner comes to want them.
- End-to-end encryption, against a vault the server must read.
- A remote vault on that server, for the owner's notes and as context for agents.
