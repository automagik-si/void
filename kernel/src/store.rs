//! Keeps one world on disk, so it survives a restart.
//!
//! - `void-kernel-log.jsonl` holds every event, one line each, and is only added to. Only [`Store::forget`]
//!   takes events away, the oldest ones, when the owner wants no longer a memory. A change is on disk here before it is answered, so its cost does not grow with the world.
//! - `void-kernel-world.json` is the world as it was after one of those events, written now and then.
//!
//! Opening a world reads the second file and replays the events that came after it. The first format
//! kept everything, events too, in `void-kernel-world.json`; such a world is carried over when opened.
//!
//! The world file also says from which event on the log may begin (`log_from`). Forgetting writes that first,
//! with a world that no longer needs the older events, and then puts a shorter log in the place of the long
//! one. So whenever it is interrupted, the log begins there or earlier; one that begins later is damaged.
//!
//! Events do not stay in memory. The store only remembers where each one ends in the log, and which
//! ones are about which object, and reads them back when asked.

use crate::WorldKernel;
use crate::contract::{CapabilityGrant, WorldEvent};
use crate::federation::{FederationState, GovernanceConstitution, PeerLink, VisitorRecord};
use crate::history::{Change, History, Question, add_point, writes};
use crate::server::OntologyType;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::os::unix::fs::FileExt;
use std::path::{Path, PathBuf};

const FORMAT: u32 = 2;
/// The whole world, with its events, in one file.
const ONE_FILE_FORMAT: u32 = 1;
/// The world is written again when the log grew by this much, or by the size of the world if that is
/// more. So writing it costs each change a fixed share, however big the world is.
const SNAPSHOT_EVERY: u64 = 8 * 1024 * 1024;
/// How much of the log one question reads at most.
const MAX_READ: u64 = 16 * 1024 * 1024;

#[derive(Deserialize)]
pub struct SavedWorld {
    pub format: u32,
    pub kernel: WorldKernel,
    pub federation: FederationState,
    pub ontology: BTreeMap<String, OntologyType>,
    /// The log begins with this event or an earlier one.
    #[serde(default = "first_event")]
    pub log_from: u64,
}

fn first_event() -> u64 {
    1
}

#[derive(Serialize)]
struct SavedWorldRef<'a> {
    format: u32,
    kernel: &'a WorldKernel,
    federation: &'a FederationState,
    ontology: &'a BTreeMap<String, OntologyType>,
    log_from: u64,
}

/// One line of the log. An event tells all it changed, except for these two.
#[derive(Serialize)]
struct LineRef<'a> {
    event: &'a WorldEvent,
    #[serde(skip_serializing_if = "Option::is_none")]
    constitution: Option<&'a GovernanceConstitution>,
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    capabilities: &'a [CapabilityGrant],
}

#[derive(Deserialize)]
struct Line {
    event: WorldEvent,
    constitution: Option<GovernanceConstitution>,
    #[serde(default)]
    capabilities: Vec<CapabilityGrant>,
}

/// The part of a line the index needs.
#[derive(Deserialize)]
struct LineHead {
    event: EventHead,
}

#[derive(Deserialize)]
struct EventHead {
    seq: u64,
    kind: String,
    object_id: Option<String>,
    occurred_at_ms: u64,
}

pub struct Store {
    dir: PathBuf,
    file: PathBuf,
    log: PathBuf,
    /// The open log, for reading.
    reader: Option<File>,
    /// The first event in the log, or the next one to come when it holds none.
    first: u64,
    /// Where the line of each event ends in the log, from `first` on.
    ends: Vec<u64>,
    /// The events about each object, oldest first.
    by_object: HashMap<String, Vec<u64>>,
    /// When the objects of each kind changed.
    history: History,
    /// How many of the kernel's grants are on disk.
    grants_saved: usize,
    /// How long the log was when the world was last written, and how big the world was.
    snapshot_at: u64,
    snapshot_size: u64,
    /// Held for the life of the process, so two kernels never write the same world.
    _lock: File,
}

