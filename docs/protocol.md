# The sync protocol

Version 1. This is the contract between the client (scope `main`) and the server (scope `server`). Either side changes it only here, and tells the other.

A client keeps its own data and works without the server. The server orders the changes devices send it and hands them to the other devices. It never merges and never reads a payload: a conflict is settled on a client, where the text can be read, and no text is lost by it.

## What does not change

A client that is installed cannot be taught later, so these hold from the first released client on.

- The server stores a payload and returns it unchanged. What it needs to know about a change is in the envelope, in clear.
- The envelope names the payload's schema number and its encoding, so a later encoding (encryption) needs no new protocol, a collection can be made to refuse plain text, and a client can be told it is too old.
- A version of a record is a change id with a parent. The server's sequence numbers order the feed and mean nothing else.
- A client that meets a change it cannot read sets it aside unread and goes on.
- A client never resets by itself. When the server it knows has changed, it stops and asks its owner.

## Terms

- **Instance and epoch.** A server has a random `instance` id for life and an `epoch`, a number that starts at 1. Its operator starts a new epoch after restoring it from a backup, since changes it had accepted may be gone.
- **Device.** One installation of a client. It has a name and a token, made on the server by its operator. The server keeps only a hash of the token.
- **Collection.** A named set of records of one kind, such as `items`. A client syncs the collections it knows and never asks for the others.
- **Record.** One synced thing, named by `collection` and `id`. The id is a UUID the client that made the record chose.
- **Change.** One version of a record: the envelope below. Its `change` id is a random UUID made by the client that made the change, never derived from a counter or a device.
- **Head.** The latest change the server accepted for a record.
- **Feed.** The heads of a collection in the order the server accepted them, each with its sequence number `seq`.

## The envelope

| Field | Type | Meaning |
|---|---|---|
| `collection` | string, `[a-z][a-z0-9_]{0,31}` | The collection. |
| `id` | string, 1 to 64 of `[A-Za-z0-9_-]` | The record. |
| `change` | string, as `id` | This version. Unique across the server for good. |
| `parent` | string or null | The `change` this version was made from. Null for a record's first version. |
| `generation` | integer, 1 or more | One more than the highest generation its maker knew for the record. |
| `deleted` | boolean | True when this version says the record is gone. |
| `schema` | integer, 1 or more | The schema number of the payload, per collection. |
| `encoding` | string, `[a-z0-9-]{1,32}` | How the payload is written. `json` in version 1. |
| `payload` | string | The record in that encoding. May be empty when `deleted` is true. |

The server adds three fields to every change it returns: `seq`, the feed position; `device`, the id of the device that sent it; and `at`, when it was accepted, in milliseconds since 1970.

## Transport

HTTPS with JSON bodies in UTF-8, under `/v1`. Every request carries:

- `Authorization: Bearer <token>`
- `Spektrum-Protocol: 1`
- `Spektrum-Instance: <instance>` and `Spektrum-Epoch: <epoch>`, on every request but `GET /v1/server`: the server this device was connected to.

Every successful response carries `"server": {"instance": "…", "epoch": 1}`.

A request that fails as a whole is answered with a status and `{"error": {"code": "…", "message": "…"}}`:

| Status | `code` | The client |
|---|---|---|
| 400 | `malformed` | has a bug. It reports it and does not retry the same request. |
| 401 | `unauthorized` | stops syncing and says so. The token is unknown or revoked. This is a final state, not a failure to retry. |
| 409 | `instance_mismatch` | stops syncing and asks its owner. The body also carries `server`. |
| 413 | `request_too_large` | sends fewer changes in one request. |
| 426 | `client_too_old` | stops syncing and says it must be updated. |
| 429 | `slow_down` | waits as `Retry-After` says. |
| 5xx | any | tries again later, backing off. |

`GET /healthz` needs no token and answers 200 when the server can read its database.

## `GET /v1/server`

What a client reads when it is connected, and again whenever it likes.

```json
{
  "server": {"instance": "5f0c…", "epoch": 1},
  "protocol": 1,
  "device": {"id": "0c1d…", "name": "Mac"},
  "limits": {"payload_bytes": 1048576, "request_bytes": 8388608, "changes_per_request": 500}
}
```

## `GET /v1/changes?collection=<name>&since=<seq>&limit=<n>`

The heads of one collection whose `seq` is greater than `since`, lowest first, at most `limit` (the server may return fewer).

```json
{
  "server": {"instance": "5f0c…", "epoch": 1},
  "changes": [
    {"seq": 41, "collection": "items", "id": "0193…", "change": "7b1e…", "parent": null,
     "generation": 1, "deleted": false, "schema": 1, "encoding": "json", "payload": "{…}",
     "device": "0c1d…", "at": 1796803200000}
  ],
  "next": 41,
  "more": false
}
```

`next` is the `seq` of the last change returned, or `since` when there is none. It is the `since` of the next request. Only the latest version of each record is returned. A record that changes while a client is paging moves to a later place in the feed and is met there. A collection nobody has written to is an empty feed, not an error.

