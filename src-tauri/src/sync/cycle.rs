// One round with the server. docs/protocol.md, "The cycle".

use super::{
    Change, Limits, Remote, RemoteError,
    state::{Collection, Touched},
};
use crate::store::{self, Store};

// How many heads are asked for at once.
pub const PAGE: usize = 500;
// A push the server answers with a conflict is tried again after another
// pull, this many times within one round.
const ROUNDS: usize = 3;

#[derive(Debug, thiserror::Error)]
pub enum Failure {
    #[error(transparent)]
    Store(#[from] store::Error),
    #[error(transparent)]
    Remote(#[from] RemoteError),
}

pub struct Round {
    // What changed by what the server sent.
    pub touched: Touched,
    pub failure: Option<Failure>,
}

pub fn cycle(store: &Store, remote: &dyn Remote, device: &str, limits: &Limits) -> Round {
    cycle_by(store, remote, device, limits, PAGE)
}

pub fn cycle_by(
    store: &Store,
    remote: &dyn Remote,
    device: &str,
    limits: &Limits,
    page: usize,
) -> Round {
    let mut touched = Touched::default();
    let failure = run(store, remote, device, limits, page, &mut touched).err();
    Round { touched, failure }
}

fn run(
    store: &Store,
    remote: &dyn Remote,
    device: &str,
    limits: &Limits,
    page: usize,
    touched: &mut Touched,
) -> Result<(), Failure> {
    *touched = store.sync_reconsider(device)?;

    // A push that was never answered is settled before the feed is read, or
    // the device would meet its own change as if it were someone else's.
    send(store, remote, &store.sync_pending()?, limits)?;

    let mut unread = None;
    for _ in 0..ROUNDS {
        unread = None;
        'feeds: for collection in Collection::ALL {
            loop {
                match remote.pull(collection.name(), store.sync_cursor(collection)?, page) {
                    Ok(heads) => {
                        let changed = store.sync_apply(collection, &heads, device)?;
                        touched.note(collection, changed);
                        if !heads.more {
                            break;
                        }
                    }
                    // The check on a push's parent keeps it safe without the pull.
                    Err(RemoteError::Unreachable(error)) => {
                        unread = Some(RemoteError::Unreachable(error));
                        break 'feeds;
                    }
                    Err(error) => return Err(error.into()),
                }
            }
        }
        let changed = store.sync_changed(limits)?;
        if !send(store, remote, &changed, limits)? {
            break;
        }
    }
    unread.map_or(Ok(()), |error| Err(error.into()))
}

// Pushes changes in requests the server will take, and takes in its answers.
// Says whether any change met a conflict.
fn send(
    store: &Store,
    remote: &dyn Remote,
    changes: &[Change],
    limits: &Limits,
) -> Result<bool, Failure> {
    let mut conflict = false;
    let mut from = 0;
    while from < changes.len() {
        let mut bytes = 0;
        let mut to = from;
        while to < changes.len() && to - from < limits.changes_per_request.max(1) {
            let size = serde_json::to_string(&changes[to]).map_or(0, |text| text.len()) + 1;
            if to > from && bytes + size + 64 > limits.request_bytes {
                break;
            }
            bytes += size;
            to += 1;
        }
        let batch = &changes[from..to];
        let outcomes = remote.push(batch)?;
        store.sync_settle(batch, &outcomes)?;
        conflict |= outcomes.iter().any(|outcome| outcome.status == "conflict");
        from = to;
    }
    Ok(conflict)
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use rusqlite::Connection;
    use serde_json::{Value, json};

    use super::*;
    use crate::sync::{Outcome, Page, Server, state::Link};

    // A stand-in for the server that follows the protocol's rules for the
    // feed and the push, and can lose answers, go away, and be restored.
    #[derive(Default)]
    struct Fake {
        log: RefCell<Vec<Change>>,
        epoch: Cell<i64>,
        payload_bytes: Cell<usize>,
    }

    impl Fake {
        fn new() -> Self {
            let fake = Self::default();
            fake.epoch.set(1);
            fake.payload_bytes.set(1 << 20);
            fake
        }

        fn head(&self, id: &str) -> Option<Change> {
            self.log
                .borrow()
                .iter()
                .rev()
                .find(|change| change.id == id)
                .cloned()
        }

        // The latest live versions: (name, text) of each record, sorted.
        fn library(&self) -> Vec<(String, String)> {
            let log = self.log.borrow();
            let mut heads: Vec<&Change> = Vec::new();
            for change in log.iter().rev() {
                if !heads.iter().any(|head| head.id == change.id) {
                    heads.push(change);
                }
            }
            let mut library: Vec<_> = heads
                .into_iter()
                .filter(|head| !head.deleted)
                .map(|head| {
                    let payload: Value = serde_json::from_str(&head.payload).unwrap();
                    (
                        payload["name"].as_str().unwrap().to_owned(),
                        payload["content"].as_str().unwrap().to_owned(),
                    )
                })
                .collect();
            library.sort();
            library
        }

        // The server comes back from a backup that held the first `kept`
        // changes, and its operator starts a new epoch.
        fn restore(&self, kept: usize) {
            self.log.borrow_mut().truncate(kept);
            self.epoch.set(self.epoch.get() + 1);
        }

        // A change written by a client this build is not: pushed as it is.
        fn accept(&self, change: Change) {
            let seq = self.log.borrow().last().map_or(0, |last| last.seq) + 1;
            self.log.borrow_mut().push(Change { seq, ..change });
        }
    }

    // One device's line to the server.
    struct Line<'a> {
        server: &'a Fake,
        epoch: Cell<i64>,
        offline: Cell<bool>,
        // How many pushes the server takes without the device hearing of it.
        lose: Cell<usize>,
        pulls: Cell<usize>,
    }

