use std::{
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use tauri::State;
use uuid::Uuid;

use crate::library::Item;

// The schema changes only by appending here. A shipped entry is never edited.
const MIGRATIONS: &[&str] = &[
    "
    CREATE TABLE buffers (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL DEFAULT '',
        revision INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
    ) STRICT;
",
    "
    ALTER TABLE buffers ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
",
    "
    ALTER TABLE buffers ADD COLUMN view TEXT;
    CREATE TABLE local_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    ) STRICT, WITHOUT ROWID;
",
    // The library: texts kept under a name. `revision` counts the texts an
    // item has held, and each one it replaced stays in `item_versions`.
    // `item_use` belongs to this installation. A buffer with `item_id` is a
    // working copy, taken from the item at `item_revision`.
    "
    CREATE TABLE items (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        group_name TEXT,
        color TEXT,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        removed_at INTEGER
    ) STRICT;
    CREATE TABLE item_versions (
        item_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        name TEXT NOT NULL,
        content TEXT NOT NULL,
        replaced_at INTEGER NOT NULL,
        PRIMARY KEY (item_id, revision)
    ) STRICT, WITHOUT ROWID;
    CREATE TABLE item_use (
        item_id TEXT PRIMARY KEY,
        used_at INTEGER NOT NULL,
        uses INTEGER NOT NULL DEFAULT 0
    ) STRICT, WITHOUT ROWID;
    ALTER TABLE buffers ADD COLUMN item_id TEXT;
    ALTER TABLE buffers ADD COLUMN item_revision INTEGER;
",
    // Sync (docs/protocol.md). `sync_records` is what the device knows of each
    // synced record, apart from the record and outliving it: the version last
    // agreed on with the server, the highest generation seen, a push that was
    // sent and not answered, and why the record cannot sync for now. `epoch`
    // is the server's epoch in which the base was last seen to hold.
    // `sync_held` keeps a change the device cannot read, as it came.
    // `sync_set_aside` keeps what sync replaced and nothing else holds.
    "
    CREATE TABLE sync_records (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        base_change TEXT,
        base_payload TEXT,
        base_deleted INTEGER NOT NULL DEFAULT 0,
        generation INTEGER NOT NULL DEFAULT 0,
        epoch INTEGER NOT NULL DEFAULT 0,
        pending TEXT,
        standing TEXT,
        PRIMARY KEY (collection, id)
    ) STRICT, WITHOUT ROWID;
    CREATE TABLE sync_held (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        envelope TEXT NOT NULL,
        PRIMARY KEY (collection, id)
    ) STRICT, WITHOUT ROWID;
    CREATE TABLE sync_set_aside (
        seq INTEGER PRIMARY KEY,
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        payload TEXT NOT NULL,
        why TEXT NOT NULL,
        at INTEGER NOT NULL
    ) STRICT;
",
    // Records kept in the shape they travel in: tasks and the views of them.
    // `payload` is a JSON object, so a new member needs no migration and one
    // this build does not know is kept. The mark of a feed being read whole
    // is now one for each collection.
    "
    CREATE TABLE records (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        payload TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        removed_at INTEGER,
        PRIMARY KEY (collection, id)
    ) STRICT, WITHOUT ROWID;
    UPDATE local_state SET key = 'sync_whole_feed_items' WHERE key = 'sync_whole_feed';
",
];

const BLANK: &str = "trim(content, char(9, 10, 13, 32)) = ''";
// A buffer with the kept text it is a working copy of, if that is still kept.
pub(crate) const BUFFER: &str = "SELECT b.id, b.content, b.position, b.view, b.item_revision,
        i.id, i.name, i.content, i.group_name, i.color, i.revision
    FROM buffers b LEFT JOIN items i ON i.id = b.item_id AND i.removed_at IS NULL";
const ACTIVE: &str = "active_buffer";
const SETTINGS: &str = "ui_settings";

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Sqlite(#[from] rusqlite::Error),
    #[error("the data was written by a newer spektrum (schema {found}, this build knows {known})")]
    NewerSchema { found: usize, known: usize },
    #[error("the data is from an older spektrum. Open the app once to bring it up to date")]
    OlderSchema,
    #[error("no buffer with id {0}")]
    NoSuchBuffer(String),
    #[error("no kept text with id {0}")]
    NoSuchItem(String),
    #[error("a kept text needs a name")]
    NoName,
    #[error("no task with id {0}")]
    NoSuchTask(String),
    #[error("a task needs a title")]
    NoTitle,
    #[error("a comment needs some text")]
    NoComment,
    #[error("a view needs a name")]
    NoViewName,
    #[error("a task cannot hold that: {0}")]
    Unfit(String),
}

