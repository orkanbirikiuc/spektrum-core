// The tasks and the owner's views of them. A change names only the members it
// sets, so two hands on one task, the owner's and later an agent's, undo each
// other's work only where both touched the same thing. Everything a task can
// do is a method of the store, apart from the commands, so that something
// other than the window can call it.

use std::collections::HashMap;

use rusqlite::Connection;
use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::{
    library::tidy,
    rank,
    records::{self, Members},
    store::{Error, Reply, Result, Store, now_ms},
};

pub const TASKS: &str = "tasks";
pub const VIEWS: &str = "task_views";
pub const COMMENTS: &str = "task_comments";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub note: String,
    pub tags: Vec<String>,
    // Whose it is to do, and who made it. None is the owner.
    pub who: Option<String>,
    pub by: Option<String>,
    pub state: String,
    pub day: Option<String>,
    pub rank: String,
    pub created_at: i64,
    pub done_at: Option<i64>,
    // What was said about it, the oldest first.
    pub comments: Vec<Comment>,
}

// Added and never edited, so that two hands never write one text.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Comment {
    pub id: String,
    // None is the owner.
    pub by: Option<String>,
    pub text: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct View {
    pub id: String,
    pub name: String,
    pub query: String,
    pub rank: String,
}

fn text(members: &Members, key: &str) -> Option<String> {
    members.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn rank_of(members: &Members) -> String {
    text(members, "rank")
        .filter(|rank| rank::valid(rank))
        .unwrap_or_else(|| {
            rank::at(
                members
                    .get("created_at")
                    .and_then(Value::as_i64)
                    .unwrap_or(0),
            )
        })
}

impl Task {
    fn from(id: String, members: &Members, comments: Vec<Comment>) -> Self {
        let number = |key: &str| members.get(key).and_then(Value::as_i64);
        Self {
            id,
            title: text(members, "title").unwrap_or_default(),
            note: text(members, "note").unwrap_or_default(),
            tags: members
                .get("tags")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|tag| tag.as_str().map(str::to_owned))
                .collect(),
            who: text(members, "who"),
            by: text(members, "by"),
            state: text(members, "state").unwrap_or_else(|| "open".to_owned()),
            day: text(members, "day"),
            rank: rank_of(members),
            created_at: number("created_at").unwrap_or(0),
            done_at: number("done_at"),
            comments,
        }
    }
}

// Whether every member this build knows is of its type. Others may be anything.
pub fn is_task(members: &Members) -> bool {
    members.get("title").is_some_and(Value::is_string)
        && members.iter().all(|(key, value)| match key.as_str() {
            "note" | "who" | "by" | "state" | "day" | "rank" => {
                value.is_null() || value.is_string()
            }
            "tags" => {
                value.is_null()
                    || value
                        .as_array()
                        .is_some_and(|tags| tags.iter().all(Value::is_string))
            }
            "created_at" | "done_at" => value.is_null() || value.is_i64(),
            _ => true,
        })
}

pub fn is_comment(members: &Members) -> bool {
    members.get("task").is_some_and(Value::is_string)
        && members.get("text").is_some_and(Value::is_string)
}

pub fn is_view(members: &Members) -> bool {
    members.get("name").is_some_and(Value::is_string)
        && members.get("query").is_some_and(Value::is_string)
}

// Sets what `change` names. Being done is dated as it happens, unless the
// change brings the date with it, as undoing does.
fn set(members: &mut Members, change: &Members, now: i64) -> Result<()> {
    let state = members.get("state").cloned();
    for (key, value) in change {
        let value = match key.as_str() {
            "title" => json!(value.as_str().and_then(tidy).ok_or(Error::NoTitle)?),
            "note" | "tags" | "who" | "by" | "state" | "day" | "rank" | "done_at" => value.clone(),
            _ => return Err(Error::Unfit(key.clone())),
        };
        members.insert(key.clone(), value);
    }
    if !change.contains_key("done_at") && members.get("state") != state.as_ref() {
        let done = members.get("state").and_then(Value::as_str) == Some("done");
        members.insert(
            "done_at".to_owned(),
            if done { json!(now) } else { Value::Null },
        );
    }
    if !is_task(members) {
        return Err(Error::Unfit("a value of another type".to_owned()));
    }
    Ok(())
}

// Every comment, by the task it is of.
fn comments(connection: &Connection) -> Result<HashMap<String, Vec<Comment>>> {
    let mut by_task: HashMap<String, Vec<Comment>> = HashMap::new();
    for (id, members) in records::list(connection, COMMENTS)? {
        let created_at = members.get("created_at").and_then(Value::as_i64);
        let task = text(&members, "task").unwrap_or_default();
        by_task.entry(task).or_default().push(Comment {
            id,
            by: text(&members, "by"),
            text: text(&members, "text").unwrap_or_default(),
            created_at: created_at.unwrap_or(0),
        });
    }
    for comments in by_task.values_mut() {
        comments.sort_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)));
    }
    Ok(by_task)
}

