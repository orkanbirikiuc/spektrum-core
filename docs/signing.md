# Signing

Where the signing secrets and keys are kept. No value is written here, and a session never asks the owner for one.

## GitHub Actions secrets
The owner set them in the repository's settings. `.github/workflows/release.yml` signs releases with them. `.github/workflows/check-signing.yml` names all eight and proves them without building the app. Run it with `gh workflow run check-signing.yml` after any of them changes: it takes a few minutes and prints results, never values.

## Developer ID certificate
Valid from 2026-12-02 to 2028-01-01. By then the owner renews it and replaces `APPLE_CERTIFICATE`. The certificate and its private key are in the login keychain on the owner's Mac.

## Updater key
The private key is `~/.tauri/spektrum.key` on the owner's Mac, with the public key beside it in `spektrum.key.pub` and in `src-tauri/tauri.conf.json`. The owner was asked to keep the private key and its password in their password manager. Installed copies take updates signed with this key only, so the key is kept and never generated again.
