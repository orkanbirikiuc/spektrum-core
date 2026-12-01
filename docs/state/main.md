# main

Owns: the whole client app, until the work is large enough to split.

## Now
Nothing is built. The repository holds only the harvest docs.

## Next
- Scaffold on the current Tauri 2 release (2.12 at setup). Check current versions of everything brought in.
- Build the window before any storage, so the gate comes early.
- macOS: the window likely needs to be a non-activating NSPanel so the previous app stays active. tauri-nspanel is the known route. It has one maintainer and installs from a git branch, so pin the revision.

## Open problems
Nothing has been observed yet. These are unverified, from reading before any code was written:
- Windows: showing a hidden WebView2 window may flash white or lag. Tauri once reverted a visibility fix because it caused flashes.
- Windows: focus may not return reliably to the previous window on hide. No official Tauri guidance was found.
- Both: a global shortcut held by another app can fail to register without an error.

## Leftovers
None.

## Candidates
None.
