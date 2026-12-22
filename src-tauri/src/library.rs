// The library: texts kept under a name, found by typing a few letters, and
// opened in a tab as a working copy. An item changes only when it is kept,
// described or removed, never by typing in a tab, and no buffer is read here
// except to tie a working copy to its item.

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::store::{
    BUFFER, Buffer, EXCERPT_CHARS, Error, Link, Reply, Result, Store, excerpt, fold, now_ms,
    open_count, read_buffer,
};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Item {
    pub id: String,
    pub name: String,
    pub content: String,
    pub group: Option<String>,
    pub color: Option<String>,
    pub revision: i64,
}

// An item as a list shows it, with the line a search found it by or else its
// first line.
#[derive(Debug, Serialize)]
pub struct Found {
    pub id: String,
    pub name: String,
    pub group: Option<String>,
    pub color: Option<String>,
    pub excerpt: String,
}

// What keeping a working copy came to. `Moved` says the library holds a text
// the copy was not taken from, and that nothing was changed.
#[derive(Debug, Serialize)]
#[serde(tag = "outcome", rename_all = "lowercase")]
pub enum Kept {
    Done { item: Item },
    Moved { item: Item },
}

const ITEM: &str = "SELECT id, name, content, group_name, color, revision FROM items";

impl Store {
    // The kept texts, the most recently used or made first. With a query,
    // those that hold every word of it in their name, group or text, and the
    // ones it names before the ones that only contain it.
    pub fn find_items(&self, query: &str, limit: usize) -> Result<Vec<Found>> {
        let words: Vec<String> = query.split_whitespace().map(fold).collect();
        let connection = self.connection();
        let mut statement = connection.prepare(
            "SELECT i.id, i.name, i.content, i.group_name, i.color FROM items i
             LEFT JOIN item_use u ON u.item_id = i.id
             WHERE i.removed_at IS NULL
             ORDER BY coalesce(u.used_at, i.created_at) DESC, i.id DESC",
        )?;
        let mut rows = statement.query([])?;
        let mut named = Vec::new();
        let mut holding = Vec::new();
        while let Some(row) = rows.next()? {
            let name: String = row.get(1)?;
            let content: String = row.get(2)?;
            let group: Option<String> = row.get(3)?;
            let label = fold(&format!("{name}\n{}", group.as_deref().unwrap_or_default()));
            let missing = words.iter().find(|word| !label.contains(word.as_str()));
            let (list, excerpt) = match missing {
                None => (&mut named, first_line(&content)),
                Some(word) => {
                    let text = fold(&content);
                    let all = words
                        .iter()
                        .all(|word| label.contains(word.as_str()) || text.contains(word.as_str()));
                    if !all {
                        continue;
                    }
                    let line = excerpt(&content, word).unwrap_or_else(|| first_line(&content));
                    (&mut holding, line)
                }
            };
            list.push(Found {
                id: row.get(0)?,
                name,
                group,
                color: row.get(4)?,
                excerpt,
            });
        }
        named.append(&mut holding);
        named.truncate(limit);
        Ok(named)
    }

    pub fn item(&self, id: &str) -> Result<Option<Item>> {
        read_item(&self.connection(), id)
    }

    // Keeps a text under a name. With a buffer, that buffer becomes a working
    // copy of the new item.
    pub fn keep_new(
        &self,
        name: &str,
        content: &str,
        group: Option<&str>,
        buffer: Option<&str>,
    ) -> Result<Item> {
        let item = Item {
            id: Uuid::now_v7().to_string(),
            name: tidy(name).ok_or(Error::NoName)?,
            content: content.to_owned(),
            group: group.and_then(tidy),
            color: None,
            revision: 1,
        };
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        transaction.execute(
            "INSERT INTO items (id, name, content, group_name, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
            params![item.id, item.name, item.content, item.group, now_ms()],
        )?;
        if let Some(buffer) = buffer {
            transaction.execute(
                "UPDATE buffers SET item_id = ?2, item_revision = 1 WHERE id = ?1",
                [buffer, &item.id],
            )?;
        }
        transaction.commit()?;
        Ok(item)
    }

