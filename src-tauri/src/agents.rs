// Agents on the owner's tasks. `spektrum mcp --as <name>` is this program as a
// server of the Model Context Protocol: an agent on this machine starts it and
// speaks to it over its standard streams. It works on the same database as the
// app, which may be running or not, through the same methods of the store.
//
// An agent can read the tasks, add one, change what a task's row says and
// comment. It cannot remove a task, rewrite the owner's note, or reach the
// tabs and the library.

use std::{
    path::{Path, PathBuf},
    sync::Arc,
    thread,
    time::Duration,
};

use rmcp::{
    ErrorData, ServerHandler, ServiceExt,
    model::{
        CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
        ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
        ToolAnnotations,
    },
    service::{RequestContext, RoleServer},
};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};

use crate::{
    records::Members,
    store::{Store, fold},
    sync::engine,
    tasks::Task,
};

// The name an agent goes by when it is not given one.
const NAME: &str = "claude";
// What an agent calls the owner, who is null in the store.
const OWNER: &str = "owner";
const LISTED: usize = 100;
// How often the app looks whether an agent changed something.
const WATCH: Duration = Duration::from_secs(2);

type Said<T> = Result<T, String>;

// Runs the server when the program was started as one, and says whether it was.
pub fn serve_if_asked(identifier: &str) -> bool {
    let mut arguments = std::env::args().skip(1);
    if arguments.next().as_deref() != Some("mcp") {
        return false;
    }
    if let Err(error) = start(arguments, identifier) {
        eprintln!("spektrum mcp: {error}");
        std::process::exit(1);
    }
    true
}

fn start(mut arguments: impl Iterator<Item = String>, identifier: &str) -> Said<()> {
    let mut name = NAME.to_owned();
    while let Some(argument) = arguments.next() {
        match argument.as_str() {
            "--as" => name = word(&arguments.next().unwrap_or_default(), '@')?,
            other => {
                return Err(format!(
                    "{other} is not known. Usage: spektrum mcp --as <name>"
                ));
            }
        }
    }
    // A build for development must never open the owner's real data.
    if cfg!(debug_assertions) && !identifier.ends_with(".dev") {
        return Err("this build has no data of its own. Build it with npm run app:dev".into());
    }
    let path = dirs::data_dir()
        .ok_or("the data folder was not found")?
        .join(identifier)
        .join("spektrum.db");
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| error.to_string())?;
    runtime.block_on(async {
        let running = Agent { path, name }
            .serve(rmcp::transport::stdio())
            .await
            .map_err(|error| error.to_string())?;
        running.waiting().await.map_err(|error| error.to_string())?;
        // The read of the closed streams must not hold the process.
        std::process::exit(0)
    })
}

// The command an agent's configuration names, for this installation.
#[tauri::command]
pub fn agent_command() -> crate::store::Reply<String> {
    std::env::current_exe()
        .map(|path| path.display().to_string())
        .map_err(|error| error.to_string())
}

// Tells the page and sync when another process changed the database.
pub fn watch(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        let mut seen = app.state::<Store>().data_version().ok();
        loop {
            thread::sleep(WATCH);
            let now = app.state::<Store>().data_version().ok();
            if now != seen {
                seen = now;
                let _ = app.emit(engine::TASKS_CHANGED, ());
                engine::poke(&app);
            }
        }
    });
}

struct Agent {
    path: PathBuf,
    name: String,
}

impl ServerHandler for Agent {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("spektrum", env!("CARGO_PKG_VERSION")))
            .with_instructions(format!(
                "The task list the owner of this computer shares with you. You are \"{0}\" here: \
                 tasks with who \"{0}\" are yours to do, and those with who \"{OWNER}\" are the \
                 owner's. The list is in the owner's order, the first being the most important. \
                 When you begin a task set its state to doing. When it is finished set it to done \
                 and say in a comment what came of it. Leave the owner's own tasks as they are \
                 unless you are asked to change them. If you need an answer, comment on the task \
                 and set who to \"{OWNER}\".",
                self.name
            ))
    }

    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(tools()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let arguments = request.arguments.unwrap_or_default();
        // What went wrong goes to the agent as the tool's answer, to act on.
        Ok(
            match call(&self.path, &self.name, &request.name, &arguments) {
                Ok(answer) => CallToolResult::success(vec![ContentBlock::text(answer.to_string())]),
                Err(error) => CallToolResult::error(vec![ContentBlock::text(error)]),
            }
            .into(),
        )
    }
}