pub type Result<T> = std::result::Result<T, Error>;

// An open buffer is a tab. `position` orders the open ones, densely from 0.
// A closed buffer keeps its text and the position it was closed at.
// `view` is the UI's own record of cursor and scroll. The core only keeps it.
#[derive(Debug, Serialize)]
pub struct Buffer {
    pub id: String,
    pub content: String,
    pub position: i64,
    pub view: Option<String>,
    pub link: Option<Link>,
}

// What makes a buffer a working copy: the kept text as the library holds it
// now, and the revision of it the copy was taken from.
#[derive(Debug, Serialize)]
pub struct Link {
    pub item: Item,
    pub revision: i64,
}

// What a launch brings back: the tabs, the one that was in front, and the
// UI's own settings, which like `view` the core keeps without reading.
#[derive(Debug, Serialize)]
pub struct Session {
    pub buffers: Vec<Buffer>,
    pub active: Option<String>,
    pub settings: Option<String>,
}

// A closed buffer as a list shows it: the start of its text, and when a search
// found it, the line that matched.
#[derive(Debug, Serialize)]
pub struct Closed {
    pub id: String,
    pub head: String,
    pub excerpt: Option<String>,
    pub closed_at: i64,
}

const HEAD_CHARS: usize = 400;
pub(crate) const EXCERPT_CHARS: usize = 160;

