// The server over HTTPS. docs/protocol.md, "Transport".

use std::time::Duration;

use reqwest::{Client, Method, RequestBuilder, StatusCode, Url};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::json;

use super::{Change, Limits, Outcome, Page, Remote, RemoteError, Server, Welcome};

const PROTOCOL: &str = "1";
const TIMEOUT: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

pub struct Http {
    client: Client,
    base: Url,
    token: String,
    // The server the device is connected to. None while it only asks who answers.
    server: Option<Server>,
}

#[derive(Deserialize)]
struct Answer<T> {
    server: Server,
    #[serde(flatten)]
    body: T,
}

#[derive(Deserialize)]
struct Hello {
    device: Named,
    limits: Limits,
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

#[derive(Deserialize)]
struct Results {
    results: Vec<Outcome>,
}

#[derive(Deserialize, Default)]
struct Refusal {
    #[serde(default)]
    error: Option<Fault>,
    #[serde(default)]
    server: Option<Server>,
}

#[derive(Deserialize)]
struct Fault {
    message: String,
}

// The address as the owner typed it, as the root every request is made
// under. Plain HTTP is taken only for this machine, where no network carries
// the token.
pub fn address(text: &str) -> Result<Url, RemoteError> {
    let wrong = |message: &str| RemoteError::Rejected(message.to_owned());
    let mut url = Url::parse(text.trim()).map_err(|_| wrong("that is not an address"))?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return Err(wrong("the server's address must begin with https://"));
    }
    if url.host_str().is_none() {
        return Err(wrong("that is not an address"));
    }
    url.set_query(None);
    url.set_fragment(None);
    let path = url.path().trim_end_matches('/').to_owned();
    url.set_path(&format!("{path}/"));
    Ok(url)
}

impl Http {
    pub fn new(url: &str, token: &str, server: Option<Server>) -> Result<Self, RemoteError> {
        let base = address(url)?;
        // The provider the updater installs too, so the build holds one.
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            #[allow(deprecated)]
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        let client = Client::builder()
            .user_agent(concat!("spektrum/", env!("CARGO_PKG_VERSION")))
            .timeout(TIMEOUT)
            .connect_timeout(CONNECT_TIMEOUT)
            .build()
            .map_err(|error| RemoteError::Rejected(error.to_string()))?;
        Ok(Self {
            client,
            base,
            token: token.trim().to_owned(),
            server,
        })
    }

    pub fn address(&self) -> &str {
        self.base.as_str()
    }

    // Who answers at the address, and what this device is to it.
    pub fn welcome(&self) -> Result<Welcome, RemoteError> {
        let (server, hello): (Server, Hello) =
            self.ask(self.request(Method::GET, "v1/server", &[]))?;
        Ok(Welcome {
            server,
            device: hello.device.name,
            limits: hello.limits,
        })
    }

    fn request(&self, method: Method, path: &str, query: &[(&str, String)]) -> RequestBuilder {
        let mut url = self.base.join(path).unwrap_or_else(|_| self.base.clone());
        if !query.is_empty() {
            url.query_pairs_mut()
                .extend_pairs(query.iter().map(|(key, value)| (*key, value.as_str())));
        }
        let mut request = self
            .client
            .request(method, url)
            .bearer_auth(&self.token)
            .header("Spektrum-Protocol", PROTOCOL);
        if let Some(server) = &self.server {
            request = request
                .header("Spektrum-Instance", &server.instance)
                .header("Spektrum-Epoch", server.epoch.to_string());
        }
        request
    }

    fn ask<T: DeserializeOwned>(
        &self,
        request: RequestBuilder,
    ) -> Result<(Server, T), RemoteError> {
        let later = |error: reqwest::Error| RemoteError::Unreachable(plain(error));
        let (status, body) = wait(async move {
            let response = request.send().await.map_err(later)?;
            let status = response.status();
            Ok::<_, RemoteError>((status, response.bytes().await.map_err(later)?))
        })?;
        if status == StatusCode::OK {
            let answer: Answer<T> = serde_json::from_slice(&body).map_err(|error| {
                RemoteError::Rejected(format!("the server's answer could not be read: {error}"))
            })?;
            return match &self.server {
                Some(known) if *known != answer.server => Err(RemoteError::Moved(answer.server)),
                _ => Ok((answer.server, answer.body)),
            };
        }
        let refusal: Refusal = serde_json::from_slice(&body).unwrap_or_default();
        let said = refusal.error.map_or_else(
            || format!("the server answered {status}"),
            |fault| fault.message,
        );
        Err(match status {
            StatusCode::UNAUTHORIZED => RemoteError::Unauthorized,
            StatusCode::UPGRADE_REQUIRED => RemoteError::TooOld,
            StatusCode::CONFLICT => match refusal.server {
                Some(server) => RemoteError::Moved(server),
                None => RemoteError::Rejected(said),
            },
            StatusCode::TOO_MANY_REQUESTS => RemoteError::Unreachable(said),
            status if status.is_server_error() => RemoteError::Unreachable(said),
            _ => RemoteError::Rejected(said),
        })
    }
}

