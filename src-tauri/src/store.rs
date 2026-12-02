use std::{
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use tauri::State;
use uuid::Uuid;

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
];

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Sqlite(#[from] rusqlite::Error),
    #[error("the data was written by a newer spektrum (schema {found}, this build knows {known})")]
    NewerSchema { found: usize, known: usize },
    #[error("no buffer with id {0}")]
    NoSuchBuffer(String),
}

pub type Result<T> = std::result::Result<T, Error>;

// An open buffer is a tab. `position` orders the open ones, densely from 0.
// A closed buffer keeps its text and the position it was closed at.
#[derive(Debug, Serialize)]
pub struct Buffer {
    pub id: String,
    pub content: String,
    pub position: i64,
}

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

    fn with(mut connection: Connection) -> Result<Self> {
        migrate(&mut connection)?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    // The open buffers in tab order. There is always at least one.
    pub fn open_buffers(&self) -> Result<Vec<Buffer>> {
        let connection = self.connection();
        let buffers = {
            let mut statement = connection.prepare(
                "SELECT id, content, position FROM buffers WHERE deleted_at IS NULL
                 ORDER BY position, created_at",
            )?;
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

    // Closing keeps the text, unless there is none to keep. Returns the fresh
    // buffer that replaces the last one closed.
    pub fn close_buffer(&self, id: &str) -> Result<Option<Buffer>> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let (position, blank): (i64, bool) = transaction
            .query_row(
                "SELECT position, trim(content, char(9, 10, 13, 32)) = '' FROM buffers
                 WHERE id = ?1 AND deleted_at IS NULL",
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

    // Brings back the most recently closed buffer, where it was.
    pub fn reopen_buffer(&self) -> Result<Option<Buffer>> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let closed = transaction
            .query_row(
                "SELECT id, content, position FROM buffers WHERE deleted_at IS NOT NULL
                 ORDER BY deleted_at DESC LIMIT 1",
                [],
                read_buffer,
            )
            .optional()?;
        let Some(mut buffer) = closed else {
            return Ok(None);
        };

        buffer.position = buffer.position.min(open_count(&transaction)?);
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

    fn connection(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.connection
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

fn read_buffer(row: &rusqlite::Row<'_>) -> rusqlite::Result<Buffer> {
    Ok(Buffer {
        id: row.get(0)?,
        content: row.get(1)?,
        position: row.get(2)?,
    })
}

fn open_count(connection: &Connection) -> Result<i64> {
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
    })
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

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as i64)
}

type Reply<T> = std::result::Result<T, String>;

#[tauri::command(async)]
pub fn open_buffers(store: State<'_, Store>) -> Reply<Vec<Buffer>> {
    store.open_buffers().map_err(|error| error.to_string())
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
pub fn reopen_buffer(store: State<'_, Store>) -> Reply<Option<Buffer>> {
    store.reopen_buffer().map_err(|error| error.to_string())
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

        let reopened = store.reopen_buffer().unwrap().unwrap();
        assert_eq!((reopened.id, reopened.position), (b, 0));
        assert_eq!(open(&store), [("b".into(), 0), ("c".into(), 1)]);

        store.reopen_buffer().unwrap().unwrap();
        assert_eq!(
            open(&store),
            [("a".into(), 0), ("b".into(), 1), ("c".into(), 2)]
        );
        assert!(store.reopen_buffer().unwrap().is_none());
    }

    #[test]
    fn a_buffer_closed_at_the_end_reopens_at_the_end_of_a_shorter_strip() {
        let (store, [a, _, c]) = three_tabs();
        store.close_buffer(&c).unwrap();
        store.save_buffer(&a, "").unwrap();
        store.close_buffer(&a).unwrap();

        // "c" was closed at position 2, and only "b" is open now.
        let reopened = store.reopen_buffer().unwrap().unwrap();

        assert_eq!((reopened.content.as_str(), reopened.position), ("c", 1));
        assert_eq!(open(&store), [("b".into(), 0), ("c".into(), 1)]);
    }

    #[test]
    fn closing_a_blank_buffer_removes_it_for_good() {
        let (store, _) = three_tabs();
        let blank = tab(&store, "  \n\t");

        store.close_buffer(&blank).unwrap();

        assert!(store.reopen_buffer().unwrap().is_none());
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
        assert_eq!(store.reopen_buffer().unwrap().unwrap().id, only);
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
    fn data_from_a_newer_build_is_refused_and_left_alone() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .pragma_update(None, "user_version", (MIGRATIONS.len() + 1) as i64)
            .unwrap();

        let result = Store::with(connection);

        assert!(matches!(result, Err(Error::NewerSchema { .. })));
    }
}