pub struct Store {
    connection: Mutex<Connection>,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let connection = Connection::open(path)?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        connection.pragma_update(None, "synchronous", "NORMAL")?;
        Self::with(connection)
    }

    // The database of an app that may be running. It is left at the schema it
    // has and never made, since both are the app's to do.
    pub fn attach(path: &Path) -> Result<Self> {
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let mut connection = Connection::open_with_flags(path, flags)?;
        connection.pragma_update(None, "synchronous", "NORMAL")?;
        connection.set_transaction_behavior(TransactionBehavior::Immediate);
        match schema_version(&connection)? {
            found if found > MIGRATIONS.len() => Err(Error::NewerSchema {
                found,
                known: MIGRATIONS.len(),
            }),
            found if found < MIGRATIONS.len() => Err(Error::OlderSchema),
            _ => Ok(Self {
                connection: Mutex::new(connection),
            }),
        }
    }

    // Another number than last time says another process wrote to the database.
    pub fn data_version(&self) -> Result<i64> {
        Ok(self
            .connection()
            .pragma_query_value(None, "data_version", |row| row.get(0))?)
    }

    pub(crate) fn with(mut connection: Connection) -> Result<Self> {
        // An agent's process may write too (src/agents.rs). A transaction that
        // begins as a write waits its turn, where one that reads first and
        // then writes would fail.
        connection.set_transaction_behavior(TransactionBehavior::Immediate);
        migrate(&mut connection)?;
        drop_blank_buffers(&mut connection)?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    pub fn session(&self) -> Result<Session> {
        let buffers = self.open_buffers()?;
        let active = self
            .local(ACTIVE)?
            .filter(|id| buffers.iter().any(|buffer| &buffer.id == id));
        let settings = self.local(SETTINGS)?;
        Ok(Session {
            buffers,
            active,
            settings,
        })
    }

    // The open buffers in tab order. There is always at least one.
    pub fn open_buffers(&self) -> Result<Vec<Buffer>> {
        let connection = self.connection();
        let buffers = {
            let mut statement = connection.prepare(&format!(
                "{BUFFER} WHERE b.deleted_at IS NULL ORDER BY b.position, b.created_at"
            ))?;
            statement
                .query_map([], read_buffer)?
                .collect::<rusqlite::Result<Vec<_>>>()?
        };
        if buffers.is_empty() {
            return Ok(vec![insert_buffer(&connection, 0)?]);
        }
        Ok(buffers)
    }

    pub fn create_buffer(&self) -> Result<Buffer> {
        let connection = self.connection();
        insert_buffer(&connection, open_count(&connection)?)
    }

    // Closing keeps the text, unless there is none to keep: a blank buffer,
    // or a working copy that holds exactly what the library holds. Returns
    // the fresh buffer that replaces the last one closed.
    pub fn close_buffer(&self, id: &str) -> Result<Option<Buffer>> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let (position, blank): (i64, bool) = transaction
            .query_row(
                &format!(
                    "SELECT position, {BLANK} OR EXISTS (
                         SELECT 1 FROM items
                         WHERE items.id = buffers.item_id AND items.removed_at IS NULL
                             AND items.content = buffers.content
                     )
                     FROM buffers WHERE id = ?1 AND deleted_at IS NULL"
                ),
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| Error::NoSuchBuffer(id.to_owned()))?;

        if blank {
            transaction.execute("DELETE FROM buffers WHERE id = ?1", [id])?;
        } else {
            // Strictly later than any earlier close, so reopening follows the
            // order of closing even within one millisecond.
            transaction.execute(
                "UPDATE buffers SET revision = revision + 1, updated_at = ?2, deleted_at =
                     max(?2, (SELECT coalesce(max(deleted_at), 0) + 1 FROM buffers))
                 WHERE id = ?1",
                params![id, now_ms()],
            )?;
        }
        transaction.execute(
            "UPDATE buffers SET position = position - 1
             WHERE deleted_at IS NULL AND position > ?1",
            [position],
        )?;
        let replacement = if open_count(&transaction)? == 0 {
            Some(insert_buffer(&transaction, 0)?)
        } else {
            None
        };
        transaction.commit()?;
        Ok(replacement)
    }

    // Brings back a closed buffer: the most recently closed one where it was,
    // or the one named, as the last tab.
    pub fn reopen_buffer(&self, id: Option<&str>) -> Result<Option<Buffer>> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let closed = match id {
            None => transaction
                .query_row(
                    &format!(
                        "{BUFFER} WHERE b.deleted_at IS NOT NULL
                         ORDER BY b.deleted_at DESC LIMIT 1"
                    ),
                    [],
                    read_buffer,
                )
                .optional()?,
            Some(id) => Some(
                transaction
                    .query_row(
                        &format!("{BUFFER} WHERE b.id = ?1 AND b.deleted_at IS NOT NULL"),
                        [id],
                        read_buffer,
                    )
                    .optional()?
                    .ok_or_else(|| Error::NoSuchBuffer(id.to_owned()))?,
            ),
        };
        let Some(mut buffer) = closed else {
            return Ok(None);
        };

        let open = open_count(&transaction)?;
        buffer.position = match id {
            None => buffer.position.min(open),
            Some(_) => open,
        };
        transaction.execute(
            "UPDATE buffers SET position = position + 1
             WHERE deleted_at IS NULL AND position >= ?1",
            [buffer.position],
        )?;
        transaction.execute(
            "UPDATE buffers
             SET deleted_at = NULL, position = ?2, updated_at = ?3, revision = revision + 1
             WHERE id = ?1",
            params![buffer.id, buffer.position, now_ms()],
        )?;
        transaction.commit()?;
        Ok(Some(buffer))
    }

    // The closed buffers, most recently closed first. With a query, only those
    // whose text holds it, whatever the case.
    pub fn closed_buffers(&self, query: &str, limit: usize) -> Result<Vec<Closed>> {
        let needle = fold(query.trim());
        let connection = self.connection();
        let mut statement = connection.prepare(
            "SELECT id, content, deleted_at FROM buffers WHERE deleted_at IS NOT NULL
             ORDER BY deleted_at DESC",
        )?;
        let mut rows = statement.query([])?;
        let mut found = Vec::new();
        while found.len() < limit
            && let Some(row) = rows.next()?
        {
            let content: String = row.get(1)?;
            let excerpt = if needle.is_empty() {
                None
            } else {
                match excerpt(&content, &needle) {
                    Some(line) => Some(line),
                    None => continue,
                }
            };
            found.push(Closed {
                id: row.get(0)?,
                head: content.chars().take(HEAD_CHARS).collect(),
                excerpt,
                closed_at: row.get(2)?,
            });
        }
        Ok(found)
    }

    pub fn save_buffer(&self, id: &str, content: &str) -> Result<()> {
        let changed = self.connection().execute(
            "UPDATE buffers SET content = ?2, revision = revision + 1, updated_at = ?3
             WHERE id = ?1 AND deleted_at IS NULL",
            params![id, content, now_ms()],
        )?;
        if changed == 0 {
            return Err(Error::NoSuchBuffer(id.to_owned()));
        }
        Ok(())
    }

    // Cursor and scroll are not content, so the revision stays. A buffer that
    // is gone by now has no view to keep.
    pub fn save_view(&self, id: &str, view: &str) -> Result<()> {
        self.connection()
            .execute("UPDATE buffers SET view = ?2 WHERE id = ?1", [id, view])?;
        Ok(())
    }

    pub fn set_active(&self, id: &str) -> Result<()> {
        self.set_local(ACTIVE, id)
    }

    pub fn save_settings(&self, settings: &str) -> Result<()> {
        self.set_local(SETTINGS, settings)
    }

    // State of this installation alone: what is in front, where the window is.
    pub fn local(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .connection()
            .query_row(
                "SELECT value FROM local_state WHERE key = ?1",
                [key],
                |row| row.get(0),
            )
            .optional()?)
    }

    pub fn set_local(&self, key: &str, value: &str) -> Result<()> {
        self.connection().execute(
            "INSERT INTO local_state (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            [key, value],
        )?;
        Ok(())
    }

    pub(crate) fn connection(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.connection
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

// Text as search compares it: without case, and with the dotted and dotless
// i of Turkish taken as one letter. src/tabSearch.ts folds the same way.
pub(crate) fn fold(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .filter(|&letter| letter != '\u{307}')
        .map(|letter| if letter == 'ı' { 'i' } else { letter })
        .collect()
}

// The first line that holds `needle`, cut to fit a row with the match in it.
pub(crate) fn excerpt(content: &str, needle: &str) -> Option<String> {
    content.lines().find_map(|line| {
        let line = line.trim();
        let folded = fold(line);
        let at = folded[..folded.find(needle)?].chars().count();
        if line.chars().count() <= EXCERPT_CHARS {
            return Some(line.to_owned());
        }
        let start = at.saturating_sub(EXCERPT_CHARS / 4);
        let mut cut: String = line.chars().skip(start).take(EXCERPT_CHARS).collect();
        if start > 0 {
            cut.insert(0, '…');
        }
        if start + EXCERPT_CHARS < line.chars().count() {
            cut.push('…');
        }
        Some(cut)
    })
}

// A row of `BUFFER`.
pub(crate) fn read_buffer(row: &rusqlite::Row<'_>) -> rusqlite::Result<Buffer> {
    let link = match (row.get::<_, Option<String>>(5)?, row.get(4)?) {
        (Some(id), Some(revision)) => Some(Link {
            item: Item {
                id,
                name: row.get(6)?,
                content: row.get(7)?,
                group: row.get(8)?,
                color: row.get(9)?,
                revision: row.get(10)?,
            },
            revision,
        }),
        _ => None,
    };
    Ok(Buffer {
        id: row.get(0)?,
        content: row.get(1)?,
        position: row.get(2)?,
        view: row.get(3)?,
        link,
    })
}

pub(crate) fn open_count(connection: &Connection) -> Result<i64> {
    Ok(connection.query_row(
        "SELECT count(*) FROM buffers WHERE deleted_at IS NULL",
        [],
        |row| row.get(0),
    )?)
}

fn insert_buffer(connection: &Connection, position: i64) -> Result<Buffer> {
    let id = Uuid::now_v7().to_string();
    connection.execute(
        "INSERT INTO buffers (id, position, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
        params![id, position, now_ms()],
    )?;
    Ok(Buffer {
        id,
        content: String::new(),
        position,
        view: None,
        link: None,
    })
}

// Blank tabs do not outlive a launch, or they would pile up. The one in front
// stays, so the tab the owner left is the tab they come back to.
fn drop_blank_buffers(connection: &mut Connection) -> Result<()> {
    let transaction = connection.transaction()?;
    let dropped = transaction.execute(
        &format!(
            "DELETE FROM buffers WHERE deleted_at IS NULL AND {BLANK}
             AND id IS NOT (SELECT value FROM local_state WHERE key = ?1)"
        ),
        [ACTIVE],
    )?;
    if dropped > 0 {
        transaction.execute(
            "UPDATE buffers SET position = ranked.place
             FROM (
                 SELECT id, row_number() OVER (ORDER BY position, created_at) - 1 AS place
                 FROM buffers WHERE deleted_at IS NULL
             ) AS ranked
             WHERE buffers.id = ranked.id",
            [],
        )?;
    }
    transaction.commit()?;
    Ok(())
}

fn migrate(connection: &mut Connection) -> Result<()> {
    let found = schema_version(connection)?;
    if found > MIGRATIONS.len() {
        return Err(Error::NewerSchema {
            found,
            known: MIGRATIONS.len(),
        });
    }
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(found) {
        let transaction = connection.transaction()?;
        transaction.execute_batch(sql)?;
        transaction.pragma_update(None, "user_version", (index + 1) as i64)?;
        transaction.commit()?;
    }
    Ok(())
}

fn schema_version(connection: &Connection) -> Result<usize> {
    let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    Ok(usize::try_from(version).unwrap_or(usize::MAX))
}

pub(crate) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as i64)
}