fn tools() -> Vec<Tool> {
    let tags = json!({ "type": "array", "items": { "type": "string" }, "description": "Kinds of work, such as \"work\", without the #." });
    let who = json!({ "type": "string", "description": "Whose task it is: an agent's name, or \"owner\"." });
    let day = json!({ "type": "string", "description": "The day it is meant for, as 2026-12-30." });
    let id = json!({ "type": "string" });
    let state = json!({ "type": "string", "enum": ["open", "doing", "done"] });
    let tool =
        |name: &'static str, description: &'static str, required: Value, properties: Value| {
            let schema = json!({
                "type": "object", "properties": properties, "required": required,
                "additionalProperties": false,
            });
            Tool::new(
                name,
                description,
                Arc::new(schema.as_object().cloned().unwrap_or_default()),
            )
        };
    let reads = || ToolAnnotations::new().read_only(true).open_world(false);
    let writes = || {
        ToolAnnotations::new()
            .read_only(false)
            .destructive(false)
            .open_world(false)
    };
    vec![
        tool(
            "list_tasks",
            "Tasks in the owner's order, without their notes. Those that are done are left out unless state asks for them. Every filter given must hold.",
            json!([]),
            json!({
                "who": who, "tags": tags, "state": state,
                "until": { "type": "string", "description": "Only tasks meant for this day or before it, as 2026-12-30." },
                "text": { "type": "string", "description": "Only tasks whose title or note holds this." },
            }),
        )
        .with_annotations(reads()),
        tool(
            "get_task",
            "One task whole, with its note and its comments.",
            json!(["id"]),
            json!({ "id": id }),
        )
        .with_annotations(reads()),
        tool(
            "add_task",
            "Adds a task at the end of the list. Without who it is the owner's to do.",
            json!(["title"]),
            json!({
                "title": { "type": "string", "description": "One line." },
                "note": { "type": "string", "description": "Whatever is needed to do it." },
                "tags": tags, "who": who, "day": day,
            }),
        )
        .with_annotations(writes()),
        tool(
            "update_task",
            "Changes only what is named. Tags replace the ones there. An empty day takes the day away. The comment is added with the change.",
            json!(["id"]),
            json!({
                "id": id, "title": { "type": "string" }, "state": state, "tags": tags,
                "who": who, "day": day, "comment": { "type": "string" },
            }),
        )
        .with_annotations(writes()),
        tool(
            "comment",
            "Adds a comment to a task: what was done, what was found, a question.",
            json!(["id", "comment"]),
            json!({ "id": id, "comment": { "type": "string" } }),
        )
        .with_annotations(writes()),
    ]
}

// One call of a tool. The store is opened for each, so a server that runs for
// days never works on a database the app has since brought up to date.
fn call(path: &Path, agent: &str, tool: &str, arguments: &Members) -> Said<Value> {
    let known: &[&str] = match tool {
        "list_tasks" => &["who", "tags", "state", "until", "text"],
        "get_task" => &["id"],
        "add_task" => &["title", "note", "tags", "who", "day"],
        "update_task" => &["id", "title", "state", "tags", "who", "day", "comment"],
        "comment" => &["id", "comment"],
        _ => return Err(format!("there is no tool named {tool}")),
    };
    if let Some(key) = arguments.keys().find(|key| !known.contains(&key.as_str())) {
        return Err(format!(
            "{tool} takes no {key}. It takes {}.",
            known.join(", ")
        ));
    }
    let store = Store::attach(path).map_err(|error| error.to_string())?;
    let said = |result: crate::store::Result<Task>| result.map_err(|error| error.to_string());
    let text = |key: &str| match arguments.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) => Ok(Some(text.as_str())),
        Some(_) => Err(format!("{key} must be text")),
    };
    let needed = |key: &str| text(key)?.ok_or_else(|| format!("{tool} needs {key}"));

    match tool {
        "list_tasks" => list(&store, arguments),
        "get_task" => {
            let id = needed("id")?;
            let tasks = store.tasks().map_err(|error| error.to_string())?;
            let task = tasks.into_iter().find(|task| task.id == id);
            Ok(whole(&task.ok_or_else(|| format!("no task with id {id}"))?))
        }
        "add_task" => {
            let mut task = changes(arguments)?;
            task.insert("by".to_owned(), json!(agent));
            if let Some(note) = text("note")? {
                task.insert("note".to_owned(), json!(note));
            }
            Ok(whole(&said(store.add_task(&task))?))
        }
        "update_task" => {
            let id = needed("id")?;
            let mut task = said(store.change_task(id, &changes(arguments)?))?;
            if let Some(comment) = text("comment")?.filter(|comment| !comment.trim().is_empty()) {
                task = said(store.add_comment(id, Some(agent), comment))?;
            }
            Ok(whole(&task))
        }
        _ => Ok(whole(&said(store.add_comment(
            needed("id")?,
            Some(agent),
            needed("comment")?,
        ))?)),
    }
}