    impl Line<'_> {
        fn check(&self) -> Result<(), RemoteError> {
            if self.offline.get() {
                return Err(RemoteError::Unreachable("offline".into()));
            }
            if self.epoch.get() != self.server.epoch.get() {
                return Err(RemoteError::Moved(Server {
                    instance: "fake".into(),
                    epoch: self.server.epoch.get(),
                }));
            }
            Ok(())
        }
    }

    impl Remote for Line<'_> {
        fn pull(&self, collection: &str, since: i64, limit: usize) -> Result<Page, RemoteError> {
            self.check()?;
            self.pulls.set(self.pulls.get() + 1);
            let log = self.server.log.borrow();
            let mut heads: Vec<Change> = log
                .iter()
                .filter(|change| {
                    change.collection == collection
                        && change.seq > since
                        && !log
                            .iter()
                            .any(|later| later.id == change.id && later.seq > change.seq)
                })
                .cloned()
                .collect();
            let more = heads.len() > limit;
            heads.truncate(limit);
            Ok(Page {
                next: heads.last().map_or(since, |last| last.seq),
                changes: heads,
                more,
            })
        }

        fn push(&self, changes: &[Change]) -> Result<Vec<Outcome>, RemoteError> {
            self.check()?;
            let outcomes = changes
                .iter()
                .map(|change| {
                    let answer = |status: &str, reason: Option<&str>| Outcome {
                        change: change.change.clone(),
                        status: status.to_owned(),
                        reason: reason.map(str::to_owned),
                    };
                    let known = self
                        .server
                        .log
                        .borrow()
                        .iter()
                        .find(|held| held.change == change.change)
                        .cloned();
                    if let Some(held) = known {
                        let same = Change { seq: 0, ..held }
                            == Change {
                                seq: 0,
                                ..change.clone()
                            };
                        return if same {
                            answer("ok", None)
                        } else {
                            answer("refused", Some("change_reused"))
                        };
                    }
                    if change.payload.len() > self.server.payload_bytes.get() {
                        return answer("refused", Some("payload_too_large"));
                    }
                    let fits = match self.server.head(&change.id) {
                        Some(head) => {
                            change.parent.as_deref() == Some(head.change.as_str())
                                && change.generation > head.generation
                        }
                        None => change.parent.is_none(),
                    };
                    if !fits {
                        return answer("conflict", None);
                    }
                    self.server.accept(change.clone());
                    answer("ok", None)
                })
                .collect();
            if self.lose.get() > 0 {
                self.lose.set(self.lose.get() - 1);
                return Err(RemoteError::Unreachable("the answer was lost".into()));
            }
            Ok(outcomes)
        }
    }

    struct Device<'a> {
        name: &'static str,
        store: Store,
        line: Line<'a>,
    }

    const LIMITS: Limits = Limits {
        payload_bytes: 1 << 20,
        request_bytes: 8 << 20,
        changes_per_request: 500,
    };

    fn device<'a>(server: &'a Fake, name: &'static str) -> Device<'a> {
        let store = Store::with(Connection::open_in_memory().unwrap()).unwrap();
        store
            .sync_connect(&Link {
                url: "https://sync.example".into(),
                token: "token".into(),
                server: Server {
                    instance: "fake".into(),
                    epoch: server.epoch.get(),
                },
                device: name.into(),
                limits: LIMITS,
            })
            .unwrap();
        let line = Line {
            server,
            epoch: Cell::new(server.epoch.get()),
            offline: Cell::new(false),
            lose: Cell::new(0),
            pulls: Cell::new(0),
        };
        Device { name, store, line }
    }

    impl Device<'_> {
        fn sync(&self) -> Round {
            cycle(&self.store, &self.line, self.name, &LIMITS)
        }

        // A round that must go well.
        fn synced(&self) -> bool {
            let round = self.sync();
            assert!(
                round.failure.is_none(),
                "{}: {:?}",
                self.name,
                round.failure
            );
            round.touched.library
        }

        fn keep(&self, name: &str, text: &str) -> String {
            self.store.keep_new(name, text, None, None).unwrap().id
        }

        fn rewrite(&self, id: &str, text: &str) {
            let revision = self.store.item(id).unwrap().unwrap().revision;
            self.store.keep(id, text, revision, None).unwrap();
        }

        fn rename(&self, id: &str, name: &str) {
            let item = self.store.item(id).unwrap().unwrap();
            self.store
                .describe_item(id, name, item.group.as_deref(), item.color.as_deref())
                .unwrap();
        }

        // The kept texts as (name, text), sorted.
        fn library(&self) -> Vec<(String, String)> {
            let mut library: Vec<_> = self
                .store
                .find_items("", 1000)
                .unwrap()
                .into_iter()
                .map(|found| {
                    let item = self.store.item(&found.id).unwrap().unwrap();
                    (item.name, item.content)
                })
                .collect();
            library.sort();
            library
        }

        fn waiting(&self) -> usize {
            let changed = self.store.sync_changed(&LIMITS).unwrap();
            // Looking must not leave a push behind.
            self.store.sync_settle(&changed, &[]).unwrap();
            changed.len()
        }
    }

    fn texts(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        let mut texts: Vec<_> = pairs
            .iter()
            .map(|(name, text)| ((*name).to_owned(), (*text).to_owned()))
            .collect();
        texts.sort();
        texts
    }

    // Every device and the server hold the same library, and no device has
    // anything left to send.
    fn settle(server: &Fake, devices: &[&Device<'_>]) -> Vec<(String, String)> {
        for _ in 0..3 {
            for device in devices {
                device.synced();
            }
        }
        for device in devices {
            assert_eq!(device.library(), server.library(), "{}", device.name);
            assert_eq!(device.waiting(), 0, "{} still has changes", device.name);
        }
        server.library()
    }

    #[test]
    fn a_text_kept_on_one_device_reaches_the_other() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        mac.keep("Environment", "zsh on macOS");

        assert!(!mac.synced());
        assert!(pc.synced());

        assert_eq!(pc.library(), texts(&[("Environment", "zsh on macOS")]));
        assert_eq!(settle(&server, &[&mac, &pc]).len(), 1);
        assert_eq!(server.log.borrow().len(), 1);
    }

    #[test]
    fn a_rewritten_text_replaces_the_old_one_elsewhere_and_the_old_one_is_kept() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        let id = mac.keep("Name", "first");
        settle(&server, &[&mac, &pc]);

        mac.rewrite(&id, "second");
        mac.synced();
        assert!(pc.synced());

        let item = pc.store.item(&id).unwrap().unwrap();
        assert_eq!((item.content.as_str(), item.revision), ("second", 2));
        let earlier: String = pc
            .store
            .connection()
            .query_row(
                "SELECT content FROM item_versions WHERE item_id = ?1 AND revision = 1",
                [&id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(earlier, "first");
        settle(&server, &[&mac, &pc]);
    }

    #[test]
    fn taking_in_a_change_never_sends_one_back() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        let id = mac.keep("Name", "text");
        mac.store
            .describe_item(&id, "Name", Some("Blocks"), Some("blue"))
            .unwrap();
        settle(&server, &[&mac, &pc]);
        let sent = server.log.borrow().len();

        for _ in 0..3 {
            mac.synced();
            pc.synced();
        }

        assert_eq!(server.log.borrow().len(), sent);
    }

    #[test]
    fn using_opening_and_closing_a_text_changes_nothing_to_send() {
        let server = Fake::new();
        let mac = device(&server, "Mac");
        let id = mac.keep("Name", "text");
        mac.synced();

        mac.store.use_item(&id).unwrap();
        let copy = mac.store.open_item(&id).unwrap();
        mac.store.save_buffer(&copy.id, "text, typed into").unwrap();
        mac.store.close_buffer(&copy.id).unwrap();

        assert_eq!(mac.waiting(), 0);
    }

    #[test]
    fn changes_to_different_members_made_apart_are_both_kept() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        let id = mac.keep("Name", "text");
        settle(&server, &[&mac, &pc]);

        mac.rename(&id, "Renamed on the Mac");
        pc.rewrite(&id, "rewritten on the PC");

        assert_eq!(
            settle(&server, &[&mac, &pc]),
            texts(&[("Renamed on the Mac", "rewritten on the PC")])
        );
    }

    #[test]
    fn two_texts_written_apart_both_survive_one_as_a_copy() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        let id = mac.keep("Name", "text");
        settle(&server, &[&mac, &pc]);

        mac.rewrite(&id, "written on the Mac");
        pc.rewrite(&id, "written on the PC");
        mac.synced();

        let library = settle(&server, &[&mac, &pc]);
        assert_eq!(library.len(), 2);
        assert!(library.contains(&("Name".into(), "written on the Mac".into())));
        let copy = library.iter().find(|(name, _)| name != "Name").unwrap();
        assert!(copy.0.starts_with("Name (PC, 20"), "{}", copy.0);
        assert_eq!(copy.1, "written on the PC");
        assert_eq!(
            pc.store.item(&id).unwrap().unwrap().content,
            "written on the Mac"
        );
    }

    #[test]
    fn a_push_whose_answer_was_lost_is_not_met_as_a_strangers_change() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        let id = mac.keep("Name", "first");
        settle(&server, &[&mac, &pc]);

        mac.rewrite(&id, "second");
        mac.line.lose.set(1);
        assert!(mac.sync().failure.is_some());
        mac.rewrite(&id, "third");

        assert_eq!(settle(&server, &[&mac, &pc]), texts(&[("Name", "third")]));
    }

    #[test]
    fn a_lost_answer_does_not_make_a_copy_of_what_another_device_built_on() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        let id = mac.keep("Name", "first");
        settle(&server, &[&mac, &pc]);

        mac.rewrite(&id, "second");
        mac.line.lose.set(1);
        assert!(mac.sync().failure.is_some());
        pc.synced();
        pc.rewrite(&id, "second, and more from the PC");
        pc.synced();

        assert_eq!(
            settle(&server, &[&mac, &pc]),
            texts(&[("Name", "second, and more from the PC")])
        );
    }

    #[test]
    fn a_first_push_whose_answer_was_lost_does_not_make_the_text_twice() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        mac.keep("Name", "text");
        mac.line.lose.set(1);
        assert!(mac.sync().failure.is_some());

        assert_eq!(settle(&server, &[&mac, &pc]), texts(&[("Name", "text")]));
        assert_eq!(server.log.borrow().len(), 1);
    }

    #[test]
    fn a_removed_text_leaves_the_other_library_and_frees_its_working_copy() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        let id = mac.keep("Name", "text");
        settle(&server, &[&mac, &pc]);
        let copy = pc.store.open_item(&id).unwrap();
        pc.store
            .save_buffer(&copy.id, "text, edited in a tab")
            .unwrap();

        mac.store.remove_item(&id).unwrap();
        mac.synced();
        assert!(pc.synced());

        assert!(settle(&server, &[&mac, &pc]).is_empty());
        let tabs = pc.store.open_buffers().unwrap();
        let tab = tabs.iter().find(|tab| tab.id == copy.id).unwrap();
        assert_eq!(tab.content, "text, edited in a tab");
        assert!(tab.link.is_none());
        let kept: String = pc
            .store
            .connection()
            .query_row("SELECT content FROM items WHERE id = ?1", [&id], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(kept, "text");
    }

    #[test]
    fn an_edit_wins_over_a_removal_whichever_reaches_the_server_first() {
        for edit_first in [false, true] {
            let server = Fake::new();
            let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
            let id = mac.keep("Name", "text");
            settle(&server, &[&mac, &pc]);

            mac.store.remove_item(&id).unwrap();
            pc.rewrite(&id, "edited on the PC");
            if edit_first {
                pc.synced();
            }

            assert_eq!(
                settle(&server, &[&mac, &pc]),
                texts(&[("Name", "edited on the PC")]),
                "edit first: {edit_first}"
            );
        }
    }

    #[test]
    fn a_text_removed_on_both_devices_stays_removed() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        let id = mac.keep("Name", "text");
        settle(&server, &[&mac, &pc]);

        mac.store.remove_item(&id).unwrap();
        pc.store.remove_item(&id).unwrap();

        assert!(settle(&server, &[&mac, &pc]).is_empty());
        assert!(server.head(&id).unwrap().deleted);
    }

    #[test]
    fn a_text_kept_and_removed_before_any_round_is_never_sent() {
        let server = Fake::new();
        let mac = device(&server, "Mac");
        let id = mac.keep("Name", "text");
        mac.store.remove_item(&id).unwrap();

        mac.synced();

        assert!(server.log.borrow().is_empty());
    }

    #[test]
    fn a_device_offline_keeps_working_and_catches_up() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        pc.line.offline.set(true);
        pc.keep("From the PC", "kept offline");
        mac.keep("From the Mac", "kept online");
        mac.synced();

        assert!(matches!(
            pc.sync().failure,
            Some(Failure::Remote(RemoteError::Unreachable(_)))
        ));
        assert_eq!(pc.library(), texts(&[("From the PC", "kept offline")]));

        pc.line.offline.set(false);
        assert_eq!(settle(&server, &[&mac, &pc]).len(), 2);
    }

    #[test]
    fn a_feed_longer_than_a_page_is_read_to_its_end() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        for index in 0..7 {
            mac.keep(&format!("Text {index}"), "text");
        }
        mac.synced();

        let round = cycle_by(&pc.store, &pc.line, "PC", &LIMITS, 3);

        assert!(round.failure.is_none() && round.touched.library);
        assert_eq!(pc.library().len(), 7);
        // Three pages of texts, and one empty page of each other collection.
        assert_eq!(pc.line.pulls.get(), 3 + Collection::ALL.len() - 1);
        assert_eq!(pc.store.sync_cursor(Collection::Items).unwrap(), 7);
    }

    #[test]
    fn changes_are_sent_in_requests_the_server_takes() {
        let server = Fake::new();
        let mac = device(&server, "Mac");
        for index in 0..5 {
            mac.keep(&format!("Text {index}"), &"x".repeat(400));
        }
        let small = Limits {
            payload_bytes: 1 << 20,
            request_bytes: 1500,
            changes_per_request: 4,
        };

        let round = cycle_by(&mac.store, &mac.line, "Mac", &small, PAGE);

        assert!(round.failure.is_none());
        assert_eq!(server.library().len(), 5);
    }

    #[test]
    fn a_text_the_server_refuses_as_too_large_waits_and_is_tried_again_when_asked() {
        let server = Fake::new();
        server.payload_bytes.set(200);
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        let id = mac.keep("Large", &"x".repeat(300));
        mac.keep("Small", "text");

        mac.synced();
        mac.synced();

        assert_eq!(server.library(), texts(&[("Small", "text")]));
        assert_eq!(mac.store.sync_standing().unwrap(), (0, 1));
        let pushes = server.log.borrow().len();

        mac.rewrite(&id, "short now");
        mac.synced();
        assert_eq!(server.log.borrow().len(), pushes);

        mac.store.sync_forgive().unwrap();
        assert_eq!(settle(&server, &[&mac, &pc]).len(), 2);
        assert_eq!(mac.store.sync_standing().unwrap(), (0, 0));
    }

    fn written_by_a_later_client(
        id: &str,
        change: &str,
        parent: Option<&str>,
        generation: i64,
    ) -> Change {
        Change {
            seq: 0,
            collection: "items".into(),
            id: id.into(),
            change: change.into(),
            parent: parent.map(str::to_owned),
            generation,
            deleted: false,
            schema: 2,
            encoding: "json".into(),
            payload: json!({ "title": "a later shape" }).to_string(),
        }
    }

    #[test]
    fn a_change_this_copy_cannot_read_is_set_aside_and_the_feed_goes_on() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        let id = mac.keep("Name", "text");
        settle(&server, &[&mac, &pc]);
        let head = server.head(&id).unwrap();
        server.accept(written_by_a_later_client(
            &id,
            "later",
            Some(&head.change),
            2,
        ));
        pc.keep("After it", "still arrives");
        pc.synced();

        assert!(mac.synced());

        assert_eq!(
            mac.library(),
            texts(&[("After it", "still arrives"), ("Name", "text")])
        );
        assert_eq!(mac.store.sync_standing().unwrap(), (1, 0));

        // What the device does to the record meanwhile is not pushed over
        // a version it has not read.
        mac.rewrite(&id, "edited under the held change");
        mac.synced();
        assert_eq!(server.head(&id).unwrap().change, "later");
    }

    #[test]
    fn a_member_this_copy_does_not_know_survives_its_own_edit() {
        let server = Fake::new();
        let mac = device(&server, "Mac");
        server.accept(Change {
            seq: 0,
            collection: "items".into(),
            id: "from-a-later-client".into(),
            change: "c1".into(),
            parent: None,
            generation: 1,
            deleted: false,
            schema: 1,
            encoding: "json".into(),
            payload: json!({ "name": "Name", "content": "text", "keyword": ";env" }).to_string(),
        });

        assert!(mac.synced());
        assert_eq!(
            mac.waiting(),
            0,
            "a payload that leaves members out looked changed"
        );

        mac.rename("from-a-later-client", "Renamed");
        mac.synced();

        let pushed: Value =
            serde_json::from_str(&server.head("from-a-later-client").unwrap().payload).unwrap();
        assert_eq!(
            pushed,
            json!({ "name": "Renamed", "content": "text", "keyword": ";env" })
        );
    }

    #[test]
    fn after_a_restore_a_device_stops_and_then_puts_back_what_the_server_lost() {
        let server = Fake::new();
        let (mac, pc) = (device(&server, "Mac"), device(&server, "PC"));
        let id = mac.keep("Name", "first");
        settle(&server, &[&mac, &pc]);
        let backup = server.log.borrow().len();

        mac.rewrite(&id, "second");
        mac.keep("Kept after the backup", "text");
        settle(&server, &[&mac, &pc]);
        mac.rewrite(&id, "third");
        mac.synced();

        // The PC holds "second", the Mac "third", and the server is back at "first".
        server.restore(backup);
        for device in [&mac, &pc] {
            assert!(matches!(
                device.sync().failure,
                Some(Failure::Remote(RemoteError::Moved(Server { epoch: 2, .. })))
            ));
        }
        assert_eq!(mac.store.item(&id).unwrap().unwrap().content, "third");

        // The older device is the first to go on.
        for device in [&pc, &mac] {
            device.store.sync_take_epoch(2).unwrap();
            device.line.epoch.set(2);
        }
        pc.synced();

        assert_eq!(
            settle(&server, &[&pc, &mac]),
            texts(&[("Kept after the backup", "text"), ("Name", "third")])
        );
    }

    #[test]
    fn two_libraries_that_meet_on_a_new_server_become_one() {
        let (old, new) = (Fake::new(), Fake::new());
        let mac = device(&old, "Mac");
        let shared = mac.keep("Shared", "the same on both");
        mac.keep("Only on the Mac", "text");
        mac.synced();

        // The Mac moves to a server that already holds the PC's library,
        // and with it a record under the same id.
        let pc = device(&new, "PC");
        pc.keep("Only on the PC", "text");
        pc.synced();
        new.accept(Change {
            seq: 0,
            ..old.head(&shared).unwrap()
        });
        pc.synced();

        let moved = Device {
            name: "Mac",
            line: Line {
                server: &new,
                epoch: Cell::new(1),
                offline: Cell::new(false),
                lose: Cell::new(0),
                pulls: Cell::new(0),
            },
            store: mac.store,
        };
        moved
            .store
            .sync_connect(&Link {
                url: "https://other.example".into(),
                token: "token".into(),
                server: Server {
                    instance: "another".into(),
                    epoch: 1,
                },
                device: "Mac".into(),
                limits: LIMITS,
            })
            .unwrap();

        assert_eq!(
            settle(&new, &[&moved, &pc]),
            texts(&[
                ("Only on the Mac", "text"),
                ("Only on the PC", "text"),
                ("Shared", "the same on both"),
            ])
        );
    }
}
