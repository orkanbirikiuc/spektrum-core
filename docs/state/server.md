# server

Owns: the sync server and the protocol it speaks, in the repository `../spektrum-server`.

## Now
Opened on 2026-12-09 at the owner's word. Nothing is built. The repository `../spektrum-server` does not exist yet: the owner said they will create it. Its harvest docs stay in this repository, by the owner's choice, and a session reaches the server's code from here by that path. The session that opened this scope works on `main` as well, at the owner's word, while the protocol and both of its ends take shape.

- Agreed with the owner on 2026-12-09: a server in Go under Docker Compose on their own machines, a small protocol of the project's own, the library as the only data that syncs at first, tabs left on their device, and no end-to-end encryption at first.
- Hosting, as the owner described it on 2026-12-09: several Ubuntu 26.04 VPSs at OVHcloud, newly provisioned with nothing running, from 2 CPUs and 4 GB to 8 CPUs and 24 GB, reached by password for now. The owner has domains to use and Cloudflare can be put in front. Asked of the owner and not yet given: the addresses and login user of the smallest machine, for the server, and of a second small one, for the copy of its data, and a hostname such as `sync.<domain>` pointing at the first, set to DNS only in Cloudflare so that no third party reads the texts.
- A key pair for reaching the servers is on the Mac, `~/.ssh/spektrum-server`, made on 2026-12-09 with no passphrase, as the owner's other per-project keys are kept. The owner was asked to install its public half with `ssh-copy-id`, so that no session sees a password. It is on no server yet.
- The Mac has no Go, and Docker Desktop was installed (29.8.1) but not running on 2026-12-09. One of the two is needed to build and test the server here.
- Tooling as it stood on 2026-12-09, each from its own release page: Go 1.27.5 with the standard library's HTTP server and `log/slog`, modernc.org/sqlite 1.64.0 (no cgo, SQLite 3.54.1, pin the `modernc.org/libc` its `go.mod` names, bound the pool, read each minor's changelog), the image `gcr.io/distroless/static-debian13`, Caddy 2.11.9 for TLS, Litestream 0.5.20 to a second host over SFTP (one replica per database, the app sets `busy_timeout`), staticcheck 2026.2.2, govulncheck 1.10.0, golangci-lint 2.15.0. The official Go SDK for MCP is stable at 1.9.1, for the vault stage. No ready-made sync engine fits a Rust core with a self-hosted server: PowerSync needs a source database, a storage database and JWT, sqlite-sync needs Postgres, a service and S3, Turso replaces the SQLite engine and documents its server for testing only, cr-sqlite is dormant, and Evolu and Syncular's server are TypeScript only. Syncular (an outbox and a server-owned commit log, with a Rust client core) is the nearest in shape and worth reading.

## Next
1. The repository, once the owner has created it: a Go module, the protocol written down, the server, its tests, a Dockerfile and a Compose file, and CI. Whether it is public or private is the owner's choice when they create it.
2. The protocol, written down as the contract before either end is coded, in the server's repository. Its shape: the server orders changes in one feed that a client reads by cursor, and takes a push only when it names the head it was made from. Conflicts are settled on the client, and both texts survive. What an adversarial review of the first sketch requires, each of which the first released client must already do, since an installed client cannot be taught later:
   - A version is a change id with a parent and a count per record. The server's sequence is only the feed's cursor, so a restore that renumbers the feed damages no record's base.
   - Every pushed change carries a random change id, kept unique across the whole log. A retry of a push the server already took is answered as done, unless the payload differs, which is a conflict. Pull answers carry the change id, so a client recognises its own push coming back.
   - The server never reads a payload. The envelope carries the collection, the schema number and the encoding in clear, so that encryption can be added, a collection can be made to refuse plain text, and a client that is too old can be told so.
   - A conflict is answered with "pull, then push again", and there is one path that applies a change.
   - Every response names the server's instance. A changed instance, or a restore, which starts a new epoch with sequence numbers above any issued before, stops a client's sync until the owner says what to do. Nothing resets by itself, and a reset never marks rows as changed.
   - A deletion is a change like any other and stays for good. Nothing on the server waits for a device.
   - Writes run in `BEGIN IMMEDIATE`, a page's cursor is the last row's sequence, and a backup is made with `VACUUM INTO` or a replicator and never by copying the live file.
   - A device is a stored random id with a token of its own, kept hashed. A revoked token is a final, visible state on the client, not a failure to retry.
   - What the client must do with this, for `main` to build: keep the payload last agreed with the server and decide three-way against it, store a pending push with its change id before sending, keep sync state in its own table with a pending deletion as a state, put whatever sync replaces into the local history first, set aside raw any record it cannot read and move the cursor on, and never count applying a remote change as a local edit.
3. The server: the feed and the push over HTTP with JSON, device tokens made from the command line, limits on the size of a payload and of a request, and a health check. No accounts: one instance belongs to one owner.
4. Deployment on the owner's machines: Compose with the server, Caddy and Litestream, the copy on the second machine, a restore tried once before the data matters, and a reference doc that says which machine runs what and where each secret is kept, with no value in it.

## Open problems
None open.

## Leftovers
- Not designed: thinning of old versions in the log, a way to purge one text everywhere for the day a secret is kept by mistake, pushing news to clients (Server-Sent Events) instead of their asking, and what the vault will need from the same server.

## Candidates
- Loader: the server lives in `../spektrum-server`, beside this repository, with its harvest docs kept here. The loader still says "a sync server may follow in its own repository", and its "Verify" and "Working here" sections speak of the client only. Once the server's repository exists they need the server's quick check, its fuller check, and where it runs.
