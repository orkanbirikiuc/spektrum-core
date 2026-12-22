// When a round with the server runs, what the owner is told of it, and the
// commands the settings call. One thread does every round, so there are
// never two at once, and a request made during a round starts another one
// after it.

use std::{
    sync::{
        Mutex, PoisonError,
        mpsc::{self, RecvTimeoutError, Sender},
    },
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use super::{
    RemoteError,
    cycle::{Failure, cycle},
    http::Http,
    state::Link,
};
use crate::store::{Reply, Store};

const FIRST: Duration = Duration::from_secs(5);
const INTERVAL: Duration = Duration::from_secs(5 * 60);
// A change to the library is sent once nothing more has changed for this long.
const QUIET: Duration = Duration::from_secs(2);
// The window coming up asks for a round at most this often.
const SHOWN_EVERY: Duration = Duration::from_secs(30);

// The page hears these and asks for what changed.
const LIBRARY_CHANGED: &str = "library-changed";
pub const TASKS_CHANGED: &str = "tasks-changed";
const SYNC_CHANGED: &str = "sync-changed";

#[derive(PartialEq)]
enum Poke {
    Soon,
    Now,
}

pub struct Engine {
    poke: Mutex<Sender<Poke>>,
    round: Mutex<Option<Instant>>,
}

// Why sync stands still until the owner acts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "why", rename_all = "snake_case")]
pub enum Stopped {
    // The server does not know this device's token.
    Unauthorized,
    // This copy is too old for the server.
    TooOld,
    // The server was restored from a backup and began this epoch.
    Restored { epoch: i64 },
    // Another server answers at the address.
    OtherServer,
}

#[derive(Debug, Serialize)]
pub struct Status {
    // The server's address, when the library is connected to one.
    url: Option<String>,
    // What the server calls this device.
    device: Option<String>,
    // When a round last ended well, in milliseconds since 1970.
    last: Option<i64>,
    // What kept the last round from ending well, if it was worth trying again.
    error: Option<String>,
    stopped: Option<Stopped>,
    // Records set aside unread until this copy is updated, and records the server refused.
    held: usize,
    refused: usize,
}

#[derive(Debug, Serialize)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum Connected {
    Connected { status: Status },
    // The address is another server than the library last synced with.
    // Connecting to it merges the library with what that server holds.
    Different,
}

pub fn start(app: &AppHandle) {
    let (sender, receiver) = mpsc::channel();
    app.manage(Engine {
        poke: Mutex::new(sender),
        round: Mutex::new(None),
    });
    let app = app.clone();
    thread::spawn(move || {
        if let Err(error) = app.state::<Store>().sync_forgive() {
            eprintln!("sync: {error}");
        }
        let mut wait = FIRST;
        loop {
            match receiver.recv_timeout(wait) {
                Ok(Poke::Now) | Err(RecvTimeoutError::Timeout) => {}
                Ok(Poke::Soon) => while receiver.recv_timeout(QUIET) == Ok(Poke::Soon) {},
                Err(RecvTimeoutError::Disconnected) => return,
            }
            round(&app);
            wait = INTERVAL;
        }
    });
}

fn send(app: &AppHandle, poke: Poke) {
    if let Some(engine) = app.try_state::<Engine>() {
        let sender = engine.poke.lock().unwrap_or_else(PoisonError::into_inner);
        let _ = sender.send(poke);
    }
}

// The library changed: a round follows once it has been quiet for a moment.
pub fn poke(app: &AppHandle) {
    send(app, Poke::Soon);
}

fn round(app: &AppHandle) {
    let store = app.state::<Store>();
    if let Some(engine) = app.try_state::<Engine>() {
        *engine.round.lock().unwrap_or_else(PoisonError::into_inner) = Some(Instant::now());
    }
    let link = match store.sync_link() {
        Ok(Some(link)) => link,
        Ok(None) => return,
        Err(error) => return eprintln!("sync: {error}"),
    };
    if !matches!(store.sync_stopped(), Ok(None)) {
        return;
    }
    let outcome = match Http::new(&link.url, &link.token, Some(link.server.clone())) {
        Err(error) => Some(Failure::Remote(error)),
        Ok(remote) => {
            let round = cycle(&store, &remote, &link.device, &link.limits);
            if round.touched.library {
                let _ = app.emit(LIBRARY_CHANGED, ());
            }
            if round.touched.tasks {
                let _ = app.emit(TASKS_CHANGED, ());
            }
            round.failure
        }
    };
    let written = match outcome {
        None => store.sync_set_outcome(None),
        Some(Failure::Remote(error)) => match stopped_by(&error, &link) {
            Some(stopped) => {
                store.sync_set_stopped(&serde_json::to_string(&stopped).unwrap_or_default())
            }
            None => store.sync_set_outcome(Some(&error.to_string())),
        },
        Some(Failure::Store(error)) => store.sync_set_outcome(Some(&error.to_string())),
    };
    if let Err(error) = written {
        eprintln!("sync: {error}");
    }
    let _ = app.emit(SYNC_CHANGED, ());
}

// Whether a failure is one that waits for the owner, and which.
fn stopped_by(error: &RemoteError, link: &Link) -> Option<Stopped> {
    match error {
        RemoteError::Unauthorized => Some(Stopped::Unauthorized),
        RemoteError::TooOld => Some(Stopped::TooOld),
        RemoteError::Moved(server)
            if server.instance == link.server.instance && server.epoch > link.server.epoch =>
        {
            Some(Stopped::Restored {
                epoch: server.epoch,
            })
        }
        RemoteError::Moved(_) => Some(Stopped::OtherServer),
        RemoteError::Unreachable(_) | RemoteError::Rejected(_) => None,
    }
}

