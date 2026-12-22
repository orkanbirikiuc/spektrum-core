// What the device keeps for sync, and how a change from the server meets the
// library. docs/protocol.md, "What a client keeps" and "Applying a change
// from the feed". The collections are the kept texts, the tasks and the views
// of the tasks, and no buffer's text is read or written here.

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value};
use uuid::Uuid;

use super::{
    Change, Limits, Outcome, Page, Server,
    merge::{Text, merge},
};
use crate::{
    records::{self, Members},
    store::{Result, Store, now_ms},
    tasks::{COMMENTS, TASKS, VIEWS, is_comment, is_task, is_view},
};

// What this copy syncs. Kept texts have a table of their own. The others are
// records, kept as they travel (src/records.rs), and need little here.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Collection {
    Items,
    Tasks,
    Views,
    Comments,
}

impl Collection {
    pub const ALL: [Self; 4] = [Self::Items, Self::Tasks, Self::Views, Self::Comments];

    pub fn name(self) -> &'static str {
        match self {
            Self::Items => "items",
            Self::Tasks => TASKS,
            Self::Views => VIEWS,
            Self::Comments => COMMENTS,
        }
    }

    fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|each| each.name() == name)
    }
}

// What the page has to read again.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct Touched {
    pub library: bool,
    pub tasks: bool,
}

impl Touched {
    pub fn note(&mut self, collection: Collection, touched: bool) {
        match collection {
            Collection::Items => self.library |= touched,
            Collection::Tasks | Collection::Views | Collection::Comments => self.tasks |= touched,
        }
    }
}

const SCHEMA: i64 = 1;
const ENCODING: &str = "json";
// The member of an item that is its text, and that of a task.
const TEXT: &str = "content";
const NOTE: &str = "note";
const HELD: &str = "held";

const URL: &str = "sync_url";
const TOKEN: &str = "sync_token";
const INSTANCE: &str = "sync_instance";
const EPOCH: &str = "sync_epoch";
const DEVICE: &str = "sync_device";
const LIMITS: &str = "sync_limits";
// These two are kept for each collection, whose name follows.
const CURSOR: &str = "sync_cursor_";
// Set while a pull from the start of the feed is under way. When it ends,
// what the server did not name it does not hold.
const WHOLE: &str = "sync_whole_feed_";
const STOPPED: &str = "sync_stopped";
const LAST: &str = "sync_last";
const ERROR: &str = "sync_error";

// The server this device syncs with.
#[derive(Debug, Clone, PartialEq)]
pub struct Link {
    pub url: String,
    pub token: String,
    pub server: Server,
    pub device: String,
    pub limits: Limits,
}

// What sync knows of one record.
struct Record {
    base_change: Option<String>,
    // The agreed version as members. None when there is none or it is a deletion.
    base: Option<Members>,
    generation: i64,
    pending: Option<Change>,
}

impl Store {
    pub fn sync_link(&self) -> Result<Option<Link>> {
        let read = |key: &str| self.local(key);
        let (Some(url), Some(token), Some(instance)) = (read(URL)?, read(TOKEN)?, read(INSTANCE)?)
        else {
            return Ok(None);
        };
        let epoch = read(EPOCH)?.and_then(|text| text.parse().ok()).unwrap_or(1);
        let limits = read(LIMITS)?
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or(Limits {
                payload_bytes: 1 << 20,
                request_bytes: 8 << 20,
                changes_per_request: 500,
            });
        Ok(Some(Link {
            url,
            token,
            server: Server { instance, epoch },
            device: read(DEVICE)?.unwrap_or_default(),
            limits,
        }))
    }

    // The instance this library last synced with, connected now or not.
    pub fn sync_instance(&self) -> Result<Option<String>> {
        self.local(INSTANCE)
    }

