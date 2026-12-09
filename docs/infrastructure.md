# Infrastructure

The sync server's machines: what runs where, how each is reached, and where each secret is kept. No secret's value is written here. While this repository is public no address is either: each is named by where to find it.

## Machines
Two OVHcloud machines of the owner's, on Ubuntu 26.04, set up on 2026-12-09.

- The server: what `sync.spektrum.toys` resolves to. The DNS record is the owner's, at the registrar of `spektrum.toys`, with no proxy in front. `ufw` lets in 22, 80 and 443.
- The copy: `REPLICA_HOST` in the server's `.env`, and in `~/.ssh/known_hosts` on the Mac. `ufw` lets in 22.

## Reaching them
`ssh -i ~/.ssh/spektrum-server ubuntu@sync.spektrum.toys`, and the same key and user on the copy machine. `ubuntu` has sudo without a password. Password logins are off on both (`/etc/ssh/sshd_config.d/00-keys-only.conf`, which must sort before the image's `50-cloud-init.conf`).

## The server machine
`/opt/spektrum-server` is a checkout of the server's repository, with `.env` and `replica_key` beside `compose.yaml`, both out of git. Compose runs `server`, `caddy`, which gets its certificate from Let's Encrypt by itself, and `litestream`. The database is in the volume `spektrum-server_data`, every file owned by user 65532. Docker and Compose are Ubuntu's own packages.

It holds the owner's real library, and both of their machines sync through it.

- What runs changes only by `scripts/update`, run there.
- The database is never reset and the volume never removed without the owner's word.
- A restore from the copy follows the server's README and ends with `epoch new`, before any device syncs again.

## The copy machine
Litestream on the server writes the database over SFTP into `/srv/spektrum-backup/data/spektrum`, as the user `spektrum-backup`. That user can only use SFTP, is shut into `/srv/spektrum-backup`, and takes one key, from the server's address only (`/etc/ssh/sshd_config.d/10-spektrum-backup.conf`).

## Secrets
- The SSH key for both machines: `~/.ssh/spektrum-server` on the Mac, with no passphrase.
- The machines' passwords: with the owner. They serve the provider's console only.
- The copy's private key: `/opt/spektrum-server/replica_key` on the server.
- The server's settings: `/opt/spektrum-server/.env`.
- A device's token: in that device's own database, and as a hash on the server. A new one is made by `device add` on the server, which prints it once.