fn status(store: &Store) -> Result<Status, crate::store::Error> {
    let link = store.sync_link()?;
    let (last, error) = store.sync_outcome()?;
    let (held, refused) = store.sync_standing()?;
    let stopped = store
        .sync_stopped()?
        .and_then(|text| serde_json::from_str(&text).ok());
    Ok(Status {
        device: link.as_ref().map(|link| link.device.clone()),
        url: link.map(|link| link.url),
        last,
        error,
        stopped,
        held,
        refused,
    })
}

fn reply<T>(result: Result<T, crate::store::Error>) -> Reply<T> {
    result.map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn sync_status(store: State<'_, Store>) -> Reply<Status> {
    reply(status(&store))
}

// Asks the server at `url` who it is, with this device's token, and ties the
// library to it. With `merge`, also when it is another server than before.
// The network is waited for on a thread of its own, not on one that drives
// the page's other requests.
#[tauri::command]
pub async fn sync_connect(
    app: AppHandle,
    url: String,
    token: String,
    merge: bool,
) -> Reply<Connected> {
    tauri::async_runtime::spawn_blocking(move || connect(&app, &url, &token, merge))
        .await
        .map_err(|error| error.to_string())?
}

fn connect(app: &AppHandle, url: &str, token: &str, merge: bool) -> Reply<Connected> {
    let store = app.state::<Store>();
    let remote = Http::new(url, token, None).map_err(|error| error.to_string())?;
    let welcome = remote.welcome().map_err(|error| error.to_string())?;
    let before = reply(store.sync_instance())?;
    if !merge && before.is_some_and(|instance| instance != welcome.server.instance) {
        return Ok(Connected::Different);
    }
    reply(store.sync_connect(&Link {
        url: remote.address().to_owned(),
        token: token.trim().to_owned(),
        server: welcome.server,
        device: welcome.device,
        limits: welcome.limits,
    }))?;
    send(app, Poke::Now);
    Ok(Connected::Connected {
        status: reply(status(&store))?,
    })
}

#[tauri::command(async)]
pub fn sync_disconnect(app: AppHandle, store: State<'_, Store>) -> Reply<Status> {
    reply(store.sync_disconnect())?;
    let _ = app.emit(SYNC_CHANGED, ());
    reply(status(&store))
}

// The owner asked for a round. What the server refused is tried again.
#[tauri::command(async)]
pub fn sync_now(app: AppHandle, store: State<'_, Store>) -> Reply<()> {
    reply(store.sync_forgive())?;
    send(&app, Poke::Now);
    Ok(())
}

// The owner agreed to go on with a server that was restored from a backup.
#[tauri::command(async)]
pub fn sync_continue(app: AppHandle, store: State<'_, Store>) -> Reply<Status> {
    let stopped = reply(store.sync_stopped())?.and_then(|text| serde_json::from_str(&text).ok());
    if let Some(Stopped::Restored { epoch }) = stopped {
        reply(store.sync_take_epoch(epoch))?;
        let _ = app.emit(SYNC_CHANGED, ());
        send(&app, Poke::Now);
    }
    reply(status(&store))
}

// The window came up. A round follows unless one ran a moment ago.
#[tauri::command(async)]
pub fn sync_shown(app: AppHandle, engine: State<'_, Engine>) {
    let last = *engine.round.lock().unwrap_or_else(PoisonError::into_inner);
    if last.is_none_or(|last| last.elapsed() > SHOWN_EVERY) {
        send(&app, Poke::Now);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::{Limits, Server};

    fn link() -> Link {
        Link {
            url: "https://sync.example/".into(),
            token: "token".into(),
            server: Server {
                instance: "one".into(),
                epoch: 2,
            },
            device: "Mac".into(),
            limits: Limits {
                payload_bytes: 1,
                request_bytes: 1,
                changes_per_request: 1,
            },
        }
    }

    #[test]
    fn only_what_the_owner_must_settle_stops_sync() {
        let moved = |instance: &str, epoch| {
            RemoteError::Moved(Server {
                instance: instance.into(),
                epoch,
            })
        };

        assert_eq!(
            stopped_by(&RemoteError::Unauthorized, &link()),
            Some(Stopped::Unauthorized)
        );
        assert_eq!(
            stopped_by(&RemoteError::TooOld, &link()),
            Some(Stopped::TooOld)
        );
        assert_eq!(
            stopped_by(&moved("one", 3), &link()),
            Some(Stopped::Restored { epoch: 3 })
        );
        assert_eq!(
            stopped_by(&moved("one", 1), &link()),
            Some(Stopped::OtherServer)
        );
        assert_eq!(
            stopped_by(&moved("two", 3), &link()),
            Some(Stopped::OtherServer)
        );
        assert_eq!(
            stopped_by(&RemoteError::Unreachable("offline".into()), &link()),
            None
        );
        assert_eq!(
            stopped_by(&RemoteError::Rejected("a bug".into()), &link()),
            None
        );
    }

    #[test]
    fn a_stop_is_written_the_way_the_page_reads_it() {
        let text = serde_json::to_string(&Stopped::Restored { epoch: 3 }).unwrap();

        assert_eq!(text, r#"{"why":"restored","epoch":3}"#);
        assert_eq!(
            serde_json::from_str::<Stopped>(&text).unwrap(),
            Stopped::Restored { epoch: 3 }
        );
        assert_eq!(
            serde_json::to_string(&Stopped::OtherServer).unwrap(),
            r#"{"why":"other_server"}"#
        );
    }
}