## `POST /v1/changes`

```json
{"changes": [
  {"collection": "items", "id": "0193…", "change": "c2a4…", "parent": "7b1e…",
   "generation": 2, "deleted": false, "schema": 1, "encoding": "json", "payload": "{…}"}
]}
```

The server takes the changes in order, each by itself, and answers one result per change, in the same order:

```json
{"server": {"instance": "5f0c…", "epoch": 1},
 "results": [{"change": "c2a4…", "status": "ok", "seq": 42}]}
```

For each change:

1. If the server already holds a change with this `change` id: when every field of the envelope is the same, the answer is `ok` with the `seq` it was given then. This is a push sent again after its answer was lost, and it is `ok` even when the record has a later head by now. When any field differs, the answer is `refused` with the reason `change_reused`.
2. Otherwise, when the record has a head: the change is accepted if its `parent` is the head's `change` and its `generation` is greater than the head's. If not, the answer is `conflict`.
3. Otherwise the record is new: the change is accepted if its `parent` is null. If not, the answer is `conflict`.

`conflict` carries nothing else. It means: pull, decide, and push again. `refused` carries a `reason` and means that sending the same change again will not help:

| `reason` | Meaning |
|---|---|
| `change_reused` | The change id is taken by a different change. |
| `payload_too_large` | The payload is larger than `limits.payload_bytes`. |
| `schema_too_old` | The collection no longer takes this schema number. The client must be updated. |
| `encoding_refused` | The collection does not take this encoding. |
| `malformed` | A field of the envelope is missing or not of its type. |

## What a client keeps

For every synced record, apart from the record itself and outliving it:

- the **base**: the `change` id, the payload and the `deleted` flag of the version it last agreed on with the server, or nothing for a record the server has not seen;
- the **generation**: the highest it has seen for the record;
- a **pending push**, if one was sent and not answered: its `change` id and exactly what was sent;
- a **standing**, when the record cannot sync for now: held (it met a version it cannot read), refused (with the reason), or neither.

A record is **changed** when what the device holds differs from the base, compared as parsed values and not as bytes. Applying a change from the server never makes a record changed. Nothing else, such as opening, closing or using a record, makes it changed.

For every collection it keeps a cursor, and it keeps the `instance` and `epoch` it was connected to.

## The cycle

One at a time, never two at once. A request to sync that arrives during a cycle starts another one after it. It is never dropped.

1. **Send again what is pending**, unchanged, under the same change ids. `ok` makes the pending version the base. `conflict` means the server never had it: the pending push is forgotten and the record is still changed.
2. **Pull** each collection from its cursor until `more` is false. Each page is applied and its cursor saved in one local transaction.
3. **Push** the changed records. Each is first stored as a pending push, with a new change id, the base's `change` as `parent`, and the generation it knows plus one. Then it is sent. `ok` makes it the base.

A `conflict` in step 3 forgets that pending push. The pull that brings what it conflicted with may follow at once, or in the next cycle.

If step 1 cannot reach the server the cycle ends there: a record with an unanswered push must not meet the feed before that push is settled, or the device would take its own change for another's. If step 2 cannot reach the server, step 3 is still tried, since the check on `parent` keeps a push safe without a pull before it.

A `refused` change is not sent again as it is. A client tries it again when its owner asks for a cycle, or after it was restarted.

## Applying a change from the feed

Let H be the head that arrived, B the base the device holds for that record, and L what the device holds now.

1. **The device cannot read H** (a `schema` above the ones it knows, or an `encoding` it does not know): H is kept as it came, the record's standing becomes held, the record is not pushed until the device is updated, and the cursor moves on.
2. **H is the base** (`H.change` is `B.change`): nothing to do.
3. **H is the pending push** (`H.change` is the pending change id): the answer that was lost has arrived. The pending version becomes the base.
4. **The device has no such record**: it takes H. A deleted H is remembered as the base and nothing is shown.
5. **H is not newer than what the device knew** (`H.generation` is not greater than the generation it holds): the server has lost versions, which happens only after a restore. What the device holds stands. H becomes the base, the generation stays, and the record is changed unless L equals H, so the device's version is pushed on top. If H's text differs from the device's, H's text goes to the local history first.
6. **H is newer, and the record is not changed** (L equals B): the device takes H. The text it replaces goes to the local history.
7. **H is newer, and the record is changed**: the device merges member by member of the payload, with `deleted` as one more member. Where L equals B it takes H's value. Where H equals B it keeps its own. Where both changed to the same value there is nothing to settle. Where both changed differently:
   - `deleted` against a change to anything else: the change wins and the record lives, with the changed side's values.
   - the text of the record, if its collection names one: as the collection says. No text is lost by it. In `items`, H's text takes the record, and the device's text is kept as a new record of its own, named after the record with the device's name and the date. It is pushed as any new record. In `tasks`, the two texts are joined in the record.
   - any other member: H's value wins, and the device's goes to the local history with the text.
   H becomes the base. If the merged record differs from H it is changed, and is pushed.