    // Puts a working copy's text in the place of the kept one, if the copy was
    // taken from what the library holds now. The text it replaces stays in
    // `item_versions`.
    pub fn keep(&self, id: &str, content: &str, base: i64, buffer: Option<&str>) -> Result<Kept> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let mut item =
            read_item(&transaction, id)?.ok_or_else(|| Error::NoSuchItem(id.to_owned()))?;
        if item.revision != base {
            return Ok(Kept::Moved { item });
        }
        if item.content != content {
            let now = now_ms();
            transaction.execute(
                "INSERT INTO item_versions (item_id, revision, name, content, replaced_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, item.revision, item.name, item.content, now],
            )?;
            transaction.execute(
                "UPDATE items SET content = ?2, revision = revision + 1, updated_at = ?3
                 WHERE id = ?1",
                params![id, content, now],
            )?;
            item.content = content.to_owned();
            item.revision += 1;
        }
        if let Some(buffer) = buffer {
            transaction.execute(
                "UPDATE buffers SET item_revision = ?3 WHERE id = ?1 AND item_id = ?2",
                params![buffer, id, item.revision],
            )?;
        }
        transaction.commit()?;
        Ok(Kept::Done { item })
    }

    // The name, group and colour. These are not a new text, so the revision stays.
    pub fn describe_item(
        &self,
        id: &str,
        name: &str,
        group: Option<&str>,
        color: Option<&str>,
    ) -> Result<Item> {
        let name = tidy(name).ok_or(Error::NoName)?;
        let connection = self.connection();
        connection.execute(
            "UPDATE items SET name = ?2, group_name = ?3, color = ?4, updated_at = ?5
             WHERE id = ?1 AND removed_at IS NULL",
            params![
                id,
                name,
                group.and_then(tidy),
                color.and_then(tidy),
                now_ms()
            ],
        )?;
        read_item(&connection, id)?.ok_or_else(|| Error::NoSuchItem(id.to_owned()))
    }

    // Takes an item out of the library. Its row and its earlier texts stay,
    // and its working copies become ordinary tabs with their text.
    pub fn remove_item(&self, id: &str) -> Result<()> {
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let now = now_ms();
        let removed = transaction.execute(
            "UPDATE items SET removed_at = ?2, updated_at = ?2
             WHERE id = ?1 AND removed_at IS NULL",
            params![id, now],
        )?;
        if removed == 0 {
            return Err(Error::NoSuchItem(id.to_owned()));
        }
        transaction.execute(
            "UPDATE buffers SET item_id = NULL, item_revision = NULL WHERE item_id = ?1",
            [id],
        )?;
        transaction.execute("DELETE FROM item_use WHERE item_id = ?1", [id])?;
        transaction.commit()?;
        Ok(())
    }

    // The working copy of an item that is already open, or a new one as the last tab.
    pub fn open_item(&self, id: &str) -> Result<Buffer> {
        let connection = self.connection();
        let open = connection
            .query_row(
                &format!(
                    "{BUFFER} WHERE b.item_id = ?1 AND b.deleted_at IS NULL
                     ORDER BY b.position LIMIT 1"
                ),
                [id],
                read_buffer,
            )
            .optional()?;
        if let Some(buffer) = open {
            return Ok(buffer);
        }
        let item = read_item(&connection, id)?.ok_or_else(|| Error::NoSuchItem(id.to_owned()))?;
        let buffer = Buffer {
            id: Uuid::now_v7().to_string(),
            content: item.content.clone(),
            position: open_count(&connection)?,
            view: None,
            link: None,
        };
        connection.execute(
            "INSERT INTO buffers
                 (id, content, position, created_at, updated_at, item_id, item_revision)
             VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6)",
            params![
                buffer.id,
                buffer.content,
                buffer.position,
                now_ms(),
                item.id,
                item.revision
            ],
        )?;
        let revision = item.revision;
        Ok(Buffer {
            link: Some(Link { item, revision }),
            ..buffer
        })
    }

    // A working copy that holds the library's text again counts as taken from it.
    pub fn rebase_copy(&self, buffer: &str, revision: i64) -> Result<()> {
        self.connection().execute(
            "UPDATE buffers SET item_revision = ?2 WHERE id = ?1 AND item_id IS NOT NULL",
            params![buffer, revision],
        )?;
        Ok(())
    }

    // An item was inserted, copied or opened. Lists put it first from now on:
    // the time is strictly later than any other use or making, even within
    // one millisecond.
    pub fn use_item(&self, id: &str) -> Result<()> {
        self.connection().execute(
            "INSERT INTO item_use (item_id, used_at, uses) VALUES (
                 ?1,
                 max(
                     ?2,
                     (SELECT coalesce(max(used_at), 0) + 1 FROM item_use),
                     (SELECT coalesce(max(created_at), 0) + 1 FROM items)
                 ),
                 1
             )
             ON CONFLICT (item_id) DO UPDATE SET used_at = excluded.used_at, uses = uses + 1",
            params![id, now_ms()],
        )?;
        Ok(())
    }

    pub fn item_groups(&self) -> Result<Vec<String>> {
        let connection = self.connection();
        let mut statement = connection.prepare(
            "SELECT DISTINCT group_name FROM items
             WHERE removed_at IS NULL AND group_name IS NOT NULL
             ORDER BY group_name COLLATE NOCASE",
        )?;
        let groups = statement
            .query_map([], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(groups)
    }
}