fn read(connection: &Connection, id: &str) -> Result<Task> {
    let members =
        records::read(connection, TASKS, id)?.ok_or_else(|| Error::NoSuchTask(id.to_owned()))?;
    let comments = comments(connection)?.remove(id).unwrap_or_default();
    Ok(Task::from(id.to_owned(), &members, comments))
}

fn ordered(connection: &Connection) -> Result<Vec<Task>> {
    let mut comments = comments(connection)?;
    let mut tasks: Vec<_> = records::list(connection, TASKS)?
        .into_iter()
        .map(|(id, members)| {
            let comments = comments.remove(&id).unwrap_or_default();
            Task::from(id, &members, comments)
        })
        .collect();
    tasks.sort_by(|a, b| (&a.rank, &a.id).cmp(&(&b.rank, &b.id)));
    Ok(tasks)
}

// After everything there is.
fn last_rank<'a>(ranks: impl Iterator<Item = &'a str>, now: i64) -> String {
    let here = rank::at(now);
    match ranks.max() {
        Some(last) if *last >= *here => rank::between(Some(last), None),
        _ => here,
    }
}

impl Store {
    // Every task that was not removed, in the owner's order.
    pub fn tasks(&self) -> Result<Vec<Task>> {
        ordered(&self.connection())
    }

    pub fn add_task(&self, members: &Members) -> Result<Task> {
        let now = now_ms();
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let tasks = ordered(&transaction)?;
        let rank = last_rank(tasks.iter().map(|task| task.rank.as_str()), now);
        let Value::Object(mut task) = json!({
            "title": null, "note": null, "tags": [], "who": null, "by": null,
            "state": "open", "day": null, "rank": rank, "created_at": now, "done_at": null,
        }) else {
            unreachable!("an object was written above")
        };
        set(&mut task, members, now)?;
        if !is_task(&task) {
            return Err(Error::NoTitle);
        }
        let id = Uuid::now_v7().to_string();
        records::write(&transaction, TASKS, &id, &task, now)?;
        transaction.commit()?;
        Ok(Task::from(id, &task, Vec::new()))
    }

    pub fn change_task(&self, id: &str, change: &Members) -> Result<Task> {
        let now = now_ms();
        let mut connection = self.connection();
        let transaction = connection.transaction()?;
        let mut task = records::read(&transaction, TASKS, id)?
            .ok_or_else(|| Error::NoSuchTask(id.to_owned()))?;
        let before = task.clone();
        set(&mut task, change, now)?;
        if task != before {
            records::write(&transaction, TASKS, id, &task, now)?;
        }
        let task = read(&transaction, id)?;
        transaction.commit()?;
        Ok(task)
    }

    // Puts a task right after another one in the order, or right before it.
    pub fn place_task(&self, id: &str, beside: &str, after: bool) -> Result<Task> {
        let rank = {
            let mut tasks = ordered(&self.connection())?;
            tasks.retain(|task| task.id != id);
            let at = tasks
                .iter()
                .position(|task| task.id == beside)
                .ok_or_else(|| Error::NoSuchTask(beside.to_owned()))?;
            let rank = |index: usize| tasks.get(index).map(|task| task.rank.as_str());
            if after {
                rank::between(rank(at), rank(at + 1))
            } else {
                rank::between(at.checked_sub(1).and_then(rank), rank(at))
            }
        };
        let change = Members::from_iter([("rank".to_owned(), json!(rank))]);
        self.change_task(id, &change)
    }

    pub fn remove_task(&self, id: &str) -> Result<()> {
        match records::remove(&self.connection(), TASKS, id, now_ms())? {
            true => Ok(()),
            false => Err(Error::NoSuchTask(id.to_owned())),
        }
    }

    pub fn restore_task(&self, id: &str) -> Result<Task> {
        let connection = self.connection();
        records::restore(&connection, TASKS, id, now_ms())?;
        read(&connection, id)
    }

    pub fn add_comment(&self, task: &str, by: Option<&str>, said: &str) -> Result<Task> {
        let said = said.trim();
        if said.is_empty() {
            return Err(Error::NoComment);
        }
        let now = now_ms();
        let connection = self.connection();
        read(&connection, task)?;
        let Value::Object(comment) =
            json!({ "task": task, "by": by, "text": said, "created_at": now })
        else {
            unreachable!("an object was written above")
        };
        let id = Uuid::now_v7().to_string();
        records::write(&connection, COMMENTS, &id, &comment, now)?;
        read(&connection, task)
    }

