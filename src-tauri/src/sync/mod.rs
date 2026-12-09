// Sync of the library with the owner's server, as docs/protocol.md words it.
// `merge` is the rule for two versions of a record, `state` is what the
// device keeps, `cycle` is one round with the server, `http` is the server
// over the network, and `engine` decides when a round runs.

mod cycle;
pub mod engine;
mod http;
mod merge;
mod state;

use serde::{Deserialize, Serialize};

// One version of a record, as it travels. `seq` is the server's own.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Change {
    #[serde(default, skip_serializing)]
    pub seq: i64,
    pub collection: String,
    pub id: String,
    pub change: String,
    pub parent: Option<String>,
    pub generation: i64,
    pub deleted: bool,
    pub schema: i64,
    pub encoding: String,
    pub payload: String,
}

// The server's answer to one pushed change.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Outcome {
    pub change: String,
    pub status: String,
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Server {
    pub instance: String,
    pub epoch: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Limits {
    pub payload_bytes: usize,
    pub request_bytes: usize,
    pub changes_per_request: usize,
}

#[derive(Debug, Deserialize)]
pub struct Page {
    pub changes: Vec<Change>,
    pub next: i64,
    pub more: bool,
}

// What a server says of itself and of the device that asks.
#[derive(Debug, Clone)]
pub struct Welcome {
    pub server: Server,
    pub device: String,
    pub limits: Limits,
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum RemoteError {
    #[error("the server does not know this device's token")]
    Unauthorized,
    #[error("the server is not the one this device was connected to")]
    Moved(Server),
    #[error("this copy of spektrum is too old for the server")]
    TooOld,
    // Worth trying again later: no network, a server that is down or busy.
    #[error("{0}")]
    Unreachable(String),
    // Not worth trying again as it is: the server found fault with the request.
    #[error("{0}")]
    Rejected(String),
}

// The server, as one round needs it.
pub trait Remote {
    fn pull(&self, collection: &str, since: i64, limit: usize) -> Result<Page, RemoteError>;
    fn push(&self, changes: &[Change]) -> Result<Vec<Outcome>, RemoteError>;
}