    // Ties the library to a server. With another instance than before, what
    // the two agreed on is forgotten, so the library and that server's
    // records meet as strangers. With the same one, in the same epoch or a
    // later one, the feed is read again from its start.
    pub fn sync_connect(&self, link: &Link) -> Result<()> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let before: Option<String> = local(&transaction, INSTANCE)?;
        if before.is_some_and(|instance| instance != link.server.instance) {
            transaction.execute(
                "UPDATE sync_records SET base_change = NULL, base_payload = NULL,
                     base_deleted = 0, pending = NULL, standing = NULL",
                [],
            )?;
            transaction.execute("DELETE FROM sync_held", [])?;
        }
        let limits = serde_json::to_string(&link.limits).unwrap_or_default();
        let epoch = link.server.epoch.to_string();
        for (key, value) in [
            (URL, link.url.as_str()),
            (TOKEN, link.token.as_str()),
            (INSTANCE, link.server.instance.as_str()),
            (EPOCH, epoch.as_str()),
            (DEVICE, link.device.as_str()),
            (LIMITS, limits.as_str()),
        ] {
            set_local(&transaction, key, value)?;
        }
        read_from_the_start(&transaction)?;
        for key in [STOPPED, ERROR] {
            transaction.execute("DELETE FROM local_state WHERE key = ?1", [key])?;
        }
        transaction.commit()?;
        Ok(())
    }

    // Forgets how to reach the server. What was agreed with it stays, so
    // connecting to the same instance again goes on from there.
    pub fn sync_disconnect(&self) -> Result<()> {
        self.connection().execute(
            "DELETE FROM local_state WHERE key IN (?1, ?2, ?3, ?4)",
            [URL, TOKEN, STOPPED, ERROR],
        )?;
        Ok(())
    }

    // The owner agreed to go on with the server after it was restored: the
    // feed of the new epoch is read from its start.
    pub fn sync_take_epoch(&self, epoch: i64) -> Result<()> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        set_local(&transaction, EPOCH, &epoch.to_string())?;
        read_from_the_start(&transaction)?;
        transaction.execute("DELETE FROM local_state WHERE key = ?1", [STOPPED])?;
        transaction.commit()?;
        Ok(())
    }

    pub fn sync_cursor(&self, collection: Collection) -> Result<i64> {
        Ok(self
            .local(&format!("{CURSOR}{}", collection.name()))?
            .and_then(|text| text.parse().ok())
            .unwrap_or(0))
    }

    // Why sync stands still until the owner acts, as the engine wrote it.
    pub fn sync_stopped(&self) -> Result<Option<String>> {
        self.local(STOPPED)
    }

    pub fn sync_set_stopped(&self, why: &str) -> Result<()> {
        self.set_local(STOPPED, why)
    }

    // How the last round went: when it ended well, or what kept it from that.
    pub fn sync_outcome(&self) -> Result<(Option<i64>, Option<String>)> {
        let last = self.local(LAST)?.and_then(|text| text.parse().ok());
        Ok((last, self.local(ERROR)?))
    }

    pub fn sync_set_outcome(&self, error: Option<&str>) -> Result<()> {
        let connection = self.connection();
        match error {
            None => {
                set_local(&connection, LAST, &now_ms().to_string())?;
                connection.execute("DELETE FROM local_state WHERE key = ?1", [ERROR])?;
            }
            Some(error) => set_local(&connection, ERROR, error)?,
        }
        Ok(())
    }

    // How many records wait for something: held unread, or refused by the server.
    pub fn sync_standing(&self) -> Result<(usize, usize)> {
        Ok(self.connection().query_row(
            "SELECT count(*) FILTER (WHERE standing = ?1),
                    count(*) FILTER (WHERE standing IS NOT NULL AND standing <> ?1)
             FROM sync_records",
            [HELD],
            |row| {
                Ok((
                    row.get::<_, i64>(0)? as usize,
                    row.get::<_, i64>(1)? as usize,
                ))
            },
        )?)
    }

    // A refusal is tried again when the owner asks for a round, and once
    // after each launch.
    pub fn sync_forgive(&self) -> Result<()> {
        self.connection().execute(
            "UPDATE sync_records SET standing = NULL
             WHERE standing IS NOT NULL AND standing <> ?1",
            [HELD],
        )?;
        Ok(())
    }

    // The pushes that were sent and never answered, exactly as they were sent.
    pub fn sync_pending(&self) -> Result<Vec<Change>> {
        let connection = self.connection();
        let mut statement = connection
            .prepare("SELECT pending FROM sync_records WHERE pending IS NOT NULL ORDER BY id")?;
        let pending = statement
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(pending
            .iter()
            .filter_map(|text| serde_json::from_str(text).ok())
            .collect())
    }

    // Takes in the server's answers to pushed changes. `ok` makes the pushed
    // version the base. Anything else forgets the push, and a refusal is
    // remembered so the record is not sent again as it is.
    pub fn sync_settle(&self, sent: &[Change], outcomes: &[Outcome]) -> Result<()> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let epoch = epoch(&transaction)?;
        for change in sent {
            let outcome = outcomes
                .iter()
                .find(|outcome| outcome.change == change.change);
            match outcome.map(|outcome| outcome.status.as_str()) {
                Some("ok") => transaction.execute(
                    "UPDATE sync_records SET base_change = ?3, base_payload = ?4,
                         base_deleted = ?5, generation = max(generation, ?6), epoch = ?7,
                         pending = NULL
                     WHERE collection = ?1 AND id = ?2",
                    params![
                        change.collection,
                        change.id,
                        change.change,
                        change.payload,
                        change.deleted,
                        change.generation,
                        epoch
                    ],
                )?,
                Some("refused") => {
                    let reason = outcome.and_then(|outcome| outcome.reason.as_deref());
                    transaction.execute(
                        "UPDATE sync_records SET pending = NULL, standing = ?3
                         WHERE collection = ?1 AND id = ?2",
                        params![
                            change.collection,
                            change.id,
                            format!("refused:{}", reason.unwrap_or("unknown"))
                        ],
                    )?
                }
                _ => transaction.execute(
                    "UPDATE sync_records SET pending = NULL WHERE collection = ?1 AND id = ?2",
                    params![change.collection, change.id],
                )?,
            };
        }
        transaction.commit()?;
        Ok(())
    }

    // Applies one page of the feed and moves the cursor, as one step. Says
    // whether what the device holds changed by it.
    pub fn sync_apply(&self, collection: Collection, page: &Page, device: &str) -> Result<bool> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let epoch = epoch(&transaction)?;
        let now = now_ms();
        let mut touched = false;
        for head in &page.changes {
            touched |= apply(&transaction, collection, head, epoch, device, now)?;
        }
        let cursor = format!("{CURSOR}{}", collection.name());
        set_local(&transaction, &cursor, &page.next.to_string())?;
        let whole = format!("{WHOLE}{}", collection.name());
        if !page.more && local(&transaction, &whole)?.is_some() {
            // The whole feed of this epoch was read. A record it did not
            // name is one the server does not hold, whatever was agreed
            // with it before, and is sent as new.
            transaction.execute(
                "UPDATE sync_records SET base_change = NULL, base_payload = NULL,
                     base_deleted = 0
                 WHERE collection = ?1 AND base_change IS NOT NULL AND epoch < ?2",
                params![collection.name(), epoch],
            )?;
            transaction.execute("DELETE FROM local_state WHERE key = ?1", [whole])?;
        }
        transaction.commit()?;
        Ok(touched)
    }

    // Tries again the changes that were set aside unread. After an update
    // this copy may be able to read them.
    pub fn sync_reconsider(&self, device: &str) -> Result<Touched> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let held: Vec<String> = {
            let mut statement = transaction.prepare("SELECT envelope FROM sync_held")?;
            statement
                .query_map([], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?
        };
        let epoch = epoch(&transaction)?;
        let now = now_ms();
        let mut touched = Touched::default();
        for envelope in held {
            let Ok(head) = serde_json::from_str::<Change>(&envelope) else {
                continue;
            };
            let Some(collection) = Collection::named(&head.collection) else {
                continue;
            };
            if head.deleted || readable(collection, &head).is_some() {
                transaction.execute(
                    "DELETE FROM sync_held WHERE collection = ?1 AND id = ?2",
                    [&head.collection, &head.id],
                )?;
                transaction.execute(
                    "UPDATE sync_records SET standing = NULL WHERE collection = ?1 AND id = ?2",
                    [&head.collection, &head.id],
                )?;
                let changed = apply(&transaction, collection, &head, epoch, device, now)?;
                touched.note(collection, changed);
            }
        }
        transaction.commit()?;
        Ok(touched)
    }

    // The records that differ from what was agreed with the server, each as
    // the change to push, stored as pending before it is returned. A text
    // too large for the server is marked and left out.
    pub fn sync_changed(&self, limits: &Limits) -> Result<Vec<Change>> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let mut mine: Vec<(Collection, String)> = Vec::new();
        for collection in Collection::ALL {
            let held = match collection {
                Collection::Items => "SELECT id FROM items WHERE ?1 = ?1",
                _ => "SELECT id FROM records WHERE collection = ?1",
            };
            let mut statement = transaction.prepare(&format!(
                "SELECT i.id FROM ({held}) i
                 LEFT JOIN sync_records r ON r.collection = ?1 AND r.id = i.id
                 WHERE r.id IS NULL OR (r.pending IS NULL AND r.standing IS NULL)
                 ORDER BY i.id"
            ))?;
            let ids = statement.query_map([collection.name()], |row| row.get(0))?;
            for id in ids {
                mine.push((collection, id?));
            }
        }
        let mut changes = Vec::new();
        for (collection, id) in mine {
            let record = read_record(&transaction, collection, &id)?;
            let here = held_here(&transaction, collection, &id, record.base.as_ref())?;
            let agreed = record.base_change.is_some();
            if (agreed && here == record.base) || (!agreed && here.is_none()) {
                continue;
            }
            let payload = here
                .as_ref()
                .map(|members| Value::Object(members.clone()).to_string())
                .unwrap_or_default();
            if payload.len() > limits.payload_bytes {
                transaction.execute(
                    "INSERT INTO sync_records (collection, id, standing)
                     VALUES (?1, ?2, 'refused:payload_too_large')
                     ON CONFLICT (collection, id) DO UPDATE SET standing = excluded.standing",
                    [collection.name(), &id],
                )?;
                continue;
            }
            let change = Change {
                seq: 0,
                collection: collection.name().to_owned(),
                id,
                change: Uuid::new_v4().to_string(),
                parent: record.base_change,
                generation: record.generation + 1,
                deleted: here.is_none(),
                schema: SCHEMA,
                encoding: ENCODING.to_owned(),
                payload,
            };
            transaction.execute(
                "INSERT INTO sync_records (collection, id, pending) VALUES (?1, ?2, ?3)
                 ON CONFLICT (collection, id) DO UPDATE SET pending = excluded.pending",
                params![
                    change.collection,
                    change.id,
                    serde_json::to_string(&change).unwrap_or_default()
                ],
            )?;
            changes.push(change);
        }
        transaction.commit()?;
        Ok(changes)
    }
}