impl Store {
    pub fn open(dir: &Path) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        let lock = File::create(dir.join("void-kernel.lock"))?;
        lock.try_lock().map_err(|e| {
            io::Error::other(format!(
                "{} is in use by another void-kernel ({e})",
                dir.display()
            ))
        })?;
        let log = dir.join("void-kernel-log.jsonl");
        let _ = fs::remove_file(log.with_extension("next")); // left by an interruption, with what may have to be forgotten
        Ok(Self {
            dir: dir.to_path_buf(),
            file: dir.join("void-kernel-world.json"),
            log,
            reader: None,
            first: 1,
            ends: Vec::new(),
            by_object: HashMap::new(),
            history: History::default(),
            grants_saved: 0,
            snapshot_at: 0,
            snapshot_size: 0,
            _lock: lock,
        })
    }

    /// The saved world, or `None` when this directory has never held one. A world in the first format
    /// comes with its events; [`Store::start_log`] moves them to the log.
    pub fn load(&mut self) -> io::Result<Option<SavedWorld>> {
        let raw = match fs::read(&self.file) {
            Ok(raw) => raw,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                return match fs::metadata(&self.log) {
                    Ok(log) if log.len() > 0 => {
                        Err(unreadable(&self.file, "it is missing, but its log is here"))
                    }
                    _ => Ok(None),
                };
            }
            Err(e) => return Err(e),
        };
        let mut saved: SavedWorld =
            serde_json::from_slice(&raw).map_err(|e| unreadable(&self.file, e))?;
        match saved.format {
            ONE_FILE_FORMAT => {}
            FORMAT => self.read_log(&mut saved)?,
            other => {
                return Err(unreadable(
                    &self.file,
                    format!("format {other} is not {FORMAT}"),
                ));
            }
        }
        Ok(Some(saved))
    }

    /// Index the whole log, and replay what came after the world was written.
    fn read_log(&mut self, saved: &mut SavedWorld) -> io::Result<()> {
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .open(&self.log)
            .map_err(|e| unreadable(&self.log, e))?;
        let size = file.metadata()?.len();
        self.first = saved.log_from;
        let mut log = BufReader::new(&file);
        let in_world = saved.kernel.events_before;
        let mut line = Vec::new();
        loop {
            line.clear();
            let start = self.log_len();
            let end = start + log.read_until(b'\n', &mut line)? as u64;
            if end == start {
                break;
            }
            if start == 0
                && let Ok(earlier) = serde_json::from_slice::<LineHead>(&line)
                && (1..saved.log_from).contains(&earlier.event.seq)
            {
                self.first = earlier.event.seq; // forgetting was interrupted
            }
            let seq = self.head() + 1;
            let whole = line.ends_with(b"\n");
            let (head, change) = if whole && seq <= in_world {
                (
                    serde_json::from_slice::<LineHead>(&line).map(|l| l.event),
                    None,
                )
            } else {
                match serde_json::from_slice::<Line>(&line) {
                    Ok(l) => (
                        Ok(EventHead {
                            seq: l.event.seq,
                            kind: l.event.kind.clone(),
                            object_id: l.event.object_id.clone(),
                            occurred_at_ms: l.event.occurred_at_ms,
                        }),
                        Some(l),
                    ),
                    Err(e) => (Err(e), None),
                }
            };
            let head = match head {
                Ok(head) if whole => head,
                // The kernel stopped while it wrote this line, so its change was never answered.
                _ if end == size && seq > in_world => {
                    eprintln!(
                        "void-kernel drops an unfinished change at the end of {}",
                        self.log.display()
                    );
                    file.set_len(start)?;
                    file.sync_all()?;
                    break;
                }
                Ok(_) => return Err(unreadable(&self.log, format!("event {seq} is cut short"))),
                Err(e) => return Err(unreadable(&self.log, format!("event {seq}: {e}"))),
            };
            if head.seq != seq {
                return Err(unreadable(
                    &self.log,
                    format!("event {} is where event {seq} should be", head.seq),
                ));
            }
            let id = head.object_id.as_deref().filter(|_| writes(&head.kind));
            let written = id.and_then(|id| Change::in_line(&line, id, head.occurred_at_ms));
            if let Some(change) = change {
                saved
                    .replay(change)
                    .map_err(|why| unreadable(&self.log, format!("event {seq}: {why}")))?;
            }
            self.index(head.object_id, written, end);
        }
        if self.head() < in_world {
            let why = format!(
                "it ends at event {}, but the world is at {in_world}",
                self.head()
            );
            return Err(unreadable(&self.log, why));
        }
        self.reader = Some(file);
        Ok(())
    }

    /// Begin the log, with the events a world in the first format brings along. Until the world is
    /// written in the new format, opening it does this again.
    pub fn start_log(&mut self, kernel: &mut WorldKernel) -> io::Result<()> {
        let (lines, ends) = write_lines(&kernel.events, 0, None, &[])?;
        self.replace(&self.log, &lines)?;
        self.reader = Some(File::open(&self.log)?);
        self.saved(kernel, ends);
        Ok(())
    }

    /// Put the kernel's new events on disk and let go of them. When this fails, nothing was added.
    pub fn append(
        &mut self,
        kernel: &mut WorldKernel,
        constitution: Option<&GovernanceConstitution>,
    ) -> io::Result<()> {
        let start = self.log_len();
        let grants = &kernel.capabilities[self.grants_saved..];
        let (lines, ends) = write_lines(&kernel.events, start, constitution, grants)?;
        // Opened by its name every time, so a log that was taken away is noticed.
        let mut log = OpenOptions::new().write(true).open(&self.log)?;
        match log.metadata()?.len().cmp(&start) {
            Ordering::Equal => {}
            Ordering::Greater => log.set_len(start)?, // what an earlier failure left behind
            Ordering::Less => return Err(unreadable(&self.log, "it became shorter")),
        }
        log.seek(SeekFrom::Start(start))?;
        if let Err(e) = log.write_all(&lines).and_then(|()| log.sync_data()) {
            let _ = log.set_len(start);
            return Err(e);
        }
        self.saved(kernel, ends);
        Ok(())
    }

    pub fn snapshot_due(&self) -> bool {
        self.log_len() - self.snapshot_at > SNAPSHOT_EVERY.max(self.snapshot_size)
    }

    /// Write the world as it is now. Its events must be in the log already.
    pub fn snapshot(
        &mut self,
        kernel: &WorldKernel,
        federation: &FederationState,
        ontology: &BTreeMap<String, OntologyType>,
    ) -> io::Result<()> {
        self.write_world(kernel, federation, ontology, self.first)
    }

    /// Take away the events written before `before` (ms), for good. The world as it is stays whole, and every
    /// other event keeps its number. Gives how many went. After an error either all of them are still here, or
    /// they are gone and only the folder could not be made sure of.
    pub fn forget(
        &mut self,
        before: u64,
        kernel: &WorldKernel,
        federation: &FederationState,
        ontology: &BTreeMap<String, OntologyType>,
    ) -> io::Result<u64> {
        let mut log = BufReader::new(File::open(&self.log)?);
        let mut line = Vec::new();
        let mut gone = 0;
        while gone < self.ends.len() {
            line.clear();
            log.read_until(b'\n', &mut line)?;
            if serde_json::from_slice::<LineHead>(&line)?.event.occurred_at_ms >= before {
                break;
            }
            gone += 1;
        }
        if gone == 0 {
            return Ok(0);
        }
        let (first, cut) = (self.first + gone as u64, self.ends[gone - 1]);
        self.write_world(kernel, federation, ontology, first)?;

        let next = self.log.with_extension("next");
        let mut shorter = File::create(&next)?;
        let mut rest = log.into_inner();
        rest.seek(SeekFrom::Start(cut))?;
        let size = self.log_len() - cut;
        if io::copy(&mut rest.take(size), &mut shorter)? != size {
            return Err(unreadable(&self.log, "it became shorter"));
        }
        shorter.sync_all()?;
        let reader = File::open(&next)?;
        fs::rename(&next, &self.log)?;

        // Nothing here can fail: what is in memory must fit the log that is there now.
        self.reader = Some(reader);
        self.first = first;
        self.ends.drain(..gone);
        self.ends.iter_mut().for_each(|end| *end -= cut);
        self.by_object.retain(|_, seqs| {
            seqs.drain(..seqs.partition_point(|&seq| seq < first));
            !seqs.is_empty()
        });
        self.history.forget(first);
        self.snapshot_at = self.log_len();
        File::open(&self.dir)?.sync_all()?;
        Ok(gone as u64)
    }

    fn write_world(
        &mut self,
        kernel: &WorldKernel,
        federation: &FederationState,
        ontology: &BTreeMap<String, OntologyType>,
        log_from: u64,
    ) -> io::Result<()> {
        // Set first, so that after a failure the next try is not at the very next change.
        self.snapshot_at = self.log_len();
        let raw = serde_json::to_vec(&SavedWorldRef {
            format: FORMAT,
            kernel,
            federation,
            ontology,
            log_from,
        })?;
        self.snapshot_size = raw.len() as u64;
        self.replace(&self.file, &raw)?;
        self.grants_saved = kernel.capabilities.len();
        Ok(())
    }

    /// Events after `since`, of one object or of all, oldest first. With `last`, only that many of the
    /// newest. The flag says that more matched than fit in one answer.
    pub fn events(
        &self,
        since: u64,
        object: Option<&str>,
        last: Option<usize>,
    ) -> io::Result<(Vec<WorldEvent>, bool)> {
        let all: Vec<u64>;
        let wanted = match object {
            Some(id) => {
                let seqs = self
                    .by_object
                    .get(id)
                    .map(Vec::as_slice)
                    .unwrap_or_default();
                &seqs[seqs.partition_point(|&seq| seq <= since)..]
            }
            None => {
                all = (since.saturating_add(1).max(self.first)..=self.head()).collect();
                &all
            }
        };
        let mut log = self
            .reader
            .as_ref()
            .ok_or_else(|| unreadable(&self.log, "it is not open"))?;
        let mut size = 0;
        let mut found = Vec::new();
        for i in 0..wanted.len().min(last.unwrap_or(usize::MAX)) {
            let seq = wanted[if last.is_some() {
                wanted.len() - 1 - i
            } else {
                i
            }];
            let start = self.line_start(seq);
            let length = self.line_end(seq) - start;
            size += length;
            if size > MAX_READ && i > 0 {
                break;
            }
            let mut line = vec![0; length as usize];
            log.seek(SeekFrom::Start(start))?;
            log.read_exact(&mut line)?;
            found.push(serde_json::from_slice::<Line>(&line)?.event);
        }
        if last.is_some() {
            found.reverse();
        }
        let more = found.len() < wanted.len();
        Ok((found, more))
    }

    /// See [`History::find`]. The points come as the inside of a JSON list.
    pub fn history(
        &self,
        q: &Question,
        there: impl Fn(&str) -> bool,
    ) -> io::Result<(Vec<u8>, Option<u64>, bool)> {
        let log = self
            .reader
            .as_ref()
            .ok_or_else(|| unreadable(&self.log, "it is not open"))?;
        let (found, from, more) = self.history.find(q, there);
        let (mut points, mut line) = (Vec::new(), Vec::new());
        for one in &found {
            let start = self.line_start(one.seq);
            line.resize((self.line_end(one.seq) - start) as usize, 0);
            log.read_exact_at(&mut line, start)?;
            add_point(&mut points, one, &line, q.fields.as_ref())?;
        }
        Ok((points, from, more))
    }

    fn log_len(&self) -> u64 {
        self.ends.last().copied().unwrap_or(0)
    }

    /// The first event that is still here.
    pub fn first(&self) -> u64 {
        self.first
    }

    /// The last event in the log.
    fn head(&self) -> u64 {
        self.first + self.ends.len() as u64 - 1
    }

    fn line_end(&self, seq: u64) -> u64 {
        self.ends[(seq - self.first) as usize]
    }

    fn line_start(&self, seq: u64) -> u64 {
        if seq == self.first {
            0
        } else {
            self.line_end(seq - 1)
        }
    }

    fn index(&mut self, object_id: Option<String>, change: Option<Change>, end: u64) {
        self.ends.push(end);
        let seq = self.head();
        if let Some(change) = change {
            self.history.add(seq, change);
        }
        if let Some(id) = object_id {
            self.by_object
                .entry(id)
                .or_default()
                .push(seq);
        }
    }

    /// The kernel's events are in the log now.
    fn saved(&mut self, kernel: &mut WorldKernel, ends: Vec<u64>) {
        kernel.events_before = kernel.head_seq();
        for (event, end) in kernel.events.drain(..).zip(ends) {
            let change = Change::of(&event);
            self.index(event.object_id, change, end);
        }
        self.grants_saved = kernel.capabilities.len();
    }

    /// Replace a file in one step.
    fn replace(&self, file: &Path, raw: &[u8]) -> io::Result<()> {
        let next = file.with_extension("next");
        let mut out = File::create(&next)?;
        out.write_all(raw)?;
        out.sync_all()?;
        fs::rename(&next, file)?;
        File::open(&self.dir)?.sync_all()
    }
}