    pub fn remove_comment(&self, task: &str, id: &str) -> Result<Task> {
        let connection = self.connection();
        records::remove(&connection, COMMENTS, id, now_ms())?;
        read(&connection, task)
    }

    pub fn task_views(&self) -> Result<Vec<View>> {
        let mut views: Vec<_> = records::list(&self.connection(), VIEWS)?
            .into_iter()
            .map(|(id, members)| View {
                id,
                name: text(&members, "name").unwrap_or_default(),
                query: text(&members, "query").unwrap_or_default(),
                rank: rank_of(&members),
            })
            .collect();
        views.sort_by(|a, b| (&a.rank, &a.id).cmp(&(&b.rank, &b.id)));
        Ok(views)
    }

    // Changes a view, or without an id makes one as the last.
    pub fn save_task_view(&self, id: Option<&str>, name: &str, query: &str) -> Result<View> {
        let name = tidy(name).ok_or(Error::NoViewName)?;
        let query = tidy(query).unwrap_or_default();
        let now = now_ms();
        let views = self.task_views()?;
        let connection = self.connection();
        let known = match id {
            Some(id) => records::read(&connection, VIEWS, id)?,
            None => None,
        };
        let mut members = known.unwrap_or_else(|| {
            let rank = last_rank(views.iter().map(|view| view.rank.as_str()), now);
            Members::from_iter([
                ("rank".to_owned(), json!(rank)),
                ("created_at".to_owned(), json!(now)),
            ])
        });
        members.insert("name".to_owned(), json!(name));
        members.insert("query".to_owned(), json!(query));
        let id = id.map_or_else(|| Uuid::now_v7().to_string(), str::to_owned);
        records::write(&connection, VIEWS, &id, &members, now)?;
        Ok(View {
            id,
            name,
            query,
            rank: rank_of(&members),
        })
    }

    pub fn remove_task_view(&self, id: &str) -> Result<()> {
        records::remove(&self.connection(), VIEWS, id, now_ms())?;
        Ok(())
    }
}

fn reply<T>(result: Result<T>) -> Reply<T> {
    result.map_err(|error| error.to_string())
}

// Something changed, so sync is asked for a round.
fn changed<T>(app: &AppHandle, result: Result<T>) -> Reply<T> {
    if result.is_ok() {
        crate::sync::engine::poke(app);
    }
    reply(result)
}

#[tauri::command(async)]
pub fn tasks(store: State<'_, Store>) -> Reply<Vec<Task>> {
    reply(store.tasks())
}

#[tauri::command(async)]
pub fn add_task(app: AppHandle, store: State<'_, Store>, task: Members) -> Reply<Task> {
    changed(&app, store.add_task(&task))
}

#[tauri::command(async)]
pub fn change_task(
    app: AppHandle,
    store: State<'_, Store>,
    id: String,
    change: Members,
) -> Reply<Task> {
    changed(&app, store.change_task(&id, &change))
}

#[tauri::command(async)]
pub fn place_task(
    app: AppHandle,
    store: State<'_, Store>,
    id: String,
    beside: String,
    after: bool,
) -> Reply<Task> {
    changed(&app, store.place_task(&id, &beside, after))
}

#[tauri::command(async)]
pub fn remove_task(app: AppHandle, store: State<'_, Store>, id: String) -> Reply<()> {
    changed(&app, store.remove_task(&id))
}

#[tauri::command(async)]
pub fn restore_task(app: AppHandle, store: State<'_, Store>, id: String) -> Reply<Task> {
    changed(&app, store.restore_task(&id))
}

#[tauri::command(async)]
pub fn task_views(store: State<'_, Store>) -> Reply<Vec<View>> {
    reply(store.task_views())
}

#[tauri::command(async)]
pub fn save_task_view(
    app: AppHandle,
    store: State<'_, Store>,
    id: Option<String>,
    name: String,
    query: String,
) -> Reply<View> {
    changed(&app, store.save_task_view(id.as_deref(), &name, &query))
}

#[tauri::command(async)]
pub fn remove_task_view(app: AppHandle, store: State<'_, Store>, id: String) -> Reply<()> {
    changed(&app, store.remove_task_view(&id))
}

#[tauri::command(async)]
pub fn add_task_comment(
    app: AppHandle,
    store: State<'_, Store>,
    task: String,
    text: String,
) -> Reply<Task> {
    changed(&app, store.add_comment(&task, None, &text))
}