fn local(connection: &Connection, key: &str) -> Result<Option<String>> {
    Ok(connection
        .query_row(
            "SELECT value FROM local_state WHERE key = ?1",
            [key],
            |row| row.get(0),
        )
        .optional()?)
}

fn set_local(connection: &Connection, key: &str, value: &str) -> Result<()> {
    connection.execute(
        "INSERT INTO local_state (key, value) VALUES (?1, ?2)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        [key, value],
    )?;
    Ok(())
}

// The next pull of each collection reads the whole feed.
fn read_from_the_start(connection: &Connection) -> Result<()> {
    for collection in Collection::ALL {
        set_local(connection, &format!("{CURSOR}{}", collection.name()), "0")?;
        set_local(connection, &format!("{WHOLE}{}", collection.name()), "1")?;
    }
    Ok(())
}

fn epoch(connection: &Connection) -> Result<i64> {
    Ok(local(connection, EPOCH)?
        .and_then(|text| text.parse().ok())
        .unwrap_or(1))
}

fn read_record(connection: &Connection, collection: Collection, id: &str) -> Result<Record> {
    let row = connection
        .query_row(
            "SELECT base_change, base_payload, base_deleted, generation, pending
             FROM sync_records WHERE collection = ?1 AND id = ?2",
            [collection.name(), id],
            |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, bool>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, Option<String>>(4)?,
                ))
            },
        )
        .optional()?;
    let Some((base_change, payload, deleted, generation, pending)) = row else {
        return Ok(Record {
            base_change: None,
            base: None,
            generation: 0,
            pending: None,
        });
    };
    let base = match (&base_change, deleted) {
        (Some(_), false) => payload
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|value| value.as_object().cloned()),
        _ => None,
    };
    Ok(Record {
        base_change,
        base,
        generation,
        pending: pending.and_then(|text| serde_json::from_str(&text).ok()),
    })
}

