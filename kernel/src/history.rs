//! When each thing changed: what `GET /history` needs to answer without reading the whole log.
//!
//! A change counts from when it was written. Data that carries `as_of` (ms) says that it was true since
//! then already; it is believed as far as it fits: not before the change ahead of it, nor after the writing.

use crate::contract::WorldEvent;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use serde_json::value::RawValue;
use std::collections::{BTreeMap, HashMap, HashSet};

/// The most points in one answer. The newest stay.
pub const MAX_POINTS: usize = 20_000;

/// What the index keeps of one event.
#[derive(Debug)]
pub struct Change {
    pub object_id: String,
    kind: String,
    at: u64,
}

// A line of the log, down to what is asked of its object. Everything else in it is passed over.
#[derive(Deserialize)]
struct Line<T> {
    event: Event<T>,
}
#[derive(Deserialize)]
struct Event<T> {
    payload: Payload<T>,
}
#[derive(Deserialize)]
struct Payload<T> {
    object: T,
}
#[derive(Deserialize)]
struct Outline {
    kind: String,
    data: OutlineData,
}
#[derive(Deserialize)]
struct OutlineData {
    as_of: Option<Value>,
}
#[derive(Deserialize)]
struct Whole<'a> {
    #[serde(borrow)]
    data: BTreeMap<String, &'a RawValue>,
}

/// Whether an event of this kind says what an object is from now on.
pub fn writes(event_kind: &str) -> bool {
    matches!(event_kind, "object.created" | "object.updated")
}

impl Change {
    fn new(object_id: &str, kind: String, occurred: u64, as_of: Option<&Value>) -> Self {
        let at = as_of.and_then(Value::as_u64).unwrap_or(occurred).min(occurred);
        Self { object_id: object_id.to_string(), kind, at }
    }

    pub fn of(event: &WorldEvent) -> Option<Self> {
        let object = event.payload.get("object").filter(|_| writes(&event.kind))?;
        let kind = object.get("kind")?.as_str()?.to_string();
        let as_of = object.get("data").and_then(|data| data.get("as_of"));
        Some(Self::new(event.object_id.as_deref()?, kind, event.occurred_at_ms, as_of))
    }

    /// From a line of the log about an event that [`writes`].
    pub fn in_line(line: &[u8], object_id: &str, occurred: u64) -> Option<Self> {
        let object = serde_json::from_slice::<Line<Outline>>(line).ok()?.event.payload.object;
        Some(Self::new(object_id, object.kind, occurred, object.data.as_of.as_ref()))
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Moment {
    at: u64,
    seq: u64,
}

/// One question. Without `kinds` it is about `object` of whatever kind.
#[derive(Debug, Default)]
pub struct Question {
    pub kinds: Vec<String>,
    pub object: Option<String>,
    pub since: u64,
    pub until: Option<u64>,
    /// At most one point for each object in this many ms, counted from `since`.
    pub step: Option<u64>,
    pub fields: Option<HashSet<String>>,
}

#[derive(Debug, PartialEq)]
pub struct Found<'a> {
    pub id: &'a str,
    pub at: u64,
    pub seq: u64,
}

/// Which change of which object was when: kind -> object -> its changes, the oldest first.
#[derive(Default)]
pub struct History {
    kinds: HashMap<String, HashMap<String, Vec<Moment>>>,
}

impl History {
    pub fn add(&mut self, seq: u64, change: Change) {
        let all = self.kinds.entry(change.kind).or_default().entry(change.object_id).or_default();
        let at = change.at.max(all.last().map_or(0, |m| m.at));
        all.push(Moment { at, seq });
    }

    /// Nothing is known any more of what came before this event.
    pub fn forget(&mut self, first: u64) {
        for objects in self.kinds.values_mut() {
            objects.retain(|_, all| {
                all.drain(..all.partition_point(|m| m.seq < first));
                !all.is_empty()
            });
        }
    }