fn read_item(connection: &Connection, id: &str) -> Result<Option<Item>> {
    Ok(connection
        .query_row(
            &format!("{ITEM} WHERE id = ?1 AND removed_at IS NULL"),
            [id],
            |row| {
                Ok(Item {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    content: row.get(2)?,
                    group: row.get(3)?,
                    color: row.get(4)?,
                    revision: row.get(5)?,
                })
            },
        )
        .optional()?)
}

// A name or label on one line with single spaces, or nothing if it is blank.
pub(crate) fn tidy(text: &str) -> Option<String> {
    let tidied = text.split_whitespace().collect::<Vec<_>>().join(" ");
    (!tidied.is_empty()).then_some(tidied)
}

// The first line with text, cut to fit a row.
fn first_line(content: &str) -> String {
    let line = content
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or_default();
    if line.chars().count() <= EXCERPT_CHARS {
        return line.to_owned();
    }
    let mut cut: String = line.chars().take(EXCERPT_CHARS).collect();
    cut.push('…');
    cut
}

fn reply<T>(result: Result<T>) -> Reply<T> {
    result.map_err(|error| error.to_string())
}

// The library changed, so sync is asked for a round.
fn changed<T>(app: &AppHandle, result: Result<T>) -> Reply<T> {
    if result.is_ok() {
        crate::sync::engine::poke(app);
    }
    reply(result)
}

#[tauri::command(async)]
pub fn find_items(store: State<'_, Store>, query: String) -> Reply<Vec<Found>> {
    reply(store.find_items(&query, 100))
}

#[tauri::command(async)]
pub fn item(store: State<'_, Store>, id: String) -> Reply<Option<Item>> {
    reply(store.item(&id))
}

#[tauri::command(async)]
pub fn keep_new(
    app: AppHandle,
    store: State<'_, Store>,
    name: String,
    content: String,
    group: Option<String>,
    buffer: Option<String>,
) -> Reply<Item> {
    changed(
        &app,
        store.keep_new(&name, &content, group.as_deref(), buffer.as_deref()),
    )
}

#[tauri::command(async)]
pub fn keep(
    app: AppHandle,
    store: State<'_, Store>,
    id: String,
    content: String,
    base: i64,
    buffer: Option<String>,
) -> Reply<Kept> {
    changed(&app, store.keep(&id, &content, base, buffer.as_deref()))
}