#[tauri::command(async)]
pub fn remove_task_comment(
    app: AppHandle,
    store: State<'_, Store>,
    task: String,
    id: String,
) -> Reply<Task> {
    changed(&app, store.remove_comment(&task, &id))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory() -> Store {
        Store::with(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn members(value: Value) -> Members {
        value.as_object().unwrap().clone()
    }

    fn add(store: &Store, title: &str) -> String {
        store
            .add_task(&members(json!({ "title": title })))
            .unwrap()
            .id
    }

    fn titles(store: &Store) -> Vec<String> {
        store
            .tasks()
            .unwrap()
            .into_iter()
            .map(|task| task.title)
            .collect()
    }

    #[test]
    fn a_task_is_added_last_with_what_it_was_given() {
        let store = memory();
        for title in ["one", "two", "three"] {
            add(&store, title);
        }
        let task = store
            .add_task(&members(json!({
                "title": "  fix \n the login ", "note": "steps", "tags": ["work"],
                "who": "claude", "day": "2026-12-22",
            })))
            .unwrap();

        assert_eq!(titles(&store), ["one", "two", "three", "fix the login"]);
        assert_eq!(store.tasks().unwrap()[3], task);
        assert_eq!(
            (
                task.state.as_str(),
                task.tags,
                task.who.as_deref(),
                task.note
            ),
            (
                "open",
                vec!["work".to_owned()],
                Some("claude"),
                "steps".into()
            )
        );
    }

    #[test]
    fn a_change_sets_only_what_it_names_and_dates_being_done() {
        let store = memory();
        let id = add(&store, "title");

        let done = store
            .change_task(&id, &members(json!({ "state": "done" })))
            .unwrap();
        assert!(done.done_at.is_some());
        assert_eq!(done.title, "title");
        let undone = store
            .change_task(&id, &members(json!({ "state": "doing", "note": "n" })))
            .unwrap();
        assert_eq!((undone.done_at, undone.note.as_str()), (None, "n"));
        let dated = store
            .change_task(&id, &members(json!({ "state": "done", "done_at": 5 })))
            .unwrap();
        assert_eq!(dated.done_at, Some(5));
    }

    #[test]
    fn what_a_task_cannot_hold_is_refused_and_changes_nothing() {
        let store = memory();
        let id = add(&store, "title");
        for change in [
            json!({ "title": "  " }),
            json!({ "tags": "work" }),
            json!({ "state": 1 }),
            json!({ "id": "other" }),
        ] {
            assert!(store.change_task(&id, &members(change)).is_err());
        }
        assert!(store.add_task(&members(json!({ "note": "n" }))).is_err());
        assert!(store.change_task("none", &Members::new()).is_err());
        assert_eq!(titles(&store), ["title"]);
    }

    #[test]
    fn a_task_is_placed_beside_another() {
        let store = memory();
        let ids: Vec<_> = ["a", "b", "c", "d"].map(|title| add(&store, title)).into();

        store.place_task(&ids[3], &ids[0], false).unwrap();
        assert_eq!(titles(&store), ["d", "a", "b", "c"]);
        store.place_task(&ids[0], &ids[1], true).unwrap();
        assert_eq!(titles(&store), ["d", "b", "a", "c"]);
        store.place_task(&ids[1], &ids[2], true).unwrap();
        assert_eq!(titles(&store), ["d", "a", "c", "b"]);
        add(&store, "e");
        assert_eq!(titles(&store), ["d", "a", "c", "b", "e"]);
    }

    #[test]
    fn a_removed_task_comes_back_as_it_was() {
        let store = memory();
        let (first, _) = (add(&store, "first"), add(&store, "second"));
        store.remove_task(&first).unwrap();
        assert_eq!(titles(&store), ["second"]);
        assert!(store.remove_task(&first).is_err());

        store.restore_task(&first).unwrap();
        assert_eq!(titles(&store), ["first", "second"]);
    }

    #[test]
    fn views_are_made_changed_and_removed() {
        let store = memory();
        let work = store.save_task_view(None, "Work", "#work").unwrap();
        store.save_task_view(None, "Home", "-#work").unwrap();
        store
            .save_task_view(Some(&work.id), " Day  job ", "#work @me")
            .unwrap();

        let names = |store: &Store| -> Vec<_> {
            let views = store.task_views().unwrap();
            views
                .into_iter()
                .map(|view| (view.name, view.query))
                .collect()
        };
        assert_eq!(
            names(&store),
            [
                ("Day job".to_owned(), "#work @me".to_owned()),
                ("Home".to_owned(), "-#work".to_owned())
            ]
        );
        store.remove_task_view(&work.id).unwrap();
        assert_eq!(names(&store).len(), 1);
        assert!(store.save_task_view(None, " ", "#x").is_err());
    }
}