fn unreadable(file: &Path, why: impl std::fmt::Display) -> io::Error {
    io::Error::other(format!("cannot read {}: {why}", file.display()))
}

/// The lines for these events, and where each will end in a log that is `start` long.
fn write_lines(
    events: &[WorldEvent],
    start: u64,
    constitution: Option<&GovernanceConstitution>,
    grants: &[CapabilityGrant],
) -> io::Result<(Vec<u8>, Vec<u64>)> {
    let mut lines = Vec::new();
    let mut ends = Vec::with_capacity(events.len());
    for (i, event) in events.iter().enumerate() {
        let newest = i + 1 == events.len();
        let line = LineRef {
            event,
            constitution: constitution.filter(|_| newest),
            capabilities: if newest { grants } else { &[] },
        };
        serde_json::to_writer(&mut lines, &line)?;
        lines.push(b'\n');
        ends.push(start + lines.len() as u64);
    }
    Ok((lines, ends))
}

impl SavedWorld {
    /// Do again what one line of the log says was done.
    fn replay(&mut self, line: Line) -> Result<(), String> {
        fn part<T: DeserializeOwned>(event: &mut WorldEvent, name: &str) -> Result<T, String> {
            let value = event
                .payload
                .get_mut(name)
                .map(Value::take)
                .unwrap_or_default();
            serde_json::from_value(value).map_err(|e| format!("{name}: {e}"))
        }
        let Line {
            mut event,
            constitution,
            capabilities,
        } = line;
        let world = &mut self.federation;
        let about = event.object_id.clone().unwrap_or_default();
        let kind = event.kind.clone();
        match kind.as_str() {
            "object.created" | "object.updated" => {
                self.kernel.seed_object(part(&mut event, "object")?)
            }
            "object.claimed" => {
                let object = self
                    .kernel
                    .objects
                    .get_mut(&about)
                    .ok_or("claims an object that is not there")?;
                object.version = part(&mut event, "version")?;
                object.owner = part(&mut event, "owner")?;
                object.status = "claimed".to_string();
                object.updated_at_ms = event.occurred_at_ms;
            }
            "object.removed" => {
                self.kernel.objects.remove(&about);
            }
            "ontology.defined" => {
                let ty: OntologyType = part(&mut event, "type")?;
                self.ontology.insert(ty.kind.clone(), ty);
            }
            "being.joined" | "being.updated" => {
                world.upsert_being(part(&mut event, "being")?);
            }
            "being.left" => {
                world.beings.remove(&about);
            }
            "message.posted" => world.keep_message(part(&mut event, "message")?),
            "appearance.updated" => world.appearance = part(&mut event, "appearance")?,
            "governance.proposed" | "governance.voted" => {
                world.keep_proposal(part(&mut event, "proposal")?)
            }
            "peer.linked" => {
                let peer: PeerLink = part(&mut event, "peer")?;
                world.peers.insert(peer.peer_id.clone(), peer);
            }
            "visitor.arrived" => {
                let visitor: VisitorRecord = part(&mut event, "visitor")?;
                world.visitors.insert(visitor.actor_id.clone(), visitor);
            }
            "visitor.departed" => {
                world.depart_visitor(&event.actor_id);
            }
            other if other.starts_with("external.") => {}
            other => return Err(format!("this void-kernel does not know {other}")),
        }
        if let Some(constitution) = constitution {
            world.constitution = constitution;
        }
        self.kernel.capabilities.extend(capabilities);
        self.kernel
            .seen_idempotency_keys
            .extend(event.idempotency_key);
        self.kernel.logical_clock_ms = event.observed_at_ms;
        self.kernel.events_before = event.seq;
        Ok(())
    }
}