#[tauri::command(async)]
pub fn describe_item(
    app: AppHandle,
    store: State<'_, Store>,
    id: String,
    name: String,
    group: Option<String>,
    color: Option<String>,
) -> Reply<Item> {
    changed(
        &app,
        store.describe_item(&id, &name, group.as_deref(), color.as_deref()),
    )
}

#[tauri::command(async)]
pub fn remove_item(app: AppHandle, store: State<'_, Store>, id: String) -> Reply<()> {
    changed(&app, store.remove_item(&id))
}

#[tauri::command(async)]
pub fn open_item(store: State<'_, Store>, id: String) -> Reply<Buffer> {
    reply(store.open_item(&id))
}

#[tauri::command(async)]
pub fn rebase_copy(store: State<'_, Store>, buffer: String, revision: i64) -> Reply<()> {
    reply(store.rebase_copy(&buffer, revision))
}

#[tauri::command(async)]
pub fn use_item(store: State<'_, Store>, id: String) -> Reply<()> {
    reply(store.use_item(&id))
}

#[tauri::command(async)]
pub fn item_groups(store: State<'_, Store>) -> Reply<Vec<String>> {
    reply(store.item_groups())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory() -> Store {
        Store::with(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn names(store: &Store, query: &str) -> Vec<String> {
        store
            .find_items(query, 100)
            .unwrap()
            .into_iter()
            .map(|found| found.name)
            .collect()
    }

    fn keep(store: &Store, name: &str, content: &str) -> Item {
        store.keep_new(name, content, None, None).unwrap()
    }

    fn tab(store: &Store, text: &str) -> String {
        let buffer = store.create_buffer().unwrap();
        store.save_buffer(&buffer.id, text).unwrap();
        buffer.id
    }

    fn open_ids(store: &Store) -> Vec<String> {
        store
            .open_buffers()
            .unwrap()
            .into_iter()
            .map(|buffer| buffer.id)
            .collect()
    }

    fn versions(store: &Store, id: &str) -> Vec<(i64, String)> {
        let connection = store.connection();
        let mut statement = connection
            .prepare(
                "SELECT revision, content FROM item_versions WHERE item_id = ?1 ORDER BY revision",
            )
            .unwrap();
        statement
            .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    #[test]
    fn a_kept_text_is_found_with_its_name_tidied_and_its_first_line() {
        let store = memory();
        let item = store
            .keep_new(
                "  Review \n request ",
                "\n\n  Review the change.\nMore",
                Some(" "),
                None,
            )
            .unwrap();

        assert_eq!((item.name.as_str(), item.revision), ("Review request", 1));
        assert_eq!(item.group, None);
        let found = store.find_items("", 100).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].excerpt, "Review the change.");
        assert_eq!(store.item(&item.id).unwrap(), Some(item));
    }

    #[test]
    fn a_kept_text_needs_a_name() {
        let store = memory();

        assert!(matches!(
            store.keep_new(" \n", "text", None, None),
            Err(Error::NoName)
        ));
        assert!(names(&store, "").is_empty());
    }

    #[test]
    fn every_word_must_be_found_and_names_come_before_texts() {
        let store = memory();
        keep(
            &store,
            "Conventions",
            "Small commits. Mac and Windows alike.",
        );
        store
            .keep_new(
                "Environment: this Mac",
                "zsh on macOS",
                Some("Blocks"),
                None,
            )
            .unwrap();
        keep(&store, "Handoff", "nothing of the kind");

        assert_eq!(
            names(&store, "mac"),
            ["Environment: this Mac", "Conventions"]
        );
        assert_eq!(names(&store, "env MAC"), ["Environment: this Mac"]);
        assert_eq!(names(&store, "blocks zsh"), ["Environment: this Mac"]);
        assert!(names(&store, "mac linux").is_empty());

        let found = store.find_items("windows", 100).unwrap();
        assert_eq!(found[0].excerpt, "Small commits. Mac and Windows alike.");
    }

    #[test]
    fn search_takes_the_turkish_i_as_one_letter() {
        let store = memory();
        keep(&store, "İstanbul notu", "ISPARTA");

        assert_eq!(names(&store, "istanbul"), ["İstanbul notu"]);
        assert_eq!(names(&store, "ısparta"), ["İstanbul notu"]);
    }

    #[test]
    fn the_item_used_last_comes_first() {
        let store = memory();
        let first = keep(&store, "first", "1");
        keep(&store, "second", "2");
        keep(&store, "third", "3");
        assert_eq!(names(&store, ""), ["third", "second", "first"]);

        store.use_item(&first.id).unwrap();

        assert_eq!(names(&store, ""), ["first", "third", "second"]);
        assert_eq!(store.find_items("", 2).unwrap().len(), 2);
    }

    #[test]
    fn keeping_a_tab_makes_it_a_working_copy_that_survives_a_relaunch() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("spektrum.db");
        let (tab_id, item) = {
            let store = Store::open(&path).unwrap();
            let tab_id = tab(&store, "kept text");
            let item = store
                .keep_new("Name", "kept text", Some("Group"), Some(&tab_id))
                .unwrap();
            (tab_id, item)
        };

        let store = Store::open(&path).unwrap();
        let buffers = store.open_buffers().unwrap();
        let copy = buffers.iter().find(|buffer| buffer.id == tab_id).unwrap();
        let link = copy.link.as_ref().unwrap();

        assert_eq!((&link.item, link.revision), (&item, 1));
        assert!(
            buffers
                .iter()
                .filter(|buffer| buffer.link.is_some())
                .count()
                == 1
        );
    }

    #[test]
    fn keeping_replaces_the_text_and_holds_on_to_the_one_before() {
        let store = memory();
        let item = keep(&store, "Name", "one");

        let Kept::Done { item: second } = store.keep(&item.id, "two", 1, None).unwrap() else {
            panic!("the first keep was refused");
        };
        let Kept::Done { item: same } = store.keep(&item.id, "two", 2, None).unwrap() else {
            panic!("keeping the same text was refused");
        };

        assert_eq!((second.content.as_str(), second.revision), ("two", 2));
        assert_eq!(same.revision, 2);
        assert_eq!(versions(&store, &item.id), [(1, "one".to_owned())]);
    }

    #[test]
    fn a_copy_taken_from_an_earlier_text_does_not_replace_a_later_one() {
        let store = memory();
        let item = keep(&store, "Name", "one");
        store.keep(&item.id, "two", 1, None).unwrap();

        let kept = store.keep(&item.id, "from the old copy", 1, None).unwrap();

        assert!(
            matches!(kept, Kept::Moved { item } if item.content == "two" && item.revision == 2)
        );
        assert_eq!(store.item(&item.id).unwrap().unwrap().content, "two");
        assert_eq!(versions(&store, &item.id).len(), 1);
    }

    #[test]
    fn keeping_from_a_working_copy_moves_its_base_along() {
        let store = memory();
        let item = keep(&store, "Name", "one");
        let copy = store.open_item(&item.id).unwrap();

        store.keep(&item.id, "two", 1, Some(&copy.id)).unwrap();

        let reread = store.open_item(&item.id).unwrap();
        let link = reread.link.unwrap();
        assert_eq!((link.revision, link.item.revision), (2, 2));
    }

    #[test]
    fn opening_an_item_makes_one_working_copy_as_the_last_tab() {
        let store = memory();
        let item = keep(&store, "Name", "text");
        let first = tab(&store, "a tab");

        let copy = store.open_item(&item.id).unwrap();
        let again = store.open_item(&item.id).unwrap();

        assert_eq!((copy.content.as_str(), copy.position), ("text", 1));
        assert_eq!(copy.link.as_ref().unwrap().item, item);
        assert_eq!(again.id, copy.id);
        assert_eq!(open_ids(&store), [first, copy.id]);
        assert!(matches!(
            store.open_item("missing"),
            Err(Error::NoSuchItem(_))
        ));
    }

    #[test]
    fn closing_an_untouched_working_copy_leaves_nothing_behind() {
        let store = memory();
        let item = keep(&store, "Name", "text");
        let copy = store.open_item(&item.id).unwrap();

        store.close_buffer(&copy.id).unwrap();

        assert!(store.reopen_buffer(None).unwrap().is_none());
        assert_eq!(store.item(&item.id).unwrap(), Some(item));
    }

    #[test]
    fn closing_an_edited_working_copy_keeps_its_text_and_its_tie() {
        let store = memory();
        let item = keep(&store, "Name", "text");
        let copy = store.open_item(&item.id).unwrap();
        store.save_buffer(&copy.id, "text, edited").unwrap();

        store.close_buffer(&copy.id).unwrap();
        let reopened = store.reopen_buffer(None).unwrap().unwrap();

        assert_eq!(reopened.content, "text, edited");
        assert_eq!(reopened.link.unwrap().item, item);
        assert_eq!(store.item(&item.id).unwrap().unwrap().content, "text");
    }

    #[test]
    fn typing_in_a_working_copy_never_changes_the_item() {
        let store = memory();
        let item = keep(&store, "Name", "text");
        let copy = store.open_item(&item.id).unwrap();

        store.save_buffer(&copy.id, "").unwrap();
        store.close_buffer(&copy.id).unwrap();

        assert_eq!(store.item(&item.id).unwrap(), Some(item));
    }

    #[test]
    fn describing_changes_the_labels_and_not_the_revision() {
        let store = memory();
        let item = keep(&store, "Name", "text");

        let described = store
            .describe_item(&item.id, " New  name ", Some("Blocks"), Some("blue"))
            .unwrap();

        assert_eq!(described.name, "New name");
        assert_eq!(described.group.as_deref(), Some("Blocks"));
        assert_eq!(described.color.as_deref(), Some("blue"));
        assert_eq!(described.revision, 1);
        assert!(matches!(
            store.describe_item(&item.id, " ", None, None),
            Err(Error::NoName)
        ));
        assert_eq!(store.item_groups().unwrap(), ["Blocks"]);
    }

    #[test]
    fn removing_an_item_hides_it_and_leaves_its_copies_as_plain_tabs() {
        let store = memory();
        let item = keep(&store, "Name", "text");
        let copy = store.open_item(&item.id).unwrap();
        store.save_buffer(&copy.id, "text, edited").unwrap();

        store.remove_item(&item.id).unwrap();

        assert!(names(&store, "").is_empty());
        assert_eq!(store.item(&item.id).unwrap(), None);
        let buffers = store.open_buffers().unwrap();
        let tab = buffers.iter().find(|buffer| buffer.id == copy.id).unwrap();
        assert_eq!(tab.content, "text, edited");
        assert!(tab.link.is_none());
        assert!(matches!(
            store.remove_item(&item.id),
            Err(Error::NoSuchItem(_))
        ));
        assert!(matches!(
            store.keep(&item.id, "late", 1, None),
            Err(Error::NoSuchItem(_))
        ));
        let kept: String = store
            .connection()
            .query_row(
                "SELECT content FROM items WHERE id = ?1",
                [&item.id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(kept, "text");
    }

    #[test]
    fn a_copy_that_holds_the_library_text_again_can_take_its_revision() {
        let store = memory();
        let item = keep(&store, "Name", "one");
        let copy = store.open_item(&item.id).unwrap();
        store.keep(&item.id, "two", 1, None).unwrap();

        store.rebase_copy(&copy.id, 2).unwrap();

        assert_eq!(store.open_item(&item.id).unwrap().link.unwrap().revision, 2);
    }
}