// The record as the device holds it now, or None when it was removed.
fn held_here(
    connection: &Connection,
    collection: Collection,
    id: &str,
    base: Option<&Members>,
) -> Result<Option<Members>> {
    match collection {
        Collection::Items => item_here(connection, id, base),
        _ => records::read(connection, collection.name(), id),
    }
}

// The kept text as the device holds it now, in the payload's shape, or None
// when it is not in the library. A member the device does not know is taken
// from the base, and a member the base leaves out is left out here too when
// the device holds nothing for it, so that taking in a payload another
// client wrote never makes the record look changed.
fn item_here(connection: &Connection, id: &str, base: Option<&Members>) -> Result<Option<Members>> {
    let row = connection
        .query_row(
            "SELECT name, content, group_name, color, created_at FROM items
             WHERE id = ?1 AND removed_at IS NULL",
            [id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, i64>(4)?,
                ))
            },
        )
        .optional()?;
    let Some((name, content, group, color, created_at)) = row else {
        return Ok(None);
    };
    let names = |key: &str| base.is_none_or(|base| base.contains_key(key));
    let mut members = Map::new();
    members.insert("name".to_owned(), Value::String(name));
    members.insert(TEXT.to_owned(), Value::String(content));
    for (key, value) in [("group", group), ("color", color)] {
        match value {
            Some(value) => members.insert(key.to_owned(), Value::String(value)),
            None if names(key) => members.insert(key.to_owned(), Value::Null),
            None => None,
        };
    }
    if names("created_at") {
        members.insert("created_at".to_owned(), Value::from(created_at));
    }
    for (key, value) in base.into_iter().flatten() {
        if !members.contains_key(key) && !is_known(key) {
            members.insert(key.clone(), value.clone());
        }
    }
    Ok(Some(members))
}

