// How a record that changed on this device meets a version of it that
// changed elsewhere. docs/protocol.md, "Applying a change from the feed",
// rule 7. Nothing here reads a database.

use serde_json::Value;

use crate::records::Members;

#[derive(Debug, PartialEq)]
pub struct Merged {
    // What the record holds from now on. None: it is gone.
    pub record: Option<Members>,
    // The device's own record, to be kept as a new record of its own: both
    // sides wrote the text, differently.
    pub copy: Option<Members>,
    // The other side's value replaced one of the device's, other than the text.
    pub overrode: bool,
}

// What becomes of the record's text when both sides wrote it.
#[derive(Clone, Copy)]
pub enum Text<'a> {
    // The other side's stays and the device's becomes a record of its own.
    Apart(&'a str),
    // Both stay in the record, the device's under a line that says whose it is.
    Joined { key: &'a str, mark: &'a str },
    // The collection has no text.
    None,
}

// `base` is what both sides started from, None when there was nothing or a
// deletion. `local` and `remote` are None when that side holds a deletion.
pub fn merge(
    base: Option<&Members>,
    local: Option<&Members>,
    remote: Option<&Members>,
    text: Text,
) -> Merged {
    let settled = |record: Option<&Members>| Merged {
        record: record.cloned(),
        copy: None,
        overrode: false,
    };
    let (local, remote) = match (local, remote) {
        (None, None) => return settled(None),
        // Deleted here. A change elsewhere wins over the deletion.
        (None, Some(remote)) => {
            return settled((base != Some(remote)).then_some(remote));
        }
        // Deleted elsewhere. What this device holds wins over the deletion.
        (Some(local), None) => return settled(Some(local)),
        (Some(local), Some(remote)) => (local, remote),
    };

    let mut record = Members::new();
    let mut overrode = false;
    let keys = base
        .into_iter()
        .flat_map(Members::keys)
        .chain(local.keys())
        .chain(remote.keys());
    for key in keys {
        if record.contains_key(key) {
            continue;
        }
        let was = base.and_then(|base| base.get(key));
        let (here, there) = (local.get(key), remote.get(key));
        let joined;
        let taken = if here == was {
            there
        } else if there == was || here == there {
            here
        } else if let Text::Joined { key: name, mark } = text
            && key == name
        {
            joined = Value::String(join(there, here, mark));
            Some(&joined)
        } else if matches!(text, Text::Apart(name) if key == name) {
            return Merged {
                record: Some(remote.clone()),
                copy: Some(local.clone()),
                overrode: false,
            };
        } else {
            overrode = true;
            there
        };
        if let Some(value) = taken {
            record.insert(key.clone(), value.clone());
        }
    }
    Merged {
        record: Some(record),
        copy: None,
        overrode,
    }
}