fn list(store: &Store, arguments: &Members) -> Said<Value> {
    let wanted = changes(&{
        let mut wanted = arguments.clone();
        wanted.remove("text");
        if let Some(until) = wanted.remove("until") {
            wanted.insert("day".to_owned(), until);
        }
        wanted
    })?;
    let words = arguments.get("text").and_then(Value::as_str).map(fold);
    let tasks = store.tasks().map_err(|error| error.to_string())?;
    let found: Vec<_> = tasks
        .iter()
        .filter(|task| {
            let state = match task.state.as_str() {
                state @ ("doing" | "done") => state,
                _ => "open",
            };
            let holds = |tag: &Value| {
                task.tags
                    .iter()
                    .any(|each| Some(each.to_lowercase().as_str()) == tag.as_str())
            };
            wanted.iter().all(|(key, value)| match key.as_str() {
                "state" => value == state,
                "who" => value.as_str() == task.who.as_deref(),
                "tags" => value.as_array().is_none_or(|tags| tags.iter().all(holds)),
                "day" => match (value.as_str(), &task.day) {
                    (Some(until), Some(day)) => day.as_str() <= until,
                    (Some(_), None) => false,
                    (None, _) => true,
                },
                _ => true,
            }) && (wanted.contains_key("state") || state != "done")
                && words.as_ref().is_none_or(|words| {
                    fold(&format!("{}\n{}", task.title, task.note)).contains(words)
                })
        })
        .collect();
    let rows: Vec<_> = found.iter().take(LISTED).map(|task| row(task)).collect();
    Ok(json!({ "tasks": rows, "found": found.len() }))
}

fn row(task: &Task) -> Value {
    json!({
        "id": task.id, "title": task.title, "state": task.state, "tags": task.tags,
        "who": task.who.as_deref().unwrap_or(OWNER), "by": task.by.as_deref().unwrap_or(OWNER),
        "day": task.day, "has_note": !task.note.is_empty(), "comments": task.comments.len(),
    })
}

fn whole(task: &Task) -> Value {
    let comments: Vec<_> = task
        .comments
        .iter()
        .map(
            |comment| json!({ "by": comment.by.as_deref().unwrap_or(OWNER), "text": comment.text }),
        )
        .collect();
    let mut whole = row(task);
    whole["note"] = json!(task.note);
    whole["comments"] = json!(comments);
    whole
}

// The members of a task that the arguments name, in the shapes the owner's own
// language of the tasks can write (src/tasks/query.ts).
fn changes(arguments: &Members) -> Said<Members> {
    let mut change = Members::new();
    for (key, value) in arguments {
        let text = || value.as_str().ok_or_else(|| format!("{key} must be text"));
        let value = match key.as_str() {
            _ if value.is_null() => continue,
            "title" => json!(text()?),
            "state" => match text()? {
                state @ ("open" | "doing" | "done") => json!(state),
                _ => return Err("state must be open, doing or done".into()),
            },
            "who" => match word(text()?, '@')? {
                who if who == OWNER || who == "me" => Value::Null,
                who => json!(who),
            },
            "day" => match text()?.trim() {
                "" => Value::Null,
                day if is_day(day) => json!(day),
                _ => return Err("a day is written as 2026-12-30".into()),
            },
            "tags" => {
                let tags = value.as_array().ok_or("tags must be a list")?;
                let mut words: Vec<String> = Vec::new();
                for tag in tags {
                    let tag = word(tag.as_str().ok_or("a tag must be text")?, '#')?;
                    if !words.contains(&tag) {
                        words.push(tag);
                    }
                }
                json!(words)
            }
            _ => continue,
        };
        change.insert(key.clone(), value);
    }
    Ok(change)
}