fn is_known(key: &str) -> bool {
    matches!(key, "name" | "content" | "group" | "color" | "created_at")
}

// The members of a change this copy can read, or None when it cannot: a
// later schema, another encoding, or a payload of another shape.
fn readable(collection: Collection, head: &Change) -> Option<Members> {
    if head.schema != SCHEMA || head.encoding != ENCODING {
        return None;
    }
    let value: Value = serde_json::from_str(&head.payload).ok()?;
    let members = value.as_object()?;
    let fits = match collection {
        Collection::Items => is_item(members),
        Collection::Tasks => is_task(members),
        Collection::Views => is_view(members),
        Collection::Comments => is_comment(members),
    };
    fits.then(|| members.clone())
}

fn is_item(members: &Members) -> bool {
    let text_or_none = |key: &str| {
        members
            .get(key)
            .is_none_or(|value| value.is_null() || value.is_string())
    };
    members.get("name").is_some_and(Value::is_string)
        && members.get(TEXT).is_some_and(Value::is_string)
        && text_or_none("group")
        && text_or_none("color")
        && members.get("created_at").is_none_or(Value::is_i64)
}

// One head from the feed meets what the device holds. Says whether the
// device's records changed by it.
fn apply(
    connection: &Connection,
    collection: Collection,
    head: &Change,
    epoch: i64,
    device: &str,
    now: i64,
) -> Result<bool> {
    let id = head.id.as_str();
    let record = read_record(connection, collection, id)?;

    // 1. A change this copy cannot read is kept as it came, and the record
    //    waits for an update. A deletion needs no reading.
    let there = if head.deleted {
        None
    } else if let Some(members) = readable(collection, head) {
        Some(members)
    } else {
        connection.execute(
            "INSERT INTO sync_held (collection, id, envelope) VALUES (?1, ?2, ?3)
             ON CONFLICT (collection, id) DO UPDATE SET envelope = excluded.envelope",
            params![
                collection.name(),
                id,
                serde_json::to_string(head).unwrap_or_default()
            ],
        )?;
        connection.execute(
            "INSERT INTO sync_records (collection, id, standing, epoch) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (collection, id) DO UPDATE
             SET standing = excluded.standing, epoch = excluded.epoch",
            params![collection.name(), id, HELD, epoch],
        )?;
        return Ok(false);
    };

    // 2. The head is the base: nothing is new.
    if record.base_change.as_deref() == Some(head.change.as_str()) {
        connection.execute(
            "UPDATE sync_records SET epoch = ?3 WHERE collection = ?1 AND id = ?2",
            params![collection.name(), id, epoch],
        )?;
        return Ok(false);
    }

    let mut touched = false;
    // 3. The head is this device's own push, whose answer was lost.
    let own = record
        .pending
        .as_ref()
        .is_some_and(|pending| pending.change == head.change);
    if !own {
        let here = held_here(connection, collection, id, record.base.as_ref())?;
        let agreed = record.base_change.is_some();
        let changed = if agreed {
            here != record.base
        } else {
            here.is_some()
        };
        if agreed && head.generation <= record.generation {
            // 5. The server lost versions and came back with an older one.
            //    What the device holds stands and will be pushed on top.
            if there.is_some() && there != here {
                set_aside(
                    connection,
                    collection,
                    id,
                    &head.payload,
                    "the server came back with an older version",
                    now,
                )?;
            }
        } else if !changed {
            // 4 and 6. Nothing of the device's own is in the way.
            touched = write_record(connection, collection, id, there.as_ref(), now)?;
        } else {
            // 7. Both sides changed the record.
            let mark = format!("— {device}, {}", date(now));
            let text = match collection {
                Collection::Items => Text::Apart(TEXT),
                Collection::Tasks => Text::Joined {
                    key: NOTE,
                    mark: &mark,
                },
                Collection::Views | Collection::Comments => Text::None,
            };
            let merged = merge(record.base.as_ref(), here.as_ref(), there.as_ref(), text);
            if let Some(copy) = &merged.copy {
                keep_copy(connection, copy, device, now)?;
                touched = true;
            }
            if let (true, Some(here)) = (merged.overrode, &here) {
                let payload = Value::Object(here.clone()).to_string();
                set_aside(
                    connection,
                    collection,
                    id,
                    &payload,
                    "another device's values replaced these",
                    now,
                )?;
            }
            touched |= write_record(connection, collection, id, merged.record.as_ref(), now)?;
        }
    }

    connection.execute(
        "INSERT INTO sync_records
             (collection, id, base_change, base_payload, base_deleted, generation, epoch)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (collection, id) DO UPDATE SET
             base_change = excluded.base_change, base_payload = excluded.base_payload,
             base_deleted = excluded.base_deleted,
             generation = max(generation, excluded.generation), epoch = excluded.epoch,
             pending = CASE WHEN ?8 THEN NULL ELSE pending END",
        params![
            collection.name(),
            id,
            head.change,
            head.payload,
            head.deleted,
            head.generation,
            epoch,
            own
        ],
    )?;
    Ok(touched)
}

