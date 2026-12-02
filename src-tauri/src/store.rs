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
const MIGRATIONS: &[&str] = &["
    CREATE TABLE buffers (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL DEFAULT '',
        revision INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
    ) STRICT;
"];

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

#[derive(Debug, Serialize)]
pub struct Buffer {
    pub id: String,
    pub content: String,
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

    // The one live buffer, created on first use.
    pub fn open_buffer(&self) -> Result<Buffer> {
        let connection = self.connection();
        let existing = connection
            .query_row(
                "SELECT id, content FROM buffers WHERE deleted_at IS NULL
                 ORDER BY created_at LIMIT 1",
                [],
                |row| {
                    Ok(Buffer {
                        id: row.get(0)?,
                        content: row.get(1)?,
                    })
                },
            )
            .optional()?;
        if let Some(buffer) = existing {
            return Ok(buffer);
        }

        let id = Uuid::now_v7().to_string();
        let now = now_ms();
        connection.execute(
            "INSERT INTO buffers (id, created_at, updated_at) VALUES (?1, ?2, ?2)",
            params![id, now],
        )?;
        Ok(Buffer {
            id,
            content: String::new(),
        })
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

#[tauri::command(async)]
pub fn open_buffer(store: State<'_, Store>) -> std::result::Result<Buffer, String> {
    store.open_buffer().map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn save_buffer(
    store: State<'_, Store>,
    id: String,
    content: String,
) -> std::result::Result<(), String> {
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

    #[test]
    fn the_buffer_is_created_once_and_starts_empty() {
        let store = memory();
        let first = store.open_buffer().unwrap();
        let second = store.open_buffer().unwrap();

        assert_eq!(first.content, "");
        assert_eq!(first.id, second.id);
    }

    #[test]
    fn saving_replaces_the_text_and_counts_the_revision() {
        let store = memory();
        let buffer = store.open_buffer().unwrap();

        store.save_buffer(&buffer.id, "one").unwrap();
        store.save_buffer(&buffer.id, "two\nlines ✓").unwrap();

        assert_eq!(row(&store, &buffer.id), ("two\nlines ✓".to_owned(), 2));
        assert_eq!(store.open_buffer().unwrap().content, "two\nlines ✓");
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
            let buffer = store.open_buffer().unwrap();
            store.save_buffer(&buffer.id, "kept").unwrap();
            buffer.id
        };

        let reopened = Store::open(&path).unwrap().open_buffer().unwrap();
        assert_eq!((reopened.id, reopened.content), (id, "kept".to_owned()));
    }

    #[test]
    fn a_fresh_file_is_migrated_to_the_latest_schema() {
        let store = memory();
        let version = schema_version(&store.connection()).unwrap();

        assert_eq!(version, MIGRATIONS.len());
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