pub(crate) type Reply<T> = std::result::Result<T, String>;

#[tauri::command(async)]
pub fn open_session(store: State<'_, Store>) -> Reply<Session> {
    store.session().map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn save_view(store: State<'_, Store>, id: String, view: String) -> Reply<()> {
    store
        .save_view(&id, &view)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn set_active(store: State<'_, Store>, id: String) -> Reply<()> {
    store.set_active(&id).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn save_settings(store: State<'_, Store>, settings: String) -> Reply<()> {
    store
        .save_settings(&settings)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn create_buffer(store: State<'_, Store>) -> Reply<Buffer> {
    store.create_buffer().map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn close_buffer(store: State<'_, Store>, id: String) -> Reply<Option<Buffer>> {
    store.close_buffer(&id).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn reopen_buffer(store: State<'_, Store>, id: Option<String>) -> Reply<Option<Buffer>> {
    store
        .reopen_buffer(id.as_deref())
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn closed_buffers(store: State<'_, Store>, query: String) -> Reply<Vec<Closed>> {
    store
        .closed_buffers(&query, 50)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn save_buffer(store: State<'_, Store>, id: String, content: String) -> Reply<()> {
    store
        .save_buffer(&id, &content)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory() -> Store {
        Store::with(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn row(store: &Store, id: &str) -> (String, i64) {
        store
            .connection()
            .query_row(
                "SELECT content, revision FROM buffers WHERE id = ?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap()
    }

    fn open(store: &Store) -> Vec<(String, i64)> {
        store
            .open_buffers()
            .unwrap()
            .into_iter()
            .map(|buffer| (buffer.content, buffer.position))
            .collect()
    }

    fn tab(store: &Store, text: &str) -> String {
        let buffer = store.create_buffer().unwrap();
        store.save_buffer(&buffer.id, text).unwrap();
        buffer.id
    }

    // Three tabs holding "a", "b" and "c". The first is the one every store starts with.
    fn three_tabs() -> (Store, [String; 3]) {
        let store = memory();
        let first = store.open_buffers().unwrap().remove(0).id;
        store.save_buffer(&first, "a").unwrap();
        let ids = [first, tab(&store, "b"), tab(&store, "c")];
        (store, ids)
    }

    #[test]
    fn a_store_starts_with_one_empty_buffer_and_keeps_it() {
        let store = memory();
        let first = store.open_buffers().unwrap();
        let second = store.open_buffers().unwrap();

        assert_eq!(first.len(), 1);
        assert_eq!((first[0].content.as_str(), first[0].position), ("", 0));
        assert_eq!(first[0].id, second[0].id);
    }

    #[test]
    fn new_buffers_go_to_the_end() {
        let (store, _) = three_tabs();

        assert_eq!(
            open(&store),
            [("a".into(), 0), ("b".into(), 1), ("c".into(), 2)]
        );
    }

    #[test]
    fn closing_keeps_the_text_and_closes_the_gap() {
        let (store, [_, b, _]) = three_tabs();

        assert!(store.close_buffer(&b).unwrap().is_none());

        assert_eq!(open(&store), [("a".into(), 0), ("c".into(), 1)]);
        assert_eq!(row(&store, &b).0, "b");
    }

    #[test]
    fn reopening_puts_the_last_closed_buffer_back_where_it_was() {
        let (store, [a, b, _]) = three_tabs();
        store.close_buffer(&a).unwrap();
        store.close_buffer(&b).unwrap();

        let reopened = store.reopen_buffer(None).unwrap().unwrap();
        assert_eq!((reopened.id, reopened.position), (b, 0));
        assert_eq!(open(&store), [("b".into(), 0), ("c".into(), 1)]);

        store.reopen_buffer(None).unwrap().unwrap();
        assert_eq!(
            open(&store),
            [("a".into(), 0), ("b".into(), 1), ("c".into(), 2)]
        );
        assert!(store.reopen_buffer(None).unwrap().is_none());
    }

    #[test]
    fn a_buffer_closed_at_the_end_reopens_at_the_end_of_a_shorter_strip() {
        let (store, [a, _, c]) = three_tabs();
        store.close_buffer(&c).unwrap();
        store.save_buffer(&a, "").unwrap();
        store.close_buffer(&a).unwrap();

        // "c" was closed at position 2, and only "b" is open now.
        let reopened = store.reopen_buffer(None).unwrap().unwrap();

        assert_eq!((reopened.content.as_str(), reopened.position), ("c", 1));
        assert_eq!(open(&store), [("b".into(), 0), ("c".into(), 1)]);
    }

    #[test]
    fn closing_a_blank_buffer_removes_it_for_good() {
        let (store, _) = three_tabs();
        let blank = tab(&store, "  \n\t");

        store.close_buffer(&blank).unwrap();

        assert!(store.reopen_buffer(None).unwrap().is_none());
        assert_eq!(open(&store).len(), 3);
    }

    #[test]
    fn closing_the_last_buffer_leaves_a_fresh_one() {
        let store = memory();
        let only = store.open_buffers().unwrap().remove(0).id;
        store.save_buffer(&only, "text").unwrap();

        let replacement = store.close_buffer(&only).unwrap().unwrap();

        assert_ne!(replacement.id, only);
        assert_eq!(open(&store), [(String::new(), 0)]);
        assert_eq!(store.reopen_buffer(None).unwrap().unwrap().id, only);
    }

    #[test]
    fn a_closed_buffer_can_no_longer_be_saved_or_closed() {
        let (store, [a, _, _]) = three_tabs();
        store.close_buffer(&a).unwrap();

        assert!(matches!(
            store.save_buffer(&a, "late"),
            Err(Error::NoSuchBuffer(_))
        ));
        assert!(matches!(
            store.close_buffer(&a),
            Err(Error::NoSuchBuffer(_))
        ));
        assert_eq!(row(&store, &a).0, "a");
    }

    #[test]
    fn saving_replaces_the_text_and_counts_the_revision() {
        let store = memory();
        let buffer = store.open_buffers().unwrap().remove(0);

        store.save_buffer(&buffer.id, "one").unwrap();
        store.save_buffer(&buffer.id, "two\nlines ✓").unwrap();

        assert_eq!(row(&store, &buffer.id), ("two\nlines ✓".to_owned(), 2));
        assert_eq!(open(&store), [("two\nlines ✓".into(), 0)]);
    }

    #[test]
    fn saving_an_unknown_buffer_is_an_error() {
        let store = memory();
        let result = store.save_buffer("missing", "text");

        assert!(matches!(result, Err(Error::NoSuchBuffer(id)) if id == "missing"));
    }

    #[test]
    fn text_survives_closing_and_reopening_the_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("spektrum.db");

        let id = {
            let store = Store::open(&path).unwrap();
            let buffer = store.open_buffers().unwrap().remove(0);
            store.save_buffer(&buffer.id, "kept").unwrap();
            buffer.id
        };

        let reopened = Store::open(&path).unwrap().open_buffers().unwrap();
        assert_eq!(reopened.len(), 1);
        assert_eq!(
            (&reopened[0].id, reopened[0].content.as_str()),
            (&id, "kept")
        );
    }

    #[test]
    fn a_fresh_file_is_migrated_to_the_latest_schema() {
        let store = memory();
        let version = schema_version(&store.connection()).unwrap();

        assert_eq!(version, MIGRATIONS.len());
    }

    #[test]
    fn a_file_from_the_single_buffer_build_keeps_its_text_as_the_first_tab() {
        let connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(MIGRATIONS[0]).unwrap();
        connection.pragma_update(None, "user_version", 1).unwrap();
        connection
            .execute(
                "INSERT INTO buffers (id, content, revision, created_at, updated_at)
                 VALUES ('old', 'written before tabs', 7, 1, 2)",
                [],
            )
            .unwrap();

        let store = Store::with(connection).unwrap();

        assert_eq!(open(&store), [("written before tabs".into(), 0)]);
        assert_eq!(row(&store, "old"), ("written before tabs".to_owned(), 7));
    }

    #[test]
    fn a_file_from_the_tabs_build_keeps_its_tabs() {
        let connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(MIGRATIONS[0]).unwrap();
        connection.execute_batch(MIGRATIONS[1]).unwrap();
        connection.pragma_update(None, "user_version", 2).unwrap();
        connection
            .execute_batch(
                "INSERT INTO buffers (id, content, revision, created_at, updated_at, position)
                 VALUES ('one', 'first', 3, 1, 2, 0), ('two', 'second', 1, 3, 4, 1);
                 INSERT INTO buffers
                     (id, content, revision, created_at, updated_at, position, deleted_at)
                 VALUES ('gone', 'closed', 2, 5, 6, 1, 7);",
            )
            .unwrap();

        let store = Store::with(connection).unwrap();
        let session = store.session().unwrap();

        assert_eq!(open(&store), [("first".into(), 0), ("second".into(), 1)]);
        assert!(session.buffers.iter().all(|buffer| buffer.view.is_none()));
        assert!(session.active.is_none());
        assert_eq!(
            store.reopen_buffer(None).unwrap().unwrap().content,
            "closed"
        );
    }

    #[test]
    fn a_file_from_the_first_release_keeps_its_tabs_and_gains_an_empty_library() {
        let connection = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..3] {
            connection.execute_batch(sql).unwrap();
        }
        connection.pragma_update(None, "user_version", 3).unwrap();
        connection
            .execute_batch(
                "INSERT INTO buffers
                     (id, content, revision, created_at, updated_at, position, view)
                 VALUES ('one', 'first', 3, 1, 2, 0, 'cursor'), ('two', 'second', 1, 3, 4, 1, NULL);
                 INSERT INTO buffers
                     (id, content, revision, created_at, updated_at, position, deleted_at)
                 VALUES ('gone', 'closed', 2, 5, 6, 1, 7);
                 INSERT INTO local_state (key, value) VALUES ('active_buffer', 'two');",
            )
            .unwrap();

        let store = Store::with(connection).unwrap();
        let session = store.session().unwrap();

        assert_eq!(open(&store), [("first".into(), 0), ("second".into(), 1)]);
        assert_eq!(session.buffers[0].view.as_deref(), Some("cursor"));
        assert_eq!(session.active.as_deref(), Some("two"));
        assert!(session.buffers.iter().all(|buffer| buffer.link.is_none()));
        assert!(store.find_items("", 10).unwrap().is_empty());
        assert_eq!(
            store.reopen_buffer(None).unwrap().unwrap().content,
            "closed"
        );
    }

    #[test]
    fn a_view_is_kept_with_its_buffer_and_is_not_a_revision() {
        let (store, [a, b, _]) = three_tabs();
        let revision = row(&store, &b).1;

        store.save_view(&b, "cursor at 4").unwrap();
        store.save_view("missing", "nowhere").unwrap();

        let session = store.session().unwrap();
        assert_eq!(session.buffers[0].view, None);
        assert_eq!(session.buffers[1].view.as_deref(), Some("cursor at 4"));
        assert_eq!(row(&store, &b).1, revision);

        store.close_buffer(&b).unwrap();
        let reopened = store.reopen_buffer(None).unwrap().unwrap();
        assert_eq!(reopened.view.as_deref(), Some("cursor at 4"));
        assert_eq!(store.session().unwrap().buffers[0].id, a);
    }

    #[test]
    fn the_tab_in_front_is_remembered_while_it_is_open() {
        let (store, [_, b, c]) = three_tabs();
        assert!(store.session().unwrap().active.is_none());

        store.set_active(&b).unwrap();
        store.set_active(&c).unwrap();
        assert_eq!(store.session().unwrap().active.as_deref(), Some(c.as_str()));

        store.close_buffer(&c).unwrap();
        assert!(store.session().unwrap().active.is_none());
    }

    #[test]
    fn blank_tabs_do_not_outlive_a_launch_except_the_one_in_front() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("spektrum.db");

        let (kept, front) = {
            let store = Store::open(&path).unwrap();
            store.open_buffers().unwrap();
            let kept = tab(&store, "kept");
            tab(&store, " \n");
            let front = store.create_buffer().unwrap().id;
            let last = tab(&store, "last");
            store.close_buffer(&last).unwrap();
            store.set_active(&front).unwrap();
            assert_eq!(store.open_buffers().unwrap().len(), 4);
            (kept, front)
        };

        let store = Store::open(&path).unwrap();
        let session = store.session().unwrap();
        let tabs: Vec<_> = session
            .buffers
            .iter()
            .map(|buffer| (buffer.id.as_str(), buffer.position))
            .collect();

        assert_eq!(tabs, [(kept.as_str(), 0), (front.as_str(), 1)]);
        assert_eq!(session.active.as_deref(), Some(front.as_str()));
        assert_eq!(store.reopen_buffer(None).unwrap().unwrap().content, "last");
    }

    #[test]
    fn a_launch_with_only_blank_tabs_still_has_one() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("spektrum.db");
        {
            let store = Store::open(&path).unwrap();
            store.open_buffers().unwrap();
            store.create_buffer().unwrap();
        }

        let store = Store::open(&path).unwrap();

        assert_eq!(open(&store), [(String::new(), 0)]);
    }

    #[test]
    fn local_state_is_replaced_by_key() {
        let store = memory();
        assert_eq!(store.local("window").unwrap(), None);

        store.set_local("window", "here").unwrap();
        store.set_local("window", "there").unwrap();

        assert_eq!(store.local("window").unwrap().as_deref(), Some("there"));
    }

    #[test]
    fn data_from_a_newer_build_is_refused_and_left_alone() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .pragma_update(None, "user_version", (MIGRATIONS.len() + 1) as i64)
            .unwrap();

        let result = Store::with(connection);

        assert!(matches!(result, Err(Error::NewerSchema { .. })));
    }

    fn closed(store: &Store, query: &str) -> Vec<String> {
        store
            .closed_buffers(query, 50)
            .unwrap()
            .into_iter()
            .map(|buffer| buffer.head)
            .collect()
    }

    #[test]
    fn closed_buffers_come_most_recently_closed_first_and_stop_at_the_limit() {
        let (store, [a, b, c]) = three_tabs();
        tab(&store, "stays open");
        for id in [&b, &a, &c] {
            store.close_buffer(id).unwrap();
        }

        assert_eq!(closed(&store, ""), ["c", "a", "b"]);
        assert_eq!(closed(&store, "  "), ["c", "a", "b"]);
        assert_eq!(store.closed_buffers("", 2).unwrap().len(), 2);
        assert!(closed(&store, "stays").is_empty());
    }

    #[test]
    fn a_query_finds_closed_text_whatever_the_case_and_returns_the_line() {
        let store = memory();
        let keep = tab(&store, "keep");
        let notes = tab(
            &store,
            "# Notes\n\n  Deploy to STAGING on Friday  \nlast line",
        );
        let city = tab(&store, "İstanbul ve ISPARTA");
        store.close_buffer(&notes).unwrap();
        store.close_buffer(&city).unwrap();

        let found = store.closed_buffers("staging", 50).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, notes);
        assert!(found[0].head.starts_with("# Notes"));
        assert_eq!(
            found[0].excerpt.as_deref(),
            Some("Deploy to STAGING on Friday")
        );

        assert_eq!(closed(&store, "istanbul"), ["İstanbul ve ISPARTA"]);
        assert_eq!(closed(&store, "ısparta"), ["İstanbul ve ISPARTA"]);
        assert!(closed(&store, "keep").is_empty());
        assert!(
            store
                .open_buffers()
                .unwrap()
                .iter()
                .any(|buffer| buffer.id == keep)
        );
    }

    #[test]
    fn a_long_line_is_cut_around_the_match() {
        let line = format!("{}needle{}", "a".repeat(300), "b".repeat(300));
        let cut = excerpt(&line, "needle").unwrap();

        assert!(cut.contains("needle"));
        assert!(cut.starts_with('…') && cut.ends_with('…'));
        assert_eq!(cut.chars().count(), EXCERPT_CHARS + 2);
        assert_eq!(excerpt("no match here", "needle"), None);
    }

    #[test]
    fn a_closed_buffer_named_by_id_reopens_as_the_last_tab() {
        let (store, [a, b, c]) = three_tabs();
        store.close_buffer(&a).unwrap();
        store.close_buffer(&c).unwrap();

        let reopened = store.reopen_buffer(Some(&a)).unwrap().unwrap();

        assert_eq!((reopened.id.as_str(), reopened.position), (a.as_str(), 1));
        assert_eq!(open(&store), [("b".to_owned(), 0), ("a".to_owned(), 1)]);
        assert_eq!(closed(&store, ""), ["c"]);
        assert!(matches!(
            store.reopen_buffer(Some(&b)),
            Err(Error::NoSuchBuffer(_))
        ));
    }

    #[test]
    fn the_session_brings_back_the_settings_as_they_were_saved() {
        let store = memory();
        assert_eq!(store.session().unwrap().settings, None);

        store.save_settings(r#"{"size":15}"#).unwrap();
        store.save_settings(r#"{"size":16}"#).unwrap();

        assert_eq!(
            store.session().unwrap().settings.as_deref(),
            Some(r#"{"size":16}"#)
        );
    }
}