// Two texts as one. A side that holds the other whole is enough by itself.
fn join(there: Option<&Value>, here: Option<&Value>, mark: &str) -> String {
    let text = |value: Option<&Value>| value.and_then(Value::as_str).unwrap_or_default().to_owned();
    let (there, here) = (text(there), text(here));
    if there.contains(here.trim()) {
        there
    } else if here.contains(there.trim()) {
        here
    } else {
        format!("{}\n\n{mark}\n{here}", there.trim_end())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn members(value: Value) -> Members {
        value.as_object().unwrap().clone()
    }

    fn item(name: &str, content: &str, color: Option<&str>) -> Members {
        members(json!({ "name": name, "content": content, "color": color }))
    }

    fn merged(base: Option<&Members>, local: Option<&Members>, remote: Option<&Members>) -> Merged {
        merge(base, local, remote, Text::Apart("content"))
    }

    #[test]
    fn two_notes_are_joined_and_every_other_member_is_still_merged() {
        let task = |title: &str, note: Value, state: &str| {
            members(json!({ "title": title, "note": note, "state": state }))
        };
        let text = Text::Joined {
            key: "note",
            mark: "— Mac",
        };
        let base = task("Title", json!("start"), "open");
        let local = task("Title", json!("mine"), "done");
        let remote = task("Renamed", json!("theirs"), "open");

        let result = merge(Some(&base), Some(&local), Some(&remote), text);
        assert_eq!(
            result.record,
            Some(task("Renamed", json!("theirs\n\n— Mac\nmine"), "done"))
        );
        assert!(result.copy.is_none() && !result.overrode);

        let longer = task("Title", json!("theirs, and more"), "open");
        let shorter = task("Title", json!("theirs"), "open");
        for (local, remote) in [(&longer, &shorter), (&shorter, &longer)] {
            let result = merge(Some(&base), Some(local), Some(remote), text);
            assert_eq!(result.record.as_ref(), Some(&longer));
        }
    }

    #[test]
    fn each_side_keeps_what_only_it_changed() {
        let base = item("Name", "text", None);
        let local = item("Renamed here", "text", None);
        let remote = item("Name", "text, edited there", Some("blue"));

        let result = merged(Some(&base), Some(&local), Some(&remote));

        assert_eq!(
            result,
            Merged {
                record: Some(item("Renamed here", "text, edited there", Some("blue"))),
                copy: None,
                overrode: false,
            }
        );
    }

    #[test]
    fn the_same_change_on_both_sides_is_no_conflict() {
        let base = item("Name", "text", None);
        let both = item("Name", "the same new text", Some("green"));

        let result = merged(Some(&base), Some(&both), Some(&both));

        assert_eq!(result.record, Some(both));
        assert!(result.copy.is_none() && !result.overrode);
    }

    #[test]
    fn two_texts_leave_the_record_to_the_other_side_and_keep_this_one_as_a_copy() {
        let base = item("Name", "text", None);
        let local = item("Renamed here", "written here", Some("rose"));
        let remote = item("Name", "written there", Some("blue"));

        let result = merged(Some(&base), Some(&local), Some(&remote));

        assert_eq!(result.record, Some(remote));
        assert_eq!(result.copy, Some(local));
        assert!(!result.overrode);
    }

    #[test]
    fn two_values_of_another_member_go_to_the_other_side_and_say_so() {
        let base = item("Name", "text", None);
        let local = item("Named here", "text, edited here", None);
        let remote = item("Named there", "text", None);

        let result = merged(Some(&base), Some(&local), Some(&remote));

        assert_eq!(
            result.record,
            Some(item("Named there", "text, edited here", None))
        );
        assert!(result.copy.is_none() && result.overrode);
    }

    #[test]
    fn a_member_this_device_does_not_know_is_merged_like_any_other() {
        let base = members(json!({ "name": "Name", "content": "text", "later": 1 }));
        let local = members(json!({ "name": "Renamed", "content": "text", "later": 1 }));
        let remote = members(json!({ "name": "Name", "content": "text", "later": 2, "more": [1] }));

        let result = merged(Some(&base), Some(&local), Some(&remote));

        assert_eq!(
            result.record,
            Some(members(
                json!({ "name": "Renamed", "content": "text", "later": 2, "more": [1] })
            ))
        );
    }

    #[test]
    fn a_member_one_side_dropped_stays_dropped_unless_the_other_changed_it() {
        let base = members(json!({ "name": "Name", "content": "text", "group": "Blocks" }));
        let dropped = members(json!({ "name": "Name", "content": "text" }));
        let regrouped = members(json!({ "name": "Name", "content": "text", "group": "Templates" }));

        let quiet = merged(Some(&base), Some(&dropped), Some(&base));
        let loud = merged(Some(&base), Some(&dropped), Some(&regrouped));

        assert_eq!(quiet.record, Some(dropped));
        assert_eq!(loud.record, Some(regrouped));
        assert!(loud.overrode);
    }

    #[test]
    fn an_edit_wins_over_a_deletion_whichever_side_made_it() {
        let base = item("Name", "text", None);
        let edited = item("Name", "text, edited", None);

        let deleted_there = merged(Some(&base), Some(&edited), None);
        let deleted_here = merged(Some(&base), None, Some(&edited));

        assert_eq!(deleted_there.record, Some(edited.clone()));
        assert_eq!(deleted_here.record, Some(edited));
        assert!(deleted_there.copy.is_none() && deleted_here.copy.is_none());
    }

    #[test]
    fn a_deletion_stands_when_the_other_side_changed_nothing() {
        let base = item("Name", "text", None);

        assert_eq!(merged(Some(&base), None, Some(&base)).record, None);
        assert_eq!(merged(Some(&base), None, None).record, None);
    }

    #[test]
    fn with_nothing_to_start_from_equal_records_agree_and_two_texts_make_a_copy() {
        let here = item("Name", "written here", None);
        let there = item("Name", "written there", None);

        let same = merged(None, Some(&here), Some(&here));
        let apart = merged(None, Some(&here), Some(&there));

        assert_eq!(same.record, Some(here.clone()));
        assert!(same.copy.is_none() && !same.overrode);
        assert_eq!(apart.record, Some(there));
        assert_eq!(apart.copy, Some(here));
    }

    #[test]
    fn a_record_brought_back_here_survives_a_second_deletion_there() {
        let back = item("Name", "back again", None);

        assert_eq!(merged(None, Some(&back), None).record, Some(back));
    }
}
