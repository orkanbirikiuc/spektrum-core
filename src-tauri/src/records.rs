// Records kept as JSON objects, in the shape they sync in
// (docs/protocol.md). What a member means is for the module that owns the
// collection. A removed record keeps its row, so it can be brought back.

use rusqlite::{Connection, OptionalExtension, params, types::Type};
use serde_json::{Map, Value};

use crate::store::Result;

pub type Members = Map<String, Value>;

fn parse(text: &str) -> rusqlite::Result<Members> {
    serde_json::from_str(text)
        .map_err(|error| rusqlite::Error::FromSqlConversionFailure(0, Type::Text, Box::new(error)))
}

// The record, unless it was removed.
pub fn read(connection: &Connection, collection: &str, id: &str) -> Result<Option<Members>> {
    Ok(connection
        .query_row(
            "SELECT payload FROM records
             WHERE collection = ?1 AND id = ?2 AND removed_at IS NULL",
            [collection, id],
            |row| parse(&row.get::<_, String>(0)?),
        )
        .optional()?)
}

pub fn list(connection: &Connection, collection: &str) -> Result<Vec<(String, Members)>> {
    let mut statement = connection
        .prepare("SELECT payload, id FROM records WHERE collection = ?1 AND removed_at IS NULL")?;
    Ok(statement
        .query_map([collection], |row| {
            Ok((row.get(1)?, parse(&row.get::<_, String>(0)?)?))
        })?
        .collect::<rusqlite::Result<_>>()?)
}

// Makes the record this, and brings it back if it was removed.
pub fn write(
    connection: &Connection,
    collection: &str,
    id: &str,
    members: &Members,
    now: i64,
) -> Result<()> {
    connection.execute(
        "INSERT INTO records (collection, id, payload, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (collection, id) DO UPDATE SET
             payload = excluded.payload, updated_at = excluded.updated_at, removed_at = NULL",
        params![
            collection,
            id,
            Value::Object(members.clone()).to_string(),
            now
        ],
    )?;
    Ok(())
}

// Says whether there was one to remove.
pub fn remove(connection: &Connection, collection: &str, id: &str, now: i64) -> Result<bool> {
    let removed = connection.execute(
        "UPDATE records SET removed_at = ?3, updated_at = ?3
         WHERE collection = ?1 AND id = ?2 AND removed_at IS NULL",
        params![collection, id, now],
    )?;
    Ok(removed > 0)
}

pub fn restore(connection: &Connection, collection: &str, id: &str, now: i64) -> Result<()> {
    connection.execute(
        "UPDATE records SET removed_at = NULL, updated_at = ?3
         WHERE collection = ?1 AND id = ?2",
        params![collection, id, now],
    )?;
    Ok(())
}