In every case the generation the device holds becomes the greater of its own and H's.

A member of the payload the device does not know is kept and written back unchanged, and takes part in step 7 like any other.

## Deleting

A deletion is a change with `deleted` true. It stays the record's head for good unless a later change brings the record back, and a client keeps its base for a deleted record for good, so that a deletion is never forgotten and an old copy never comes back by itself. What a device does with the text of a record deleted elsewhere is its own matter. In `items` the row stays on the device, out of the library.

## When the server changed

A 409 `instance_mismatch`, or a `server` in a response that differs from the one the device was connected to, stops the device's sync. It tells its owner which of two things happened and does nothing until they answer:

- **Another instance**: this is a different server. Connecting to it is a decision, since it merges this device's library with whatever that server holds. A device that does so forgets every base. Its records then meet that server's as rule 7 says, with nothing to start from: a record both hold alike is agreed on, and one whose text differs is kept twice.
- **A later epoch of the same instance**: the server was restored. When the owner agrees, the device takes the new epoch, sets its cursors to 0 and runs a cycle. It marks nothing as changed. Rule 5 puts back what the server lost, from whichever device holds the latest version. A record the whole feed of the new epoch did not name is one the server no longer holds at all: the device forgets its base for it, keeps the generation, and so sends it as a new record.

A response without `server` is an error, not a change.

## The collection `items`

Kept texts. Schema 1, encoding `json`. The payload is a JSON object:

| Member | Type | |
|---|---|---|
| `name` | string | One line. |
| `content` | string | The text. |
| `group` | string or null | |
| `color` | string or null | One of the names the client knows. A name it does not know shows as none and is kept. |
| `created_at` | integer | Milliseconds since 1970, set once by the device that made the record. |

What a device knows only for itself is not in the payload: when it last used a text, which tabs are working copies of it, and its earlier texts.

## The collection `tasks`

Things to do. Schema 1, encoding `json`. The payload is a JSON object. Only `title` must be there. A client that writes a new member leaves the schema number as it is, since a member a client does not know is kept.

| Member | Type | |
|---|---|---|
| `title` | string | One line. |
| `note` | string or null | The text of the task. |
| `tags` | array of strings | What kind of work it is, such as `work`. Without the `#`. |
| `who` | string or null | Whose it is to do, without the `@`: an agent's name, or null for the owner. |
| `by` | string or null | Who made it. Null for the owner. |
| `state` | string | `open`, `doing` or `done`. One a client does not know shows as open and is kept. |
| `day` | string or null | The day it is meant for, as `2026-12-22`, in no time zone. |
| `rank` | string of `[0-9a-z]` | Its place in the owner's order, compared as bytes, then by id. A record without one stands where its `created_at` puts it. |
| `created_at` | integer | Milliseconds since 1970. |
| `done_at` | integer or null | When it was done. Means nothing unless `state` is `done`. |

When two devices wrote `note` differently, the merged note is H's text, a line that names the device and the date, and the device's text. If one of the two holds the other whole, it is taken alone. The merged record differs from H and so is pushed. When H's note replaces one it does not hold, by rule 6, the replaced record goes to the local history.

## The collection `task_comments`

What the owner and agents say about a task. Schema 1, encoding `json`. A comment is made once and never edited, so two sides never write one text. It may arrive before its task, and it outlives a task that is removed.

| Member | Type | |
|---|---|---|
| `task` | string | The id of the task. |
| `text` | string | |
| `by` | string or null | Who said it. Null for the owner. |
| `created_at` | integer | Milliseconds since 1970. |

## The collection `task_views`

The owner's saved views of the tasks. Schema 1, encoding `json`.

| Member | Type | |
|---|---|---|
| `name` | string | One line. |
| `query` | string | What the view shows, in the client's query language (`src/tasks/query.ts`). |
| `rank` | string | As in `tasks`. |
| `created_at` | integer | Milliseconds since 1970. |

Which view is in front is a device's own matter and is not synced.

## Limits

The server states its limits in `GET /v1/server`. A payload over the limit is refused by itself and the rest of the request is taken. A client sends no more changes in one request than `changes_per_request`, and no more bytes than `request_bytes`.

## What the server keeps

Every change it ever accepted, with its change id, for good. Version 1 thins nothing. If payloads of versions that are no longer heads are ever dropped, their change ids stay, since a late repeat of a push must still be recognised.

Its operator has a command for each of these, run on the server: add a device and print its token once, list devices, revoke a device, start a new epoch, and write a consistent copy of the database.

## Not in version 1

Each fits without changing what is above.

- News of a change pushed to clients, in place of their asking.
- Thinning the versions that are no longer heads.
- Purging one text everywhere, for a secret kept by mistake.
- End-to-end encryption: another `encoding`, and collections that refuse `json`.
- Collections the server may read, for the vault.