// A tag or a name: one word that begins with a letter.
fn word(text: &str, sign: char) -> Said<String> {
    let word = text.trim().trim_start_matches(sign).to_lowercase();
    let fits = word.starts_with(char::is_alphabetic)
        && word.chars().all(|letter| {
            letter.is_alphanumeric()
                || matches!(letter, '_' | '-')
                || (sign == '#' && letter == '/')
        });
    fits.then_some(word).ok_or_else(|| {
        format!(
            "\"{text}\" must be one word that begins with a letter, of letters, digits, - and _"
        )
    })
}

fn is_day(text: &str) -> bool {
    let parts: Vec<_> = text.split('-').collect();
    let [year, month, day] = parts[..] else {
        return false;
    };
    let digits = |part: &str, length: usize| {
        (part.len() == length && part.bytes().all(|byte| byte.is_ascii_digit()))
            .then(|| part.parse::<u32>().ok())
            .flatten()
    };
    let (Some(year), Some(month), Some(day)) = (digits(year, 4), digits(month, 2), digits(day, 2))
    else {
        return false;
    };
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let last = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => return false,
    };
    (1..=last).contains(&day)
}

#[cfg(test)]
mod tests {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    use super::*;

    fn members(value: Value) -> Members {
        value.as_object().unwrap().clone()
    }

    struct Desk {
        _folder: tempfile::TempDir,
        path: PathBuf,
        // The app, with the same database open.
        app: Store,
    }

    impl Desk {
        fn new() -> Self {
            let folder = tempfile::tempdir().unwrap();
            let path = folder.path().join("spektrum.db");
            let app = Store::open(&path).unwrap();
            Self {
                _folder: folder,
                path,
                app,
            }
        }

        fn call(&self, tool: &str, arguments: Value) -> Said<Value> {
            call(&self.path, "claude", tool, &members(arguments))
        }

        fn titles(&self, arguments: Value) -> Vec<String> {
            let answer = self.call("list_tasks", arguments).unwrap();
            let tasks = answer["tasks"].as_array().unwrap();
            tasks
                .iter()
                .map(|task| task["title"].as_str().unwrap().to_owned())
                .collect()
        }
    }

    #[test]
    fn an_agent_takes_a_task_does_it_and_the_app_sees_it() {
        let desk = Desk::new();
        let mine = desk
            .app
            .add_task(&members(
                json!({ "title": "Halve the build", "who": "claude", "note": "The cache first." }),
            ))
            .unwrap();
        desk.app
            .add_task(&members(json!({ "title": "Call the bank" })))
            .unwrap();
        let before = desk.app.data_version().unwrap();

        assert_eq!(desk.titles(json!({ "who": "claude" })), ["Halve the build"]);
        assert_eq!(desk.titles(json!({ "who": "owner" })), ["Call the bank"]);
        let task = desk.call("get_task", json!({ "id": mine.id })).unwrap();
        assert_eq!(task["note"], "The cache first.");
        assert_eq!(
            desk.app.data_version().unwrap(),
            before,
            "reading changed it"
        );

        let arguments =
            json!({ "id": mine.id, "state": "done", "comment": "From 9 to 4 minutes." });
        desk.call("update_task", arguments).unwrap();

        assert_ne!(desk.app.data_version().unwrap(), before);
        let task = desk.app.tasks().unwrap().remove(0);
        assert_eq!(
            (task.state.as_str(), task.note.as_str()),
            ("done", "The cache first.")
        );
        assert!(task.done_at.is_some());
        assert_eq!(task.comments[0].by.as_deref(), Some("claude"));
        assert_eq!(task.comments[0].text, "From 9 to 4 minutes.");
        assert_eq!(desk.titles(json!({})), ["Call the bank"]);
        assert_eq!(desk.titles(json!({ "state": "done" })), ["Halve the build"]);
    }