    /// The points that answer the question, the oldest first; when the first of all points that were asked
    /// for is; and whether there were too many. An object that changed in the window, or is `there` now,
    /// also has its last point before the window: a difference can be made from it.
    pub fn find(&self, q: &Question, there: impl Fn(&str) -> bool) -> (Vec<Found<'_>>, Option<u64>, bool) {
        let until = q.until.unwrap_or(u64::MAX);
        let mut found = Vec::new();
        let mut from: Option<u64> = None;
        let mut look = |id, all: &[Moment]| {
            from = from.into_iter().chain(all.first().map(|m| m.at)).min();
            let start = all.partition_point(|m| m.at < q.since);
            let inside = &all[start..all.partition_point(|m| m.at <= until).max(start)];
            let before = all[..start].last().filter(|_| !inside.is_empty() || there(id));
            found.extend(before.map(|m| Found { id, at: m.at, seq: m.seq }));
            let slot = |m: &Moment| q.step.map(|step| (m.at - q.since) / step.max(1));
            for (i, m) in inside.iter().enumerate() {
                if q.step.is_none() || inside.get(i + 1).is_none_or(|next| slot(next) != slot(m)) {
                    found.push(Found { id, at: m.at, seq: m.seq });
                }
            }
        };
        for (kind, objects) in &self.kinds {
            if !(q.kinds.contains(kind) || q.kinds.is_empty() && q.object.is_some()) {
                continue;
            }
            match &q.object {
                Some(id) => objects.get_key_value(id).into_iter().for_each(|(id, all)| look(id.as_str(), all)),
                None => objects.iter().for_each(|(id, all)| look(id.as_str(), all)),
            }
        }
        found.sort_unstable_by_key(|f| (f.at, f.seq));
        let more = found.len() > MAX_POINTS;
        found.drain(..found.len().saturating_sub(MAX_POINTS));
        (found, from, more)
    }
}

/// One object as it was after a change, as JSON.
#[derive(Serialize)]
struct Point<'a> {
    id: &'a str,
    at: u64,
    data: BTreeMap<String, &'a RawValue>,
}

/// Adds the point whose line of the log this is to a JSON list. The values are passed on as they stand there.
pub fn add_point(list: &mut Vec<u8>, found: &Found, line: &[u8], fields: Option<&HashSet<String>>) -> serde_json::Result<()> {
    let mut data = serde_json::from_slice::<Line<Whole>>(line)?.event.payload.object.data;
    // How it is drawn is not what happened to it, and it is long.
    data.retain(|name, _| name != "face" && name != "face_by" && fields.is_none_or(|f| f.contains(name)));
    if !list.is_empty() {
        list.push(b',');
    }
    serde_json::to_writer(list, &Point { id: found.id, at: found.at, data })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn history(changes: &[(&str, &str, u64)]) -> History {
        let mut all = History::default();
        for (i, (kind, id, at)) in changes.iter().enumerate() {
            all.add(i as u64 + 1, Change { object_id: id.to_string(), kind: kind.to_string(), at: *at });
        }
        all
    }
    fn ask(all: &History, q: Question) -> (Vec<u64>, Option<u64>) {
        let (found, from, more) = all.find(&q, |id| id == "there");
        assert!(!more);
        (found.iter().map(|f| f.seq).collect(), from)
    }

    #[test]
    fn a_window_has_what_changed_in_it_and_the_point_before() {
        let all = history(&[("run", "a", 10), ("run", "over", 11), ("run", "there", 12), ("lamp", "l", 13), ("run", "a", 20), ("run", "a", 30), ("run", "a", 40)]);
        let run = || Question { kinds: vec!["run".into()], ..Default::default() };
        assert_eq!(ask(&all, run()), (vec![1, 2, 3, 5, 6, 7], Some(10)));
        assert_eq!(ask(&all, Question { since: 25, until: Some(30), ..run() }), (vec![3, 5, 6], Some(10)), "`over` neither changed nor is there");
        assert_eq!(ask(&all, Question { since: 20, ..run() }), (vec![1, 3, 5, 6, 7], Some(10)), "a point at the start is inside");
        assert_eq!(ask(&all, Question { since: 15, step: Some(16), ..run() }), (vec![1, 3, 6, 7], Some(10)), "the last of each step, counted from the start");
        assert_eq!(ask(&all, Question { since: 50, until: Some(3), ..run() }), (vec![3], Some(10)), "a window that ends before it starts");
        assert_eq!(ask(&all, Question { object: Some("l".into()), ..run() }), (vec![], None), "of another kind than was asked");
        assert_eq!(ask(&all, Question { object: Some("l".into()), ..Default::default() }), (vec![4], Some(13)));
        assert_eq!(ask(&all, Question::default()), (vec![], None));
    }

    #[test]
    fn too_many_points_leave_out_the_oldest() {
        let mut all = History::default();
        for i in 0..MAX_POINTS as u64 + 5 {
            all.add(i + 1, Change { object_id: "a".into(), kind: "run".into(), at: i });
        }
        let (found, _, more) = all.find(&Question { kinds: vec!["run".into()], ..Default::default() }, |_| true);
        assert_eq!((found.len(), found[0].seq, more), (MAX_POINTS, 6, true));
    }
}