fn text<'a>(members: &'a Members, key: &str) -> Option<&'a str> {
    members.get(key).and_then(Value::as_str)
}

// Makes the record what `record` says, or removes it for None. Says whether
// anything changed.
fn write_record(
    connection: &Connection,
    collection: Collection,
    id: &str,
    record: Option<&Members>,
    now: i64,
) -> Result<bool> {
    if collection == Collection::Items {
        return write_item(connection, id, record, now);
    }
    let Some(record) = record else {
        return records::remove(connection, collection.name(), id, now);
    };
    let before = records::read(connection, collection.name(), id)?;
    if before.as_ref() == Some(record) {
        return Ok(false);
    }
    // A note that goes and is not in the one that takes its place is kept.
    if collection == Collection::Tasks
        && let Some(before) = &before
        && let Some(note) = text(before, NOTE)
        && !text(record, NOTE).unwrap_or_default().contains(note)
    {
        let payload = Value::Object(before.clone()).to_string();
        set_aside(
            connection,
            collection,
            id,
            &payload,
            "another device rewrote the note",
            now,
        )?;
    }
    records::write(connection, collection.name(), id, record, now)?;
    Ok(true)
}

// Makes the kept text what `record` says: its members, or out of the library
// for None. A text it replaces goes to the item's earlier texts, and a
// removal leaves the row and frees its working copies, as removing by hand
// does. Says whether anything changed.
fn write_item(
    connection: &Connection,
    id: &str,
    record: Option<&Members>,
    now: i64,
) -> Result<bool> {
    let row = connection
        .query_row(
            "SELECT name, content, group_name, color, revision, removed_at IS NOT NULL
             FROM items WHERE id = ?1",
            [id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, bool>(5)?,
                ))
            },
        )
        .optional()?;
    let Some(record) = record else {
        if !row.is_some_and(|row| !row.5) {
            return Ok(false);
        }
        connection.execute(
            "UPDATE items SET removed_at = ?2, updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )?;
        connection.execute(
            "UPDATE buffers SET item_id = NULL, item_revision = NULL WHERE item_id = ?1",
            [id],
        )?;
        connection.execute("DELETE FROM item_use WHERE item_id = ?1", [id])?;
        return Ok(true);
    };
    let name = text(record, "name").unwrap_or_default();
    let content = text(record, TEXT).unwrap_or_default();
    let (group, color) = (text(record, "group"), text(record, "color"));
    let Some((was_name, was_content, was_group, was_color, revision, removed)) = row else {
        let created_at = record.get("created_at").and_then(Value::as_i64);
        connection.execute(
            "INSERT INTO items (id, name, content, group_name, color, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                id,
                name,
                content,
                group,
                color,
                created_at.unwrap_or(now),
                now
            ],
        )?;
        return Ok(true);
    };
    let same = !removed
        && was_name == name
        && was_content == content
        && was_group.as_deref() == group
        && was_color.as_deref() == color;
    if same {
        return Ok(false);
    }
    let replaced = was_content != content;
    if replaced {
        connection.execute(
            "INSERT INTO item_versions (item_id, revision, name, content, replaced_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, revision, was_name, was_content, now],
        )?;
    }
    connection.execute(
        "UPDATE items SET name = ?2, content = ?3, group_name = ?4, color = ?5,
             revision = revision + ?6, removed_at = NULL, updated_at = ?7
         WHERE id = ?1",
        params![id, name, content, group, color, replaced, now],
    )?;
    Ok(true)
}