    #[test]
    fn what_an_agent_adds_says_who_made_it_and_fits_the_owners_language() {
        let desk = Desk::new();
        let arguments = json!({
            "title": "Rotate the keys", "tags": ["#Work", "ops/keys"], "day": "2026-12-30",
        });
        let task = desk.call("add_task", arguments).unwrap();
        assert_eq!(task["by"], "claude");
        assert_eq!(task["who"], "owner");
        assert_eq!(task["tags"], json!(["work", "ops/keys"]));
        assert_eq!(desk.titles(json!({ "tags": ["work"] })).len(), 1);
        assert_eq!(desk.titles(json!({ "until": "2026-12-29" })).len(), 0);
        assert_eq!(
            desk.titles(json!({ "until": "2026-12-30", "text": "KEYS" }))
                .len(),
            1
        );

        let id = task["id"].as_str().unwrap();
        desk.call("update_task", json!({ "id": id, "day": "" }))
            .unwrap();
        assert_eq!(desk.app.tasks().unwrap()[0].day, None);
    }

    #[test]
    fn what_an_agent_may_not_do_is_refused_and_changes_nothing() {
        let desk = Desk::new();
        let task = desk
            .app
            .add_task(&members(json!({ "title": "Mine", "note": "my own words" })))
            .unwrap();
        for (tool, arguments) in [
            ("remove_task", json!({ "id": task.id })),
            ("update_task", json!({ "id": task.id, "note": "rewritten" })),
            ("update_task", json!({ "id": task.id, "by": "owner" })),
            ("update_task", json!({ "id": task.id, "state": "gone" })),
            (
                "update_task",
                json!({ "id": task.id, "tags": ["two words"] }),
            ),
            ("update_task", json!({ "id": task.id, "day": "2026-02-30" })),
            ("update_task", json!({ "id": "none", "comment": "lost" })),
            ("comment", json!({ "id": "none", "comment": "lost" })),
            ("comment", json!({ "id": task.id })),
            ("add_task", json!({ "title": " " })),
        ] {
            assert!(
                desk.call(tool, arguments.clone()).is_err(),
                "{tool} {arguments}"
            );
        }
        assert_eq!(desk.app.tasks().unwrap(), [task]);
    }

    #[test]
    fn a_database_that_is_not_there_is_not_made() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("spektrum.db");
        assert!(call(&path, "claude", "list_tasks", &Members::new()).is_err());
        assert!(!path.exists());
    }

    // Both forms of the protocol, line by line as a client writes them: with
    // the handshake of 2025-11-25 and before, and without it since.
    #[tokio::test]
    async fn it_answers_clients_of_both_eras() {
        let desk = Desk::new();
        let meta = json!({
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": { "name": "test", "version": "1" },
            "io.modelcontextprotocol/clientCapabilities": {},
        });
        let old = vec![
            json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                "protocolVersion": "2025-06-18", "capabilities": {},
                "clientInfo": { "name": "test", "version": "1" } } }),
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
            json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
            json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": { "name": "add_task", "arguments": { "title": "old" } } }),
        ];
        let new = vec![
            json!({ "jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": { "_meta": meta } }),
            json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": { "_meta": meta } }),
            json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
                "_meta": meta, "name": "add_task", "arguments": { "title": "new" } } }),
        ];
        for lines in [old, new] {
            let (ours, theirs) = tokio::io::duplex(1 << 16);
            let agent = Agent {
                path: desk.path.clone(),
                name: "claude".into(),
            };
            let server = tokio::spawn(async move {
                if let Ok(running) = agent.serve(tokio::io::split(theirs)).await {
                    let _ = running.waiting().await;
                }
            });
            let (read, mut write) = tokio::io::split(ours);
            let mut answers = BufReader::new(read).lines();
            let mut answered = Vec::new();
            for line in lines {
                write
                    .write_all(format!("{line}\n").as_bytes())
                    .await
                    .unwrap();
                if line.get("id").is_some() {
                    let answer = tokio::time::timeout(Duration::from_secs(5), answers.next_line());
                    let answer = answer.await.expect("no answer").unwrap().unwrap();
                    answered.push(serde_json::from_str::<Value>(&answer).unwrap());
                }
            }
            assert!(
                answered[0]["result"]["instructions"].is_string(),
                "{}",
                answered[0]
            );
            assert_eq!(answered[1]["result"]["tools"].as_array().unwrap().len(), 5);
            assert_eq!(answered[2]["result"]["isError"], false, "{}", answered[2]);
            server.abort();
        }
        assert_eq!(desk.titles(json!({})), ["old", "new"]);
    }
}