// Runs a request on the async runtime and waits for it here. The caller may
// itself be a thread of that runtime, as a command is, where `block_on`
// panics, so the answer comes back over a channel.
fn wait<T: Send + 'static>(
    request: impl Future<Output = Result<T, RemoteError>> + Send + 'static,
) -> Result<T, RemoteError> {
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    tauri::async_runtime::spawn(async move {
        let _ = sender.send(request.await);
    });
    receiver.recv().unwrap_or_else(|_| {
        Err(RemoteError::Unreachable(
            "the request was dropped".to_owned(),
        ))
    })
}

// A network error in a line, without the address it was for.
fn plain(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "the server did not answer in time".to_owned()
    } else if error.is_connect() {
        "the server could not be reached".to_owned()
    } else {
        error.without_url().to_string()
    }
}

impl Remote for Http {
    fn pull(&self, collection: &str, since: i64, limit: usize) -> Result<Page, RemoteError> {
        let query = [
            ("collection", collection.to_owned()),
            ("since", since.to_string()),
            ("limit", limit.to_string()),
        ];
        let (_, page) = self.ask(self.request(Method::GET, "v1/changes", &query))?;
        Ok(page)
    }

    fn push(&self, changes: &[Change]) -> Result<Vec<Outcome>, RemoteError> {
        let request = self
            .request(Method::POST, "v1/changes", &[])
            .json(&json!({ "changes": changes }));
        let (_, results): (_, Results) = self.ask(request)?;
        Ok(results.results)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_is_taken_as_the_root_of_every_request() {
        let root = |text: &str| address(text).map(|url| url.to_string());

        assert_eq!(
            root(" https://sync.example.net ").unwrap(),
            "https://sync.example.net/"
        );
        assert_eq!(
            root("https://example.net/spektrum/?x=1#y").unwrap(),
            "https://example.net/spektrum/"
        );
        assert_eq!(
            root("http://127.0.0.1:8080").unwrap(),
            "http://127.0.0.1:8080/"
        );
        assert_eq!(
            root("http://localhost:8080/").unwrap(),
            "http://localhost:8080/"
        );
    }

    // The client's side of the protocol against the server's own, over a
    // real connection. It runs when SPEKTRUM_SERVER names a built
    // spektrum-server, as scripts/verify does when the server's repository
    // sits beside this one.
    #[test]
    fn two_devices_sync_through_the_real_server() {
        use std::{
            net::TcpListener,
            process::{Child, Command, Stdio},
            thread::sleep,
        };

        use rusqlite::Connection;
        use serde_json::{Value, json};

        use crate::{
            store::Store,
            sync::{cycle::cycle, state::Link},
        };

        let Some(binary) = std::env::var_os("SPEKTRUM_SERVER") else {
            // Where the server is expected, as on CI, a skip must not pass for a run.
            assert!(
                std::env::var_os("SPEKTRUM_SERVER_REQUIRED").is_none(),
                "SPEKTRUM_SERVER names no server to run, and one is required here"
            );
            eprintln!("skipped: SPEKTRUM_SERVER does not name a server to run");
            return;
        };
        let directory = tempfile::tempdir().unwrap();
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let command = |arguments: &[&str]| {
            let mut command = Command::new(&binary);
            command
                .args(arguments)
                .env("SPEKTRUM_DB", directory.path().join("server.db"))
                .env("SPEKTRUM_LISTEN", format!("127.0.0.1:{port}"));
            command
        };
        let said = |arguments: &[&str]| {
            let output = command(arguments).output().unwrap();
            assert!(output.status.success(), "{arguments:?}: {output:?}");
            String::from_utf8(output.stdout).unwrap()
        };
        let token = |name: &str| {
            said(&["device", "add", name])
                .lines()
                .find_map(|line| line.strip_prefix("token"))
                .unwrap()
                .trim()
                .to_owned()
        };
        let (mac_token, pc_token) = (token("Mac"), token("PC"));

        struct Running(Child);
        impl Drop for Running {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let _server = Running(command(&["serve"]).stdout(Stdio::null()).spawn().unwrap());
        let url = format!("http://127.0.0.1:{port}");
        let mut tries = 0;
        while Http::new(&url, &mac_token, None)
            .unwrap()
            .welcome()
            .is_err()
        {
            tries += 1;
            assert!(tries < 100, "the server did not come up");
            sleep(Duration::from_millis(50));
        }

        let connect = |token: &str| {
            let store = Store::with(Connection::open_in_memory().unwrap()).unwrap();
            let remote = Http::new(&url, token, None).unwrap();
            let welcome = remote.welcome().unwrap();
            store
                .sync_connect(&Link {
                    url: remote.address().to_owned(),
                    token: token.to_owned(),
                    server: welcome.server,
                    device: welcome.device,
                    limits: welcome.limits,
                })
                .unwrap();
            store
        };
        let round = |store: &Store| {
            let link = store.sync_link().unwrap().unwrap();
            let remote = Http::new(&link.url, &link.token, Some(link.server.clone())).unwrap();
            cycle(store, &remote, &link.device, &link.limits)
        };
        let sync = |store: &Store| {
            let done = round(store);
            assert!(done.failure.is_none(), "{:?}", done.failure);
            done.touched.library
        };
        let library = |store: &Store| {
            let mut library: Vec<_> = store
                .find_items("", 100)
                .unwrap()
                .into_iter()
                .map(|found| {
                    let item = store.item(&found.id).unwrap().unwrap();
                    (item.name, item.content, item.group, item.color)
                })
                .collect();
            library.sort();
            library
        };
        let (mac, pc) = (connect(&mac_token), connect(&pc_token));
        assert_eq!(mac.sync_link().unwrap().unwrap().device, "Mac");

        // A text goes across as it was written.
        let text = "İlk satır: \"quoted\" \\ back\n\tsecond line ✓ 🙂\r\nthird";
        let kept = mac
            .keep_new("Ortam: bu Mac", text, Some("Blocks"), None)
            .unwrap();
        mac.describe_item(&kept.id, "Ortam: bu Mac", Some("Blocks"), Some("blue"))
            .unwrap();
        assert!(!sync(&mac));
        assert!(sync(&pc));
        assert_eq!(
            library(&pc),
            [(
                "Ortam: bu Mac".to_owned(),
                text.to_owned(),
                Some("Blocks".to_owned()),
                Some("blue".to_owned())
            )]
        );
        assert!(
            !sync(&pc) && !sync(&mac),
            "a round with nothing new changed something"
        );

        // Changes made apart are merged, and two texts both survive.
        pc.describe_item(&kept.id, "Renamed on the PC", None, Some("blue"))
            .unwrap();
        mac.keep(&kept.id, "rewritten on the Mac", 1, None).unwrap();
        sync(&pc);
        sync(&mac);
        sync(&pc);
        assert_eq!(library(&mac), library(&pc));
        assert_eq!(library(&mac)[0].0, "Renamed on the PC");
        assert_eq!(library(&mac)[0].1, "rewritten on the Mac");

        mac.keep(&kept.id, "the Mac's text", 2, None).unwrap();
        pc.keep(&kept.id, "the PC's text", 2, None).unwrap();
        sync(&mac);
        for store in [&pc, &mac, &pc] {
            sync(store);
        }
        assert_eq!(library(&mac), library(&pc));
        assert_eq!(library(&mac).len(), 2);
        assert!(library(&mac).iter().any(
            |item| item.0.starts_with("Renamed on the PC (PC, 20") && item.1 == "the PC's text"
        ));

        // Tasks and their views cross beside the texts, and two notes are joined.
        let members = |value: Value| value.as_object().unwrap().clone();
        let task = mac
            .add_task(&members(
                json!({ "title": "Görev ✓", "note": "start", "tags": ["iş"] }),
            ))
            .unwrap();
        mac.save_task_view(None, "Work", "#iş").unwrap();
        sync(&mac);
        sync(&pc);
        assert_eq!(pc.tasks().unwrap(), std::slice::from_ref(&task));
        assert_eq!(pc.task_views().unwrap(), mac.task_views().unwrap());
        let change = |store: &Store, value: Value| {
            store.change_task(&task.id, &members(value)).unwrap();
        };
        change(&mac, json!({ "note": "the Mac's", "state": "done" }));
        mac.add_comment(&task.id, Some("claude"), "said here")
            .unwrap();
        pc.add_comment(&task.id, None, "and there").unwrap();
        change(&pc, json!({ "note": "the PC's", "day": "2026-12-22" }));
        for store in [&mac, &pc, &mac] {
            sync(store);
        }
        let agreed = mac.tasks().unwrap().remove(0);
        assert_eq!(agreed.comments.len(), 2);
        assert_eq!(pc.tasks().unwrap(), std::slice::from_ref(&agreed));
        assert_eq!(
            (agreed.state.as_str(), agreed.day.is_some()),
            ("done", true)
        );
        assert!(agreed.note.starts_with("the Mac's\n\n— PC, 20"));
        assert!(agreed.note.ends_with("\nthe PC's"));

        // A removal crosses too.
        mac.remove_item(&kept.id).unwrap();
        sync(&mac);
        sync(&pc);
        assert_eq!(library(&pc).len(), 1);

        // A restored server stops a device until its owner agrees to go on.
        said(&["epoch", "new"]);
        let stopped = round(&mac).failure.map(|failure| failure.to_string());
        assert_eq!(
            stopped.as_deref(),
            Some("the server is not the one this device was connected to")
        );
        mac.sync_take_epoch(2).unwrap();
        sync(&mac);
        assert_eq!(library(&mac).len(), 1);

        // A revoked device is told so.
        said(&["device", "revoke", "PC"]);
        let refused = Http::new(&url, &pc_token, None).unwrap().welcome();
        assert_eq!(refused.err(), Some(RemoteError::Unauthorized));
    }

    #[test]
    fn plain_http_is_refused_for_anything_but_this_machine() {
        for text in [
            "http://sync.example.net",
            "ftp://example.net",
            "sync.example.net",
            "",
        ] {
            assert!(
                matches!(address(text), Err(RemoteError::Rejected(_))),
                "{text}"
            );
        }
    }
}