// The device's own version of a text that another device also rewrote, kept
// as a text of its own and named for where and when it was set apart.
fn keep_copy(connection: &Connection, copy: &Members, device: &str, now: i64) -> Result<()> {
    let name = format!(
        "{} ({device}, {})",
        text(copy, "name").unwrap_or_default(),
        date(now)
    );
    connection.execute(
        "INSERT INTO items (id, name, content, group_name, color, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
        params![
            Uuid::now_v7().to_string(),
            name,
            text(copy, TEXT).unwrap_or_default(),
            text(copy, "group"),
            text(copy, "color"),
            now
        ],
    )?;
    Ok(())
}

fn set_aside(
    connection: &Connection,
    collection: Collection,
    id: &str,
    payload: &str,
    why: &str,
    now: i64,
) -> Result<()> {
    connection.execute(
        "INSERT INTO sync_set_aside (collection, id, payload, why, at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![collection.name(), id, payload, why, now],
    )?;
    Ok(())
}

// The day a moment falls on, in UTC, as 2026-12-09.
fn date(millis: i64) -> String {
    let days = millis.div_euclid(86_400_000);
    // Days since 1970 to a civil date, after Howard Hinnant.
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 {
        month_index + 3
    } else {
        month_index - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_moment_is_dated_in_utc() {
        assert_eq!(date(0), "1970-01-01");
        assert_eq!(date(86_399_999), "1970-01-01");
        assert_eq!(date(951_782_400_000), "2000-02-29");
        assert_eq!(date(1_796_803_200_000), "2026-12-09");
        assert_eq!(date(1_798_761_599_000), "2026-12-31");
    }
}
