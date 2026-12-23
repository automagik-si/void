//! Persistent Live Rust MMO World Server (`void-kernel serve`)
//!
//! One `void-kernel` process = One Sovereign World Node.
//! Pure stdlib HTTP/1.1 server (zero extra crate bloat, <2s release compile, sub-ms response):
//! - Sovereign Node Identity & Composable Governance (`GET /node`, `GET /governance`, `POST /governance/propose`, `POST /governance/vote`)
//! - Spatial Peering & Portals (`GET /peers`, `POST /peers/link`, `POST /border/cross`, `POST /border/depart`)
//! - Dynamic Ontology Registry (`GET /ontology`, `POST /ontology/define`) — zero hardcoded world types!
//! - Live World State & Optimistic Commits (`GET /world`, `POST /objects`, `POST /claim`)
//! - One object, and taking it out of the world (`GET /objects/<id>`, `POST /objects/remove`)
//! - One ordered record of every committed change and who made it (`GET /events?since=<seq>&object=<id>&last=<n>`)
//! - What things were over time (`GET /history?kind=<k>[,<k>]&object=<id>&since=<ms>&until=<ms>&step=<ms>&fields=<a,b>`), see `history.rs`
//! - Forgetting what happened before a time, for good (`POST /history/forget { before: <ms> }`); the world stays as it is
//! - Live Counterfactual Fork Engine (`POST /fork`)

use crate::WorldKernel;
use crate::contract::{CapabilityGrant, CapabilityKind, VisibilityScope, WorldEvent, WorldObject};
use crate::history::{Change, History, Question, add_point};
use crate::ontology::{Violation, check_data, check_schema};
use crate::secret;
use crate::store::Store;
use crate::federation::{
    BeingState, EntryPolicy, FederationState, GovernanceModel, LinkKind, NodeIdentity, PeerLink,
    TreatyLevel,
};
use crate::fork::{ForkScenario, fork_futures};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// The longest request body.
const MAX_BODY: usize = 1024 * 1024;
/// The longest `face` of a kind.
const MAX_FACE: usize = 128 * 1024;
/// The most `data` one object may hold, written as JSON.
const MAX_DATA: usize = 512 * 1024;
/// A world that is not kept on disk has its events only in memory, and lets the oldest go beyond this.
const MAX_EVENTS_IN_MEMORY: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OntologyType {
    pub kind: String,
    pub label: String,
    pub schema: serde_json::Value,
    pub actions: Vec<String>,
    pub registered_by: String,
    pub version: u64,
    /// The module that draws things of this kind. The kernel keeps it and never looks inside.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub face: Option<String>,
    /// What is of this kind is for the owner alone. The bridge keeps it from everybody else.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub private: bool,
}

#[derive(Debug, Clone)]
pub struct NodeConfig {
    pub node_id: String,
    pub name: String,
    pub endpoint: String,
    pub origin: [f64; 2],
    pub radius: f64,
    pub steward: String,
    pub governance_model: GovernanceModel,
    pub entry_policy: EntryPolicy,
    pub quorum_votes: usize,
    /// Real-world effects are off for the whole life of the process.
    pub practice: bool,
    /// Where the world is saved. `None` keeps it in memory only.
    pub state_dir: Option<PathBuf>,
    /// What every request must carry as a bearer token (`secret.rs`). `None` takes the one in `state_dir`, or makes it there.
    pub token: Option<String>,
}

impl Default for NodeConfig {
    fn default() -> Self {
        Self {
            node_id: "node-origin".to_string(),
            name: "Origin World Node".to_string(),
            endpoint: "http://127.0.0.1:7788".to_string(),
            origin: [0.0, 0.0],
            radius: 540.0,
            steward: "owner".to_string(),
            governance_model: GovernanceModel::Solo,
            entry_policy: EntryPolicy::Open,
            quorum_votes: 1,
            practice: false,
            state_dir: None,
            token: None,
        }
    }
}

pub struct ServerState {
    pub kernel: WorldKernel,
    pub federation: FederationState,
    pub ontology: BTreeMap<String, OntologyType>,
    /// `None` for a world in memory only.
    store: Option<Store>,
    /// The size of the events in memory. Counted only without a store.
    events_size: usize,
    pub tick: u64,
    pub started_at: Instant,
    pub requests: u64,
    pub forks_run: u64,
}

impl ServerState {
    pub fn with_config(cfg: NodeConfig) -> Self {
        let mut kernel = WorldKernel::new(!cfg.practice);
        kernel.logical_clock_ms = now_ms();
        let mut federation = FederationState::new(
            NodeIdentity {
                node_id: cfg.node_id,
                name: cfg.name,
                endpoint: cfg.endpoint,
                origin: cfg.origin,
                radius: cfg.radius,
            },
            &cfg.steward,
        );
        federation.constitution.model = cfg.governance_model;
        federation.constitution.entry_policy = cfg.entry_policy;
        federation.constitution.quorum_votes = cfg.quorum_votes.max(1);
        Self {
            kernel,
            federation,
            ontology: BTreeMap::new(),
            store: None,
            events_size: 0,
            tick: 0,
            started_at: Instant::now(),
            requests: 0,
            forks_run: 0,
        }
    }

    /// Open the world saved in `cfg.state_dir`, or start a new one there.
    /// A saved world keeps its own rules and record; only its identity follows the configuration.
    fn open(cfg: NodeConfig) -> std::io::Result<Self> {
        let Some(dir) = cfg.state_dir.clone() else {
            return Ok(Self::with_config(cfg));
        };
        let mut store = Store::open(&dir)?;
        let practice = cfg.practice;
        let mut st = Self::with_config(cfg);
        let saved = store.load()?;
        let has_log = saved.as_ref().is_some_and(|s| s.format > 1);
        if let Some(saved) = saved {
            if saved.kernel.live_effects_enabled == practice {
                return Err(std::io::Error::other(format!(
                    "{} holds a {} world, so it cannot be opened as {}",
                    dir.display(),
                    mode_name(saved.kernel.live_effects_enabled),
                    mode_name(!practice),
                )));
            }
            let identity = st.federation.identity.clone();
            st.kernel = saved.kernel;
            st.federation = saved.federation;
            st.federation.identity = identity;
            st.ontology = saved.ontology;
        }
        if !has_log {
            store.start_log(&mut st.kernel)?;
        }
        store.snapshot(&st.kernel, &st.federation, &st.ontology)?;
        st.store = Some(store);
        Ok(st)
    }

    /// Put the new events on disk. Now and then, write the whole world too.
    fn save(&mut self, before: &Before) -> std::io::Result<()> {
        let Some(store) = &mut self.store else { return Ok(()) };
        let constitution = &self.federation.constitution;
        let changed = constitution.version != before.constitution_version;
        store.append(&mut self.kernel, changed.then_some(constitution))?;
        // The change is safe in the log, so it stands even when the world cannot be written now.
        if store.snapshot_due()
            && let Err(e) = store.snapshot(&self.kernel, &self.federation, &self.ontology)
        {
            eprintln!("void-kernel will write the world later: {e}");
        }
        Ok(())
    }

    /// Take back what a request did that could not be saved.
    fn undo(&mut self, before: Before) {
        for key in self.kernel.events.drain(..).filter_map(|e| e.idempotency_key) {
            self.kernel.seen_idempotency_keys.remove(&key);
        }
        self.kernel.capabilities.truncate(before.capabilities);
        match before.was {
            Was::Object(id, Some(object)) => drop(self.kernel.objects.insert(id, object)),
            Was::Object(id, None) => drop(self.kernel.objects.remove(&id)),
            Was::Type(kind, Some(ty)) => drop(self.ontology.insert(kind, ty)),
            Was::Type(kind, None) => drop(self.ontology.remove(&kind)),
            Was::Federation(federation) => self.federation = *federation,
        }
    }

    /// Without a store, let go of the oldest events when they fill their share of memory.
    fn forget_oldest(&mut self, already_counted: u64) {
        let new = self.kernel.events.iter().rev().take_while(|e| e.seq > already_counted);
        self.events_size += new.map(size_of_event).sum::<usize>();
        if self.events_size <= MAX_EVENTS_IN_MEMORY {
            return;
        }
        // Down to half, so that this happens seldom.
        let mut gone = 0;
        while self.events_size > MAX_EVENTS_IN_MEMORY / 2 && gone < self.kernel.events.len() {
            self.events_size -= size_of_event(&self.kernel.events[gone]);
            gone += 1;
        }
        self.kernel.events.drain(..gone);
        self.kernel.events_before += gone as u64;
    }

    /// See [`Store::events`].
    fn events(
        &self,
        since: u64,
        object: Option<&str>,
        last: Option<usize>,
    ) -> std::io::Result<(Vec<WorldEvent>, bool)> {
        if let Some(store) = &self.store {
            return store.events(since, object, last);
        }
        let wanted = |e: &&WorldEvent| e.seq > since && object.is_none_or(|id| e.object_id.as_deref() == Some(id));
        let found: Vec<_> = self.kernel.events.iter().filter(wanted).collect();
        let older = found.len().saturating_sub(last.unwrap_or(usize::MAX));
        Ok((found[older..].iter().map(|e| (*e).clone()).collect(), older > 0))
    }

    /// Take away the events written before `before` (ms). Gives how many went.
    fn forget(&mut self, before: u64) -> std::io::Result<u64> {
        if let Some(store) = &mut self.store {
            return store.forget(before, &self.kernel, &self.federation, &self.ontology);
        }
        let events = &mut self.kernel.events;
        let gone = events.iter().take_while(|e| e.occurred_at_ms < before).count();
        self.events_size -= events[..gone].iter().map(size_of_event).sum::<usize>();
        events.drain(..gone);
        self.kernel.events_before += gone as u64;
        Ok(gone as u64)
    }

    /// The first event that is still here, or the next one when there is none.
    fn first_seq(&self) -> u64 {
        self.store.as_ref().map_or(self.kernel.events_before + 1, Store::first)
    }

    /// See [`Store::history`].
    fn history(&self, q: &Question) -> std::io::Result<(Vec<u8>, Option<u64>, bool)> {
        let there = |id: &str| self.kernel.objects.contains_key(id);
        if let Some(store) = &self.store {
            return store.history(q, there);
        }
        let mut all = History::default();
        let events = &self.kernel.events;
        events.iter().for_each(|e| if let Some(change) = Change::of(e) { all.add(e.seq, change) });
        let (found, from, more) = all.find(q, there);
        let mut points = Vec::new();
        for one in &found {
            let line = serde_json::json!({ "event": events[(one.seq - events[0].seq) as usize] }).to_string();
            add_point(&mut points, one, line.as_bytes(), q.fields.as_ref())?;
        }
        Ok((points, from, more))
    }

    fn mode(&self) -> &'static str {
        mode_name(self.kernel.live_effects_enabled)
    }

    /// Who is making this change. Practice worlds refuse an unsigned change, because their record
    /// is what a run is judged by. Live worlds keep the older default.
    fn signer(&self, body: &serde_json::Value, keys: &[&str], default: &str) -> Option<String> {
        keys.iter()
            .filter_map(|k| body.get(*k).and_then(|v| v.as_str()).map(str::trim))
            .find(|v| !v.is_empty())
            .or(self.kernel.live_effects_enabled.then_some(default))
            .map(String::from)
    }

    /// Add a committed public change to the record.
    fn record(&mut self, actor: &str, kind: &str, object_id: Option<&str>, payload: serde_json::Value) {
        self.kernel.record_event(actor, kind, object_id, VisibilityScope::Public, payload);
    }
}

fn size_of_event(e: &WorldEvent) -> usize {
    serde_json::to_string(e).map_or(0, |raw| raw.len())
}

/// What a request may change, as it was before.
struct Before {
    capabilities: usize,
    constitution_version: u64,
    was: Was,
}

enum Was {
    Object(String, Option<WorldObject>),
    Type(String, Option<OntologyType>),
    Federation(Box<FederationState>),
}

impl Before {
    /// Objects and kinds can be many and big, so of those only the one the request names is kept.
    fn of(st: &ServerState, path: &str, body: &serde_json::Value) -> Self {
        let name = |key: &str| body.get(key).and_then(|v| v.as_str()).unwrap_or("");
        let object = |id: &str| Was::Object(id.to_string(), st.kernel.objects.get(id).cloned());
        let was = match path {
            "/objects" | "/objects/remove" => object(name("id").trim()),
            "/claim" => object(name("object_id")),
            "/ontology/define" => {
                let kind = name("kind").trim();
                Was::Type(kind.to_string(), st.ontology.get(kind).cloned())
            }
            _ => Was::Federation(Box::new(st.federation.clone())),
        };
        Self {
            capabilities: st.kernel.capabilities.len(),
            constitution_version: st.federation.constitution.version,
            was,
        }
    }
}

fn mode_name(live_effects_enabled: bool) -> &'static str {
    if live_effects_enabled { "live" } else { "practice" }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn log_line(node_id: &str, level: &str, color: &str, tag: &str, msg: &str) {
    let secs = now_ms() / 1000;
    let h = (secs / 3600) % 24;
    let m = (secs / 60) % 60;
    let s = secs % 60;
    println!(
        "\x1b[90m{h:02}:{m:02}:{s:02}Z\x1b[0m \x1b[2m[{node_id}]\x1b[0m {color}[{level:<6}]\x1b[0m \x1b[1m{tag:<10}\x1b[0m {msg}"
    );
    let _ = std::io::stdout().flush();
}

/// One answer, filled in by [`route`].
#[derive(Debug, Default)]
struct Reply {
    status: u16,
    reason: String,
    body: serde_json::Value,
    /// The inside of a list that is JSON already: it goes into the body as `points`.
    points: Option<Vec<u8>>,
}

impl Reply {
    fn payload(&self) -> String {
        let mut payload = self.body.to_string();
        if let Some(points) = &self.points {
            payload.pop();
            payload.push_str(",\"points\":[");
            payload.push_str(&String::from_utf8_lossy(points));
            payload.push_str("]}");
        }
        payload
    }
}

fn write_json(reply: &mut Reply, status: u16, reason: &str, body: &serde_json::Value) {
    *reply = Reply { status, reason: reason.to_string(), body: body.clone(), points: None };
}

fn refuse_unsigned(reply: &mut Reply, field: &str) {
    write_json(reply, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": format!("{field} required") }));
}

fn refuse_violation(reply: &mut Reply, error: &str, v: &Violation) {
    write_json(reply, 422, "Unprocessable Content", &serde_json::json!({
        "ok": false,
        "error": error,
        "path": v.path,
        "reason": v.reason,
    }));
}

fn refuse_too_large(reply: &mut Reply, path: &str, most: usize) {
    write_json(reply, 413, "Content Too Large", &serde_json::json!({
        "ok": false,
        "error": "too_large",
        "path": path,
        "reason": format!("must be at most {most} bytes"),
    }));
}

/// One value of a query string.
fn param(query: &str, name: &str) -> Option<String> {
    let raw = query.split('&').find_map(|p| p.strip_prefix(name)?.strip_prefix('='))?;
    Some(percent_decode(&raw.replace('+', " ")))
}

fn percent_decode(raw: &str) -> String {
    let mut parts = raw.split('%');
    let mut out = parts.next().unwrap_or("").as_bytes().to_vec();
    for part in parts {
        match part.get(..2).and_then(|hex| u8::from_str_radix(hex, 16).ok()) {
            Some(byte) => {
                out.push(byte);
                out.extend(&part.as_bytes()[2..]);
            }
            None => {
                out.push(b'%');
                out.extend(part.as_bytes());
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// On every answer. A bridge gives nothing to a kernel that does not say it.
const GUARDED: &str = "Void-Guarded: 1";

/// No other website may read an answer: there is no `Access-Control-Allow-Origin`.
fn send(stream: &mut TcpStream, reply: &Reply) {
    let Reply { status, reason, .. } = reply;
    let payload = reply.payload();
    let resp = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\n{GUARDED}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        payload.len(),
        payload
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn parse_treaty(raw: &str) -> TreatyLevel {
    match raw.to_ascii_lowercase().as_str() {
        "observer" => TreatyLevel::Observer,
        "federated" => TreatyLevel::Federated,
        _ => TreatyLevel::Collaborator,
    }
}

fn parse_link_kind(raw: &str) -> LinkKind {
    match raw.to_ascii_lowercase().as_str() {
        "portal" => LinkKind::Portal,
        _ => LinkKind::Adjacent,
    }
}

/// Who asks, by the `Authorization` header: the bridge of this world, somebody who shows nothing, or somebody who shows
/// something wrong. Compares in constant time.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Caller {
    Ours,
    Nobody,
    Wrong,
}

fn caller(token: &str, authorization: &str) -> Caller {
    if authorization.is_empty() {
        return Caller::Nobody;
    }
    let given = authorization.strip_prefix("Bearer ").unwrap_or("").as_bytes();
    if given.len() == token.len() && given.iter().zip(token.as_bytes()).fold(0, |diff, (a, b)| diff | (a ^ b)) == 0 {
        Caller::Ours
    } else {
        Caller::Wrong
    }
}

/// Said to whoever may not ask. A bridge from before this rule shows it as it is.
const REFUSED: &str = "answers only a bridge that knows its secret. If this bridge is older than the kernel, update it and restart it";

/// What every connection shares.
struct Shared {
    state: Mutex<ServerState>,
    token: String,
    /// Whether the log says already that somebody was refused.
    noted: AtomicBool,
}

fn handle_client(mut stream: TcpStream, shared: Arc<Shared>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let mut reader = BufReader::new(stream.try_clone().unwrap());

    let mut req_line = String::new();
    if reader.read_line(&mut req_line).unwrap_or(0) == 0 {
        return;
    }
    let parts: Vec<&str> = req_line.split_whitespace().collect();
    if parts.len() < 2 {
        return;
    }
    let method = parts[0];
    let (path, query) = parts[1].split_once('?').unwrap_or((parts[1], ""));

    let mut content_len: usize = 0;
    let mut authorization = String::new();
    loop {
        let mut h = String::new();
        if reader.read_line(&mut h).unwrap_or(0) == 0 || h == "\r\n" || h == "\n" {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                content_len = v.trim().parse().unwrap_or(0);
            } else if k.eq_ignore_ascii_case("authorization") {
                authorization = v.trim().to_string();
            }
        }
    }

    // Too long: read to its end, so that the sender hears why, but keep nothing.
    let too_long = content_len > MAX_BODY;
    if too_long {
        let _ = std::io::copy(&mut reader.by_ref().take(content_len as u64), &mut std::io::sink());
        content_len = 0;
    }
    let mut body_buf = vec![0u8; content_len];
    if content_len > 0 {
        let _ = reader.read_exact(&mut body_buf);
    }
    let body_json: serde_json::Value = if content_len > 0 {
        serde_json::from_slice(&body_buf).unwrap_or(serde_json::json!({}))
    } else {
        serde_json::json!({})
    };

    let who = caller(&shared.token, &authorization);
    if who == Caller::Nobody && (method, path) == ("GET", "/health") {
        // For whoever waits for the world to be there. What is in it is not said.
        let mut reply = Reply::default();
        write_json(&mut reply, 200, "OK", &serde_json::json!({ "ok": true, "engine": "rust:void-kernel", "version": env!("CARGO_PKG_VERSION") }));
        send(&mut stream, &reply);
        return;
    }
    if who != Caller::Ours {
        if !shared.noted.swap(true, Ordering::Relaxed) {
            eprintln!("void-kernel refused a request without its secret. This world {REFUSED}. Said once.");
        }
        let mut reply = Reply::default();
        write_json(&mut reply, 401, "Unauthorized", &serde_json::json!({ "ok": false, "error": "token_required", "path": "This world", "reason": REFUSED, "message": format!("This world {REFUSED}.") }));
        send(&mut stream, &reply);
        return;
    }
    if too_long {
        let mut reply = Reply::default();
        refuse_too_large(&mut reply, "body", MAX_BODY);
        send(&mut stream, &reply);
        return;
    }

    let mut st = shared.state.lock().unwrap();
    st.requests += 1;
    st.kernel.logical_clock_ms = now_ms();
    let reply = answer(&mut st, method, path, query, &body_json);
    drop(st);
    send(&mut stream, &reply);
}

/// Route one request, and save a change before it is answered. A change that cannot be saved is
/// undone, so the world never holds anything its log does not.
fn answer(
    st: &mut ServerState,
    method: &str,
    path: &str,
    query: &str,
    body: &serde_json::Value,
) -> Reply {
    let head = st.kernel.head_seq();
    let before = (st.store.is_some() && method != "GET").then(|| Before::of(st, path, body));
    let mut reply = Reply::default();
    route(st, method, path, query, body, &mut reply);
    if st.kernel.head_seq() == head {
        return reply;
    }
    let Some(before) = before else {
        st.forget_oldest(head);
        return reply;
    };
    if let Err(e) = st.save(&before) {
        eprintln!("void-kernel could not save the change: {e}");
        st.undo(before);
        write_json(&mut reply, 500, "Internal Server Error", &serde_json::json!({ "ok": false, "error": "not_saved" }));
    }
    reply
}

fn route(
    st: &mut ServerState,
    method: &str,
    path: &str,
    query: &str,
    body_json: &serde_json::Value,
    stream: &mut Reply,
) {
    let t0 = Instant::now();
    let node_id = st.federation.identity.node_id.clone();

    match (method, path) {
        ("GET", "/health") => {
            let out = serde_json::json!({
                "ok": true,
                "engine": "rust:void-kernel",
                "version": env!("CARGO_PKG_VERSION"),
                "mode": "world_node",
                "node_id": st.federation.identity.node_id,
                "node_name": st.federation.identity.name,
                "tick": st.tick,
                "uptime_secs": st.started_at.elapsed().as_secs(),
                "ontology_types": st.ontology.len(),
                "objects": st.kernel.objects.len(),
                "peers": st.federation.peers.len(),
                "visitors": st.federation.visitors.len(),
                "governance_model": st.federation.constitution.model,
                "events": st.kernel.head_seq(),
                "forks_run": st.forks_run,
            });
            write_json(stream, 200, "OK", &out);
        }
        ("GET", "/node") => {
            let out = serde_json::json!({
                "ok": true,
                "mode": st.mode(),
                "identity": st.federation.identity,
                "appearance": st.federation.appearance,
                "constitution": st.federation.constitution,
                "peers": st.federation.peers.values().collect::<Vec<_>>(),
                "visitors": st.federation.visitors.values().collect::<Vec<_>>(),
                "beings": st.federation.beings.values().collect::<Vec<_>>(),
                "messages": st.federation.messages,
                "proposals": st.federation.proposals,
                "ontology": st.ontology.values().collect::<Vec<_>>(),
                "objects": st.kernel.objects.values().collect::<Vec<_>>(),
                "ontology_count": st.ontology.len(),
                "objects_count": st.kernel.objects.len(),
                "tick": st.tick,
            });
            write_json(stream, 200, "OK", &out);
        }
        ("POST", "/node/appearance") => {
            let Some(actor) = st.signer(body_json, &["actor_id"], "owner") else {
                refuse_unsigned(stream, "actor_id");
                return;
            };
            let lens = body_json.get("lens").and_then(|v| v.as_str()).map(String::from);
            let theme_name = body_json.get("theme_name").and_then(|v| v.as_str()).map(String::from);
            let tagline = body_json.get("tagline").and_then(|v| v.as_str()).map(String::from);
            let tokens = body_json.get("tokens").and_then(|v| v.as_object()).map(|m| {
                m.iter()
                    .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                    .collect::<BTreeMap<String, String>>()
            });
            match st.federation.update_appearance(&actor, lens, theme_name, tagline, tokens) {
                Ok(app) => {
                    st.record(&actor, "appearance.updated", None, serde_json::json!({ "appearance": app }));
                    log_line(
                        &node_id,
                        "SPACE",
                        "\x1b[35m",
                        "appearance",
                        &format!(
                            "lens={} theme={} tokens={} by={} ({}µs)",
                            app.lens,
                            app.theme_name,
                            app.tokens.len(),
                            actor,
                            t0.elapsed().as_micros()
                        ),
                    );
                    write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "appearance": app }));
                }
                Err(err) => {
                    write_json(stream, 403, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                }
            }
        }
        ("GET", "/beings") => {
            write_json(stream, 200, "OK", &serde_json::json!({
                "ok": true,
                "beings": st.federation.beings.values().collect::<Vec<_>>(),
            }));
        }
        ("POST", "/beings") => {
            let id = body_json.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if id.is_empty() {
                write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "id required" }));
                return;
            }
            let actor = body_json.get("actor_id").and_then(|v| v.as_str()).unwrap_or(&id).to_string();
            let event = if st.federation.beings.contains_key(&id) { "being.updated" } else { "being.joined" };
            let being = BeingState {
                id: id.clone(),
                name: body_json.get("name").and_then(|v| v.as_str()).unwrap_or(&id).to_string(),
                kind: body_json.get("kind").and_then(|v| v.as_str()).unwrap_or("agent").to_string(),
                role: body_json.get("role").and_then(|v| v.as_str()).unwrap_or("member").to_string(),
                x: body_json.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0),
                y: body_json.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0),
                pose: body_json.get("pose").and_then(|v| v.as_str()).unwrap_or("idle").to_string(),
                status: body_json.get("status").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                updated_at_ms: st.kernel.logical_clock_ms,
            };
            let saved = st.federation.upsert_being(being);
            st.record(&actor, event, Some(&id), serde_json::json!({ "being": saved }));
            log_line(
                &node_id,
                "BEING",
                "\x1b[32m",
                "upsert",
                &format!("id={} kind={} pos=({:.0},{:.0}) ({}µs)", saved.id, saved.kind, saved.x, saved.y, t0.elapsed().as_micros()),
            );
            write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "being": saved }));
        }
        ("POST", "/beings/leave") => {
            let id = body_json.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let actor = body_json.get("actor_id").and_then(|v| v.as_str()).unwrap_or(&id).to_string();
            let removed = st.federation.beings.remove(&id).is_some();
            if removed {
                st.record(&actor, "being.left", Some(&id), serde_json::json!({}));
                log_line(&node_id, "BEING", "\x1b[34m", "leave", &format!("id={id}"));
            }
            write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "removed": removed }));
        }
        ("GET", "/messages") => {
            write_json(stream, 200, "OK", &serde_json::json!({
                "ok": true,
                "messages": st.federation.messages,
            }));
        }
        ("POST", "/messages") => {
            let channel = body_json.get("channel").and_then(|v| v.as_str()).unwrap_or("general");
            let Some(author_id) = st.signer(body_json, &["author_id"], "owner") else {
                refuse_unsigned(stream, "author_id");
                return;
            };
            let author_name = body_json.get("author_name").and_then(|v| v.as_str()).unwrap_or(&author_id);
            let text = body_json.get("text").and_then(|v| v.as_str()).unwrap_or("");
            let ts = st.kernel.logical_clock_ms;
            match st.federation.append_message(channel, &author_id, author_name, text, ts) {
                Ok(msg) => {
                    st.record(&author_id, "message.posted", None, serde_json::json!({ "message": msg }));
                    log_line(
                        &node_id,
                        "MSG",
                        "\x1b[36m",
                        channel,
                        &format!("by={} len={} ({}µs)", author_id, msg.text.len(), t0.elapsed().as_micros()),
                    );
                    write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "message": msg }));
                }
                Err(err) => {
                    write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": err }));
                }
            }
        }
        ("GET", "/governance") => {
            let out = serde_json::json!({
                "ok": true,
                "node_id": st.federation.identity.node_id,
                "constitution": st.federation.constitution,
                "proposals": st.federation.proposals,
            });
            write_json(stream, 200, "OK", &out);
        }
        ("POST", "/governance/propose") => {
            let Some(proposer) = st.signer(body_json, &["proposer"], "owner") else {
                refuse_unsigned(stream, "proposer");
                return;
            };
            let title = body_json.get("title").and_then(|v| v.as_str()).unwrap_or("");
            let kind = body_json.get("kind").and_then(|v| v.as_str()).unwrap_or("update_policy");
            let payload = body_json.get("payload").cloned().unwrap_or(serde_json::json!({}));
            let ts = st.kernel.logical_clock_ms;
            match st.federation.propose(&proposer, title, kind, payload, ts) {
                Ok(prop) => {
                    st.record(&proposer, "governance.proposed", None, serde_json::json!({ "proposal": prop }));
                    log_line(
                        &node_id,
                        "GOV",
                        "\x1b[33m",
                        "propose",
                        &format!(
                            "id={} kind={} by={} status={} votes={}/{} ({}µs)",
                            prop.id,
                            prop.kind,
                            proposer,
                            prop.status,
                            prop.votes_for.len(),
                            st.federation.constitution.quorum_votes,
                            t0.elapsed().as_micros()
                        ),
                    );
                    write_json(stream, 200, "OK", &serde_json::json!({
                        "ok": true,
                        "proposal": prop,
                        "constitution": st.federation.constitution,
                    }));
                }
                Err(err) => {
                    write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": err }));
                }
            }
        }
        ("POST", "/governance/vote") => {
            let proposal_id = body_json.get("proposal_id").and_then(|v| v.as_str()).unwrap_or("");
            let voter = body_json.get("voter").and_then(|v| v.as_str()).unwrap_or("");
            let approve = body_json.get("approve").and_then(|v| v.as_bool()).unwrap_or(true);
            let ts = st.kernel.logical_clock_ms;
            match st.federation.vote(proposal_id, voter, approve, ts) {
                Ok(prop) => {
                    st.record(voter, "governance.voted", None, serde_json::json!({ "proposal": prop, "approve": approve }));
                    log_line(
                        &node_id,
                        "GOV",
                        "\x1b[33m",
                        "vote",
                        &format!(
                            "id={} voter={} approve={} -> status={} ({}µs)",
                            prop.id,
                            voter,
                            approve,
                            prop.status,
                            t0.elapsed().as_micros()
                        ),
                    );
                    write_json(stream, 200, "OK", &serde_json::json!({
                        "ok": true,
                        "proposal": prop,
                        "constitution": st.federation.constitution,
                    }));
                }
                Err(err) => {
                    let code = if err.contains("steward") { 403 } else { 400 };
                    write_json(stream, code, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                }
            }
        }
        ("GET", "/peers") => {
            write_json(stream, 200, "OK", &serde_json::json!({
                "ok": true,
                "node_id": st.federation.identity.node_id,
                "peers": st.federation.peers.values().collect::<Vec<_>>(),
            }));
        }
        ("POST", "/peers/link") => {
            if !st.kernel.live_effects_enabled {
                write_json(stream, 403, "Forbidden", &serde_json::json!({ "ok": false, "error": "practice_world_cannot_link" }));
                return;
            }
            let actor = body_json.get("actor_id").and_then(|v| v.as_str()).unwrap_or("owner");
            let peer_id = body_json.get("peer_id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let name = body_json.get("name").and_then(|v| v.as_str()).unwrap_or(&peer_id).to_string();
            let endpoint = body_json.get("endpoint").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let link_kind = parse_link_kind(body_json.get("link_kind").and_then(|v| v.as_str()).unwrap_or("adjacent"));
            let direction = body_json.get("direction").and_then(|v| v.as_str()).unwrap_or("east").to_string();
            let treaty = parse_treaty(body_json.get("treaty").and_then(|v| v.as_str()).unwrap_or("collaborator"));
            let portal_pos = [
                body_json.get("portal_x").and_then(|v| v.as_f64()).unwrap_or(st.federation.identity.radius),
                body_json.get("portal_y").and_then(|v| v.as_f64()).unwrap_or(0.0),
            ];
            let remote_origin = [
                body_json.get("remote_x").and_then(|v| v.as_f64()).unwrap_or(st.federation.identity.radius * 2.2),
                body_json.get("remote_y").and_then(|v| v.as_f64()).unwrap_or(0.0),
            ];
            let ts = st.kernel.logical_clock_ms;
            let link = PeerLink {
                peer_id: peer_id.clone(),
                name,
                endpoint: endpoint.clone(),
                link_kind,
                direction: direction.clone(),
                portal_pos,
                remote_origin,
                treaty,
                linked_at_ms: ts,
            };
            match st.federation.link_peer(actor, link, ts) {
                Ok(saved) => {
                    st.record(actor, "peer.linked", None, serde_json::json!({ "peer": saved }));
                    log_line(
                        &node_id,
                        "PEER",
                        "\x1b[36m",
                        "link",
                        &format!(
                            "peer={} kind={:?} dir={} treaty={:?} ep={} ({}µs)",
                            saved.peer_id,
                            saved.link_kind,
                            saved.direction,
                            saved.treaty,
                            saved.endpoint,
                            t0.elapsed().as_micros()
                        ),
                    );
                    write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "peer": saved }));
                }
                Err(err) => {
                    let code = if err.contains("governance") { 403 } else { 400 };
                    write_json(stream, code, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                }
            }
        }
        ("POST", "/border/cross") => {
            let actor = body_json.get("actor_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let display_name = body_json.get("display_name").and_then(|v| v.as_str()).unwrap_or(actor);
            let from_node = body_json.get("from_node").and_then(|v| v.as_str()).unwrap_or("unknown");
            let invited = body_json.get("invited").and_then(|v| v.as_bool()).unwrap_or(false);
            let pos = [
                body_json.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0),
                body_json.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0),
            ];
            if actor.is_empty() {
                write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "actor_id required" }));
                return;
            }
            let ts = st.kernel.logical_clock_ms;
            match st.federation.admit_visitor(actor, display_name, from_node, invited, pos, ts) {
                Ok(rec) => {
                    st.record(actor, "visitor.arrived", None, serde_json::json!({ "visitor": rec }));
                    log_line(
                        &node_id,
                        "BORDER",
                        "\x1b[32m",
                        "arrive",
                        &format!(
                            "actor={} from={} treaty={:?} pos=({:.0},{:.0}) ({}µs)",
                            rec.actor_id,
                            rec.from_node,
                            rec.treaty,
                            rec.pos[0],
                            rec.pos[1],
                            t0.elapsed().as_micros()
                        ),
                    );
                    write_json(stream, 200, "OK", &serde_json::json!({
                        "ok": true,
                        "visitor": rec,
                        "node": st.federation.identity,
                        "constitution": st.federation.constitution,
                        "peers": st.federation.peers.values().collect::<Vec<_>>(),
                        "ontology": st.ontology.values().collect::<Vec<_>>(),
                        "objects": st.kernel.objects.values().collect::<Vec<_>>(),
                    }));
                }
                Err(err) => {
                    log_line(
                        &node_id,
                        "BORDER",
                        "\x1b[31m",
                        "deny",
                        &format!("actor={} from={} reason={}", actor, from_node, err),
                    );
                    write_json(stream, 403, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                }
            }
        }
        ("POST", "/border/depart") => {
            let actor = body_json.get("actor_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let removed = st.federation.depart_visitor(actor);
            if removed {
                st.record(actor, "visitor.departed", None, serde_json::json!({}));
            }
            log_line(
                &node_id,
                "BORDER",
                "\x1b[34m",
                "depart",
                &format!("actor={} was_present={} ({}µs)", actor, removed, t0.elapsed().as_micros()),
            );
            write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "removed": removed }));
        }
        ("GET", "/ontology") => {
            let types: Vec<&OntologyType> = st.ontology.values().collect();
            write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "types": types }));
        }
        ("POST", "/ontology/define") => {
            let kind = body_json.get("kind").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let Some(registered_by) = st.signer(body_json, &["registered_by"], "owner") else {
                refuse_unsigned(stream, "registered_by");
                return;
            };
            if kind.is_empty() {
                write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "kind required" }));
                return;
            }
            let visitor_treaty = st.federation.visitors.get(&registered_by).map(|v| v.treaty);
            if let Err(err) = st.federation.constitution.can_define_ontology(&registered_by, visitor_treaty) {
                log_line(&node_id, "GOV", "\x1b[31m", "deny", &format!("ontology.define actor={} reason={}", registered_by, err));
                write_json(stream, 403, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                return;
            }
            let schema = body_json.get("schema").cloned().unwrap_or(serde_json::json!({}));
            if let Err(v) = check_schema(&schema, "schema") {
                refuse_violation(stream, "unsupported_schema", &v);
                return;
            }
            // A face that is left out stays. `null` or an empty text takes it away.
            let face = match body_json.get("face") {
                None => st.ontology.get(&kind).and_then(|o| o.face.clone()),
                Some(serde_json::Value::Null) => None,
                Some(serde_json::Value::String(face)) if face.len() > MAX_FACE => {
                    refuse_too_large(stream, "face", MAX_FACE);
                    return;
                }
                Some(serde_json::Value::String(face)) => Some(face.clone()).filter(|f| !f.is_empty()),
                Some(_) => {
                    refuse_violation(stream, "ontology_violation", &Violation { path: "face".into(), reason: "must be of type string".into() });
                    return;
                }
            };
            // Left out, it stays as it was: a new face or label never opens a private kind.
            let private = match body_json.get("private") {
                None => st.ontology.get(&kind).is_some_and(|o| o.private),
                Some(serde_json::Value::Bool(private)) => *private,
                Some(_) => {
                    refuse_violation(stream, "ontology_violation", &Violation { path: "private".into(), reason: "must be true or false".into() });
                    return;
                }
            };
            let next_ver = st.ontology.get(&kind).map(|o| o.version + 1).unwrap_or(1);
            let entry = OntologyType {
                kind: kind.clone(),
                label: body_json.get("label").and_then(|v| v.as_str()).unwrap_or(&kind).to_string(),
                schema,
                actions: body_json
                    .get("actions")
                    .and_then(|v| v.as_array())
                    .map(|arr| arr.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                    .unwrap_or_default(),
                registered_by: registered_by.clone(),
                version: next_ver,
                face,
                private,
            };
            st.ontology.insert(kind.clone(), entry.clone());
            st.record(&registered_by, "ontology.defined", None, serde_json::json!({ "type": entry }));
            log_line(
                &node_id,
                "ONTO",
                "\x1b[36m",
                "define",
                &format!("kind={} v{} by={} actions={} ({}µs)", kind, next_ver, entry.registered_by, entry.actions.len(), t0.elapsed().as_micros()),
            );
            write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "type": entry }));
        }
        ("GET", "/world") => {
            let out = serde_json::json!({
                "ok": true,
                "node": st.federation.identity,
                "constitution": st.federation.constitution,
                "peers": st.federation.peers.values().collect::<Vec<_>>(),
                "visitors": st.federation.visitors.values().collect::<Vec<_>>(),
                "tick": st.tick,
                "logical_clock_ms": st.kernel.logical_clock_ms,
                "ontology_count": st.ontology.len(),
                "objects": st.kernel.objects.values().collect::<Vec<_>>(),
                "events_count": st.kernel.head_seq(),
            });
            write_json(stream, 200, "OK", &out);
        }
        ("GET", "/events") => {
            let Ok(since) = param(query, "since").map_or(Ok(0), |v| v.parse::<u64>()) else {
                write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "since must be a whole number" }));
                return;
            };
            let Ok(last) = param(query, "last").map(|v| v.parse::<usize>()).transpose() else {
                write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "last must be a whole number" }));
                return;
            };
            match st.events(since, param(query, "object").as_deref(), last) {
                Ok((events, more)) => write_json(stream, 200, "OK", &serde_json::json!({
                    "ok": true,
                    "events": events,
                    "more": more,
                    "head_seq": st.kernel.head_seq(),
                    "first_seq": st.first_seq(),
                })),
                Err(e) => {
                    eprintln!("void-kernel could not read its log: {e}");
                    write_json(stream, 500, "Internal Server Error", &serde_json::json!({ "ok": false, "error": "not_readable" }));
                }
            }
        }
        ("GET", "/history") => {
            let list = |name: &str| param(query, name).map(|v| v.split(',').filter(|s| !s.is_empty()).map(String::from).collect::<Vec<_>>());
            let ms = |name: &str| param(query, name).map(|v| v.parse::<u64>().map_err(|_| name.to_string())).transpose();
            let q = (|| {
                Ok::<_, String>(Question {
                    kinds: list("kind").unwrap_or_default(),
                    object: param(query, "object"),
                    since: ms("since")?.unwrap_or(0),
                    until: ms("until")?,
                    step: ms("step")?.filter(|step| *step > 0),
                    fields: list("fields").map(|names| names.into_iter().collect()),
                })
            })();
            let q = match q {
                Ok(q) if q.kinds.is_empty() && q.object.is_none() => {
                    write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "kind or object required" }));
                    return;
                }
                Ok(q) => q,
                Err(name) => {
                    write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": format!("{name} must be a whole number") }));
                    return;
                }
            };
            match st.history(&q) {
                Ok((points, from, more)) => {
                    write_json(stream, 200, "OK", &serde_json::json!({ "from": from, "more": more, "ok": true }));
                    stream.points = Some(points);
                }
                Err(e) => {
                    eprintln!("void-kernel could not read its log: {e}");
                    write_json(stream, 500, "Internal Server Error", &serde_json::json!({ "ok": false, "error": "not_readable" }));
                }
            }
        }
        ("POST", "/history/forget") => {
            let Some(actor) = st.signer(body_json, &["actor_id"], "owner") else {
                refuse_unsigned(stream, "actor_id");
                return;
            };
            if !st.kernel.live_effects_enabled {
                write_json(stream, 403, "Forbidden", &serde_json::json!({ "ok": false, "error": "a practice world keeps its record" }));
                return;
            }
            let Some(before) = body_json.get("before").and_then(|v| v.as_u64()).filter(|before| *before <= st.kernel.logical_clock_ms) else {
                write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "before must be a time in ms that has passed" }));
                return;
            };
            match st.forget(before) {
                Ok(forgotten) => {
                    log_line(&node_id, "WORLD", "\x1b[34m", "forget", &format!("events={forgotten} by={actor} ({}µs)", t0.elapsed().as_micros()));
                    write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "forgotten": forgotten, "first_seq": st.first_seq() }));
                }
                Err(e) => {
                    eprintln!("void-kernel could not forget: {e}");
                    write_json(stream, 500, "Internal Server Error", &serde_json::json!({ "ok": false, "error": "not_saved" }));
                }
            }
        }
        ("GET", path) if path.starts_with("/objects/") => {
            match st.kernel.objects.get(&percent_decode(&path["/objects/".len()..])) {
                Some(object) => write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "object": object })),
                None => write_json(stream, 404, "Not Found", &serde_json::json!({ "ok": false, "error": "object_not_found" })),
            }
        }
        ("POST", "/objects") => {
            let id = body_json.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let Some(actor) = st.signer(body_json, if st.kernel.live_effects_enabled { &["actor_id", "owner"] } else { &["actor_id"] }, "owner") else {
                refuse_unsigned(stream, "actor_id");
                return;
            };
            if id.is_empty() {
                write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "id required" }));
                return;
            }
            let visitor_treaty = st.federation.visitors.get(&actor).map(|v| v.treaty);
            if let Err(err) = st.federation.constitution.can_build(&actor, visitor_treaty) {
                log_line(&node_id, "GOV", "\x1b[31m", "deny", &format!("objects.upsert actor={} reason={}", actor, err));
                write_json(stream, 403, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                return;
            }
            if body_json.get("data").is_some_and(|d| d.to_string().len() > MAX_DATA) {
                refuse_too_large(stream, "data", MAX_DATA);
                return;
            }
            // What a change leaves out keeps its value. `data`, when given, replaces all of it.
            let old = st.kernel.objects.get(&id).cloned();
            let text = |key: &str| body_json.get(key).and_then(|v| v.as_str()).map(String::from);
            let kind = text("kind").or(old.as_ref().map(|o| o.kind.clone())).unwrap_or_else(|| "entity".to_string());
            let data = body_json.get("data").cloned().unwrap_or_else(|| serde_json::json!(old.as_ref().map(|o| &o.data).unwrap_or(&BTreeMap::new())));
            let checked = match (&old, st.ontology.get(&kind)) {
                (Some(o), _) if o.kind != kind => {
                    Err(Violation { path: "kind".into(), reason: format!("this object is a {} and stays one", o.kind) })
                }
                (_, Some(ty)) => check_data(&ty.schema, &data, "data"),
                (_, None) if !st.kernel.live_effects_enabled => {
                    Err(Violation { path: "kind".into(), reason: format!("{kind} is not defined in this world") })
                }
                _ => Ok(()),
            };
            let data = match (checked, data) {
                (Ok(()), serde_json::Value::Object(fields)) => fields.into_iter().collect(),
                (Ok(()), _) => {
                    refuse_violation(stream, "ontology_violation", &Violation { path: "data".into(), reason: "must be of type object".into() });
                    return;
                }
                (Err(v), _) => {
                    refuse_violation(stream, "ontology_violation", &v);
                    return;
                }
            };
            let next_ver = old.as_ref().map(|o| o.version + 1).unwrap_or(1);
            let entity = WorldObject {
                id: id.clone(),
                kind: kind.clone(),
                version: next_ver,
                owner: text("owner").or(old.as_ref().and_then(|o| o.owner.clone())),
                status: text("status").or(old.as_ref().map(|o| o.status.clone())).unwrap_or_else(|| "active".to_string()),
                visibility: VisibilityScope::Public,
                data,
                updated_at_ms: st.kernel.logical_clock_ms,
            };
            st.kernel.seed_object(entity.clone());
            let event = if old.is_some() { "object.updated" } else { "object.created" };
            st.record(&actor, event, Some(&id), serde_json::json!({ "object": entity }));
            log_line(
                &node_id,
                "WORLD",
                "\x1b[32m",
                "upsert",
                &format!("object={} kind={} v{} ({}µs)", id, kind, next_ver, t0.elapsed().as_micros()),
            );
            write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "object": entity }));
        }
        ("POST", "/objects/remove") => {
            let id = body_json.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let Some(actor) = st.signer(body_json, &["actor_id"], "owner") else {
                refuse_unsigned(stream, "actor_id");
                return;
            };
            if id.is_empty() {
                write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "id required" }));
                return;
            }
            let visitor_treaty = st.federation.visitors.get(&actor).map(|v| v.treaty);
            if let Err(err) = st.federation.constitution.can_build(&actor, visitor_treaty) {
                log_line(&node_id, "GOV", "\x1b[31m", "deny", &format!("objects.remove actor={} reason={}", actor, err));
                write_json(stream, 403, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                return;
            }
            let removed = st.kernel.objects.remove(&id);
            if let Some(object) = &removed {
                st.record(&actor, "object.removed", Some(&id), serde_json::json!({ "kind": object.kind, "version": object.version }));
                log_line(&node_id, "WORLD", "\x1b[34m", "remove", &format!("object={id} by={actor} ({}µs)", t0.elapsed().as_micros()));
            }
            write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "removed": removed.is_some() }));
        }
        ("POST", "/claim") => {
            let Some(actor) = st.signer(body_json, &["actor_id"], "agent") else {
                refuse_unsigned(stream, "actor_id");
                return;
            };
            let obj_id = body_json.get("object_id").and_then(|v| v.as_str()).unwrap_or("");
            let expected = body_json.get("expected_version").and_then(|v| v.as_u64()).unwrap_or(1);
            let idem = body_json.get("idempotency_key").and_then(|v| v.as_str()).map(String::from);
            if body_json.get("grant_ephemeral").and_then(|v| v.as_bool()).unwrap_or(false) {
                let expires = st.kernel.logical_clock_ms + 60_000;
                st.kernel.grant_capability(CapabilityGrant {
                    actor_id: actor.to_string(),
                    kind: CapabilityKind::ClaimTask,
                    object_id: Some(obj_id.to_string()),
                    expires_at_ms: Some(expires),
                    revoked: false,
                });
            }
            match st.kernel.claim_object(&actor, obj_id, expected, idem) {
                Ok(updated) => {
                    log_line(
                        &node_id,
                        "CLAIM",
                        "\x1b[32m",
                        "commit",
                        &format!("actor={} object={} v{}->v{} ({}µs)", actor, obj_id, expected, updated.version, t0.elapsed().as_micros()),
                    );
                    write_json(stream, 200, "OK", &serde_json::json!({ "ok": true, "object": updated }));
                }
                Err(err) => {
                    log_line(
                        &node_id,
                        "GATE",
                        "\x1b[33m",
                        "reject",
                        &format!("actor={} object={} err={:?}", actor, obj_id, err),
                    );
                    write_json(stream, 409, "Conflict", &serde_json::json!({ "ok": false, "error": err }));
                }
            }
        }
        ("POST", "/fork") => {
            let mut scenario = ForkScenario::default();
            if let Some(v) = body_json.get("seed").and_then(|v| v.as_u64()) { scenario.root_seed = v; }
            if let Some(v) = body_json.get("decision").and_then(|v| v.as_str()) { scenario.decision = v.to_string(); }
            if let Some(v) = body_json.get("stale").and_then(|v| v.as_bool()) { scenario.stale_signal = v; }
            if let Some(v) = body_json.get("tight").and_then(|v| v.as_bool()) { scenario.tight_deadline = v; }
            if let Some(v) = body_json.get("lookup_reliability").and_then(|v| v.as_f64()) { scenario.lookup_reliability = v; }
            if let Some(v) = body_json.get("interrupt_permitted").and_then(|v| v.as_bool()) { scenario.interrupt_permitted = v; }
            if let Some(v) = body_json.get("dirty_files").and_then(|v| v.as_u64()) { scenario.dirty_files = v as u32; }
            if let Some(v) = body_json.get("active_editors").and_then(|v| v.as_u64()) { scenario.active_editors = v as u32; }
            if let Some(v) = body_json.get("ci_green").and_then(|v| v.as_bool()) { scenario.ci_green = v; }
            if let Some(v) = body_json.get("actor_id").and_then(|v| v.as_str()) { scenario.actor_id = v.to_string(); }

            let result = fork_futures(&scenario, &["wait", "inspect", "interrupt"]);
            st.forks_run += 1;
            log_line(
                &node_id,
                "FORK",
                "\x1b[35m",
                &scenario.decision,
                &format!(
                    "seed={} dirty={} editors={} ci={} -> best={} invariant={} ({}µs)",
                    scenario.root_seed,
                    scenario.dirty_files,
                    scenario.active_editors,
                    scenario.ci_green,
                    result.recommended_action,
                    result.order_invariant_verified,
                    t0.elapsed().as_micros()
                ),
            );
            write_json(stream, 200, "OK", &serde_json::to_value(&result).unwrap());
        }
        _ => {
            write_json(stream, 404, "Not Found", &serde_json::json!({ "ok": false, "error": "not_found", "path": path }));
        }
    }
}

pub fn run_server(addr: &str, cfg: NodeConfig) -> std::io::Result<()> {
    let state_dir = cfg.state_dir.clone();
    let node_id = cfg.node_id.clone();
    let node_name = cfg.name.clone();
    let model = cfg.governance_model;
    let entry = cfg.entry_policy;
    // The world is loaded before the port opens, so an answer on /health means it is ready.
    let given = cfg.token.clone();
    if given.is_none() && state_dir.is_none() {
        return Err(std::io::Error::other("it needs a place for its secret: give --state-dir or --token-file"));
    }
    let state = ServerState::open(cfg)?;
    let token = match (given, &state_dir) {
        (Some(token), _) => token,
        (None, Some(dir)) => secret::of(dir)?, // the world is open, so no other kernel has this folder
        (None, None) => unreachable!("refused above"),
    };
    let mode = state.mode();
    let objects = state.kernel.objects.len();
    let shared = Arc::new(Shared { state: Mutex::new(state), token, noted: AtomicBool::new(false) });
    let listener = TcpListener::bind(addr)?;

    log_line(
        &node_id,
        "BOOT",
        "\x1b[32m",
        "world-node",
        &format!(
            "void-kernel v{} \"{}\" online on http://{} (mode={mode} gov={:?} entry={:?} state={} objects={objects})",
            env!("CARGO_PKG_VERSION"),
            node_name,
            addr,
            model,
            entry,
            state_dir.map(|d| d.display().to_string()).unwrap_or_else(|| "memory".to_string())
        ),
    );

    let tick_state = Arc::clone(&shared);
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        let mut st = tick_state.state.lock().unwrap();
        st.tick += 1;
        st.kernel.logical_clock_ms = now_ms();
        if st.tick.is_multiple_of(15) {
            let nid = st.federation.identity.node_id.clone();
            log_line(
                &nid,
                "TICK",
                "\x1b[34m",
                "heartbeat",
                &format!(
                    "tick={} peers={} visitors={} onto={} objs={} forks={} reqs={}",
                    st.tick,
                    st.federation.peers.len(),
                    st.federation.visitors.len(),
                    st.ontology.len(),
                    st.kernel.objects.len(),
                    st.forks_run,
                    st.requests
                ),
            );
        }
    });

    for incoming in listener.incoming() {
        match incoming {
            Ok(stream) => {
                let s = Arc::clone(&shared);
                std::thread::spawn(move || handle_client(stream, s));
            }
            Err(e) => log_line(&node_id, "WARN", "\x1b[33m", "accept", &format!("{e}")),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("void-kernel-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn practice(state_dir: Option<PathBuf>) -> NodeConfig {
        NodeConfig { practice: true, state_dir, ..NodeConfig::default() }
    }

    struct World(ServerState);

    impl World {
        fn open(cfg: NodeConfig) -> Self {
            Self(ServerState::open(cfg).unwrap())
        }
        fn call(&mut self, method: &str, target: &str, body: Value) -> (u16, Value) {
            let (path, query) = target.split_once('?').unwrap_or((target, ""));
            let reply = answer(&mut self.0, method, path, query, &body);
            (reply.status, serde_json::from_str(&reply.payload()).unwrap())
        }
        fn post(&mut self, path: &str, body: Value) -> (u16, Value) {
            self.call("POST", path, body)
        }
        fn get(&mut self, target: &str) -> Value {
            self.call("GET", target, Value::Null).1
        }
        fn with_lamp(mut self) -> Self {
            let schema = json!({
                "type": "object", "required": ["lit"], "additionalProperties": false,
                "properties": { "lit": { "type": "boolean" }, "room": { "type": "string" } }
            });
            let (status, _) = self.post("/ontology/define", json!({ "kind": "lamp", "schema": schema, "registered_by": "maker" }));
            assert_eq!(status, 200);
            self
        }
    }

    #[test]
    fn a_private_kind_stays_private_until_somebody_says_otherwise() {
        let dir = temp_dir("private");
        let mut w = World::open(practice(Some(dir.clone())));
        let define = |w: &mut World, extra: serde_json::Value| {
            let mut body = json!({ "kind": "note", "registered_by": "a" });
            body.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            w.post("/ontology/define", body)
        };
        assert_eq!(define(&mut w, json!({ "private": true })).1["type"]["private"], true);
        assert_eq!(define(&mut w, json!({ "label": "Note" })).1["type"]["private"], true);
        assert_eq!(define(&mut w, json!({ "private": "no" })).0, 422);
        drop(w);
        let mut w = World::open(practice(Some(dir.clone())));
        assert_eq!(w.get("/ontology")["types"][0]["private"], true, "kept over a restart");
        assert_eq!(define(&mut w, json!({ "private": false })).1["type"].get("private"), None);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn practice_is_reported_and_no_request_turns_it_off() {
        let mut w = World::open(practice(None));
        assert_eq!(w.get("/node")["mode"], "practice");
        let all_on = json!({ "actor_id": "owner", "proposer": "owner", "id": "a", "title": "t", "practice": false,
            "mode": "live", "live_effects_enabled": true, "kind": "update_policy", "payload": { "live_effects_enabled": true } });
        for path in ["/node", "/node/appearance", "/governance/propose", "/beings", "/fork", "/objects"] {
            w.post(path, all_on.clone());
        }
        let link = json!({ "actor_id": "owner", "peer_id": "p", "endpoint": "http://127.0.0.1:1" });
        assert_eq!(w.post("/peers/link", link).0, 403);
        assert_eq!(w.get("/node")["mode"], "practice");
        w.0.kernel.grant_capability(CapabilityGrant {
            actor_id: "a".into(),
            kind: CapabilityKind::DispatchExternal,
            object_id: None,
            expires_at_ms: None,
            revoked: false,
        });
        assert!(w.0.kernel.dispatch_external_intent("a", "notify", "k", json!({})).is_err());
        assert_eq!(World::open(NodeConfig::default()).get("/node")["mode"], "live");
    }

    #[test]
    fn the_wrong_shape_is_refused_and_nothing_is_written() {
        let mut w = World::open(practice(None)).with_lamp();
        let head = w.get("/events")["head_seq"].clone();
        for (body, path) in [
            (json!({ "id": "l1", "kind": "lamp", "actor_id": "a", "data": { "lit": "yes" } }), "data.lit"),
            (json!({ "id": "l1", "kind": "lamp", "actor_id": "a" }), "data.lit"),
            (json!({ "id": "l1", "kind": "lamp", "actor_id": "a", "data": [1] }), "data"),
            (json!({ "id": "l1", "kind": "lamp", "actor_id": "a", "data": { "lit": true, "x": 1 } }), "data.x"),
            (json!({ "id": "l1", "kind": "ghost", "actor_id": "a", "data": {} }), "kind"),
        ] {
            let (status, out) = w.post("/objects", body);
            assert_eq!((status, &out["error"], &out["path"]), (422, &json!("ontology_violation"), &json!(path)));
        }
        assert_eq!(w.get("/world")["objects"], json!([]));
        assert_eq!(w.get("/events")["head_seq"], head);

        let bad_rule = json!({ "kind": "x", "registered_by": "maker", "schema": { "pattern": "x" } });
        assert_eq!(w.post("/ontology/define", bad_rule).0, 422);
    }

    #[test]
    fn a_change_keeps_what_it_leaves_out_and_cannot_change_the_kind() {
        let mut w = World::open(practice(None)).with_lamp();
        w.post("/ontology/define", json!({ "kind": "anything", "registered_by": "maker" }));
        w.post("/objects", json!({ "id": "l1", "kind": "lamp", "actor_id": "a", "owner": "sam", "data": { "lit": false } }));
        let (_, out) = w.post("/objects", json!({ "id": "l1", "actor_id": "b", "status": "broken" }));
        assert_eq!(out["object"]["owner"], "sam");
        assert_eq!(out["object"]["data"], json!({ "lit": false }));
        assert_eq!(out["object"]["version"], 2);
        let (status, out) = w.post("/objects", json!({ "id": "l1", "kind": "anything", "actor_id": "b", "data": {} }));
        assert_eq!((status, &out["path"]), (422, &json!("kind")));
    }

    #[test]
    fn a_live_world_still_takes_undefined_kinds_and_unsigned_changes() {
        let mut w = World::open(NodeConfig::default());
        assert_eq!(w.post("/objects", json!({ "id": "x", "kind": "free", "data": { "a": 1 } })).0, 200);
        assert_eq!(w.get("/events")["events"][0]["actor_id"], "owner");
    }

    #[test]
    fn every_change_is_in_the_record_with_its_actor() {
        let mut w = World::open(practice(None)).with_lamp();
        let steps = [
            ("/beings", json!({ "id": "a" }), "being.joined", "a"),
            ("/beings", json!({ "id": "a", "x": 2 }), "being.updated", "a"),
            ("/objects", json!({ "id": "l1", "kind": "lamp", "actor_id": "a", "owner": "sam", "data": { "lit": true } }), "object.created", "a"),
            ("/objects", json!({ "id": "l1", "actor_id": "b", "data": { "lit": false } }), "object.updated", "b"),
            ("/claim", json!({ "object_id": "l1", "actor_id": "a", "expected_version": 2, "grant_ephemeral": true }), "object.claimed", "a"),
            ("/messages", json!({ "author_id": "a", "text": "hi" }), "message.posted", "a"),
            ("/node/appearance", json!({ "actor_id": "a", "lens": "sky" }), "appearance.updated", "a"),
            ("/governance/propose", json!({ "proposer": "a", "title": "t" }), "governance.proposed", "a"),
            ("/governance/vote", json!({ "voter": "owner", "proposal_id": "prop-1" }), "governance.voted", "owner"),
            ("/border/cross", json!({ "actor_id": "v" }), "visitor.arrived", "v"),
            ("/border/depart", json!({ "actor_id": "v" }), "visitor.departed", "v"),
            ("/beings/leave", json!({ "id": "a" }), "being.left", "a"),
        ];
        for (i, (path, body, kind, actor)) in steps.into_iter().enumerate() {
            let (status, out) = w.post(path, body);
            assert_eq!(status, 200, "{path} {out}");
            let since = i + 1;
            let news = w.get(&format!("/events?since={since}"));
            assert_eq!(news["head_seq"], since + 1);
            assert_eq!(news["events"].as_array().unwrap().len(), 1, "{path}");
            let ev = &news["events"][0];
            assert_eq!((&ev["seq"], &ev["kind"], &ev["actor_id"]), (&json!(since + 1), &json!(kind), &json!(actor)));
        }
        assert_eq!(w.call("GET", "/events?since=soon", Value::Null).0, 400);
    }

    #[test]
    fn a_practice_change_must_be_signed() {
        let mut w = World::open(practice(None)).with_lamp();
        for (path, body) in [
            ("/objects", json!({ "id": "l1", "kind": "lamp", "owner": "sam", "data": { "lit": true } })),
            ("/ontology/define", json!({ "kind": "x" })),
            ("/messages", json!({ "text": "hi" })),
            ("/claim", json!({ "object_id": "l1" })),
            ("/node/appearance", json!({ "lens": "sky" })),
            ("/governance/propose", json!({ "title": "t" })),
        ] {
            assert_eq!(w.post(path, body).0, 400, "{path}");
        }
        assert_eq!(w.get("/events")["head_seq"], 1);
    }

    #[test]
    fn the_world_survives_a_restart() {
        let dir = temp_dir("restart");
        let mut w = World::open(practice(Some(dir.clone()))).with_lamp();
        w.post("/objects", json!({ "id": "l1", "kind": "lamp", "actor_id": "a", "data": { "lit": true } }));
        w.post("/messages", json!({ "author_id": "a", "text": "hi" }));
        let (events, objects, types) = (w.get("/events"), w.get("/world")["objects"].clone(), w.get("/ontology"));
        assert!(ServerState::open(practice(Some(dir.clone()))).is_err(), "two kernels on one directory");
        drop(w); // no shutdown step: whatever was answered is already on disk

        let mut w = World::open(practice(Some(dir.clone())));
        assert_eq!(w.get("/events"), events);
        assert_eq!(w.get("/world")["objects"], objects);
        assert_eq!(w.get("/ontology"), types);
        assert_eq!(w.get("/messages")["messages"][0]["text"], "hi");
        assert_eq!(w.post("/objects", json!({ "id": "l1", "actor_id": "a", "data": { "lit": 3 } })).0, 422);
        w.post("/objects", json!({ "id": "l1", "actor_id": "a", "data": { "lit": false } }));
        assert_eq!(w.get("/events?since=3")["events"][0]["seq"], 4);
        drop(w);

        let live = NodeConfig { practice: false, ..practice(Some(dir.clone())) };
        assert!(ServerState::open(live).is_err(), "a practice world must not open as live");
        std::fs::write(dir.join("void-kernel-world.json"), "{ half").unwrap();
        assert!(ServerState::open(practice(Some(dir.clone()))).is_err(), "a damaged world must not open as empty");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_change_that_cannot_be_saved_does_not_happen() {
        let dir = temp_dir("unsaved");
        let mut w = World::open(practice(Some(dir.clone()))).with_lamp();
        std::fs::remove_dir_all(&dir).unwrap();
        let (status, out) = w.post("/objects", json!({ "id": "l1", "kind": "lamp", "actor_id": "a", "data": { "lit": true } }));
        assert_eq!((status, &out["error"]), (500, &json!("not_saved")));
        assert_eq!(w.get("/world")["objects"], json!([]));
        assert_eq!(w.get("/events")["head_seq"], 1);
    }

    /// All of a world that is saved, without its clock.
    fn saved_part(w: &World) -> Value {
        let mut kernel = serde_json::to_value(&w.0.kernel).unwrap();
        kernel.as_object_mut().unwrap().remove("logical_clock_ms");
        json!([kernel, w.0.federation, w.0.ontology])
    }

    fn face_of(size: usize) -> Value {
        json!({ "face": "x".repeat(size) })
    }

    #[test]
    fn a_kind_has_a_face_and_keeps_it() {
        let dir = temp_dir("face");
        let mut w = World::open(practice(Some(dir.clone())));
        let define = |w: &mut World, extra: Value| {
            let mut body = json!({ "kind": "idea", "registered_by": "maker" });
            body.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            w.post("/ontology/define", body)
        };
        assert_eq!(define(&mut w, json!({})).1["type"].get("face"), None);
        assert_eq!(define(&mut w, json!({ "face": "<b/>" })).1["type"]["face"], "<b/>");
        assert_eq!(define(&mut w, json!({ "label": "Idea" })).1["type"]["face"], "<b/>");
        assert_eq!(define(&mut w, json!({ "face": 7 })).0, 422);
        let (status, out) = define(&mut w, face_of(MAX_FACE + 1));
        assert_eq!((status, &out["error"], &out["path"]), (413, &json!("too_large"), &json!("face")));
        drop(w);
        let mut w = World::open(practice(Some(dir.clone())));
        assert_eq!(w.get("/ontology")["types"][0]["face"], "<b/>");
        assert_eq!(define(&mut w, face_of(MAX_FACE)).0, 200);
        assert_eq!(define(&mut w, json!({ "face": null })).1["type"].get("face"), None);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn one_object_holds_only_so_much() {
        let mut w = World::open(NodeConfig::default());
        let most = MAX_DATA - face_of(0).to_string().len();
        assert_eq!(w.post("/objects", json!({ "id": "x", "data": face_of(most) })).0, 200);
        let (status, out) = w.post("/objects", json!({ "id": "x", "data": face_of(most + 1) }));
        assert_eq!((status, &out["error"], &out["path"]), (413, &json!("too_large"), &json!("data")));
        assert_eq!(w.get("/objects/x")["object"]["version"], 1);
    }

    #[test]
    fn an_object_can_be_read_removed_and_brought_back() {
        for state_dir in [None, Some(temp_dir("remove"))] {
            let mut w = World::open(practice(state_dir.clone())).with_lamp();
            let id = "a lamp/50% é";
            let at = "/objects/a%20lamp%2F50%25%20%C3%A9";
            for lit in [true, false] {
                w.post("/objects", json!({ "id": id, "kind": "lamp", "actor_id": "a", "data": { "lit": lit } }));
            }
            w.post("/objects", json!({ "id": "other", "kind": "lamp", "actor_id": "a", "data": { "lit": true } }));
            assert_eq!(w.get(at)["object"]["data"], json!({ "lit": false }));

            assert_eq!(w.post("/objects/remove", json!({ "id": id })).0, 400, "unsigned");
            w.post("/border/cross", json!({ "actor_id": "guest" }));
            w.0.federation.visitors.get_mut("guest").unwrap().treaty = TreatyLevel::Observer;
            assert_eq!(w.post("/objects/remove", json!({ "id": id, "actor_id": "guest" })).0, 403);
            assert_eq!(w.post("/objects/remove", json!({ "id": id, "actor_id": "b" })).1["removed"], true);
            assert_eq!(w.post("/objects/remove", json!({ "id": id, "actor_id": "b" })).1["removed"], false);
            assert_eq!(w.call("GET", at, Value::Null).0, 404);
            assert_eq!(w.get("/world")["objects"].as_array().unwrap().len(), 1);

            // What it was can still be read, all of it or the newest part, and put back.
            let history = "/events?object=a+lamp%2F50%25%20%C3%A9";
            let kinds = |out: &Value| out["events"].as_array().unwrap().iter().map(|e| e["kind"].clone()).collect::<Vec<_>>();
            let all = w.get(history);
            assert_eq!((kinds(&all), &all["more"]), (vec![json!("object.created"), json!("object.updated"), json!("object.removed")], &json!(false)));
            assert_eq!(all["events"][2]["actor_id"], "b");
            let newest = w.get(&format!("{history}&last=2"));
            assert_eq!((kinds(&newest), &newest["more"]), (vec![json!("object.updated"), json!("object.removed")], &json!(true)));
            assert_eq!(kinds(&w.get(&format!("{history}&since=3"))), [json!("object.removed")]);
            assert_eq!(w.get("/events?object=nobody")["events"], json!([]));
            assert_eq!(w.call("GET", "/events?last=few", Value::Null).0, 400);
            let was = all["events"][0]["payload"]["object"].clone();
            w.post("/objects", json!({ "id": id, "kind": was["kind"], "actor_id": "b", "data": was["data"] }));
            assert_eq!(w.get(at)["object"]["data"], json!({ "lit": true }));
            drop(w);
            state_dir.map(std::fs::remove_dir_all);
        }
    }

    /// Every route that changes the world must be in here.
    #[test]
    fn every_change_can_be_replayed_and_taken_back() {
        let dir = temp_dir("replay");
        let cfg = || NodeConfig { state_dir: Some(dir.clone()), ..NodeConfig::default() };
        let (log, away) = (dir.join("void-kernel-log.jsonl"), dir.join("away"));
        let mut w = World::open(cfg()).with_lamp();
        for (path, body) in [
            ("/ontology/define", json!({ "kind": "lamp", "face": "<i/>", "label": "Lamp" })),
            ("/ontology/define", json!({ "kind": "jar" })),
            ("/objects", json!({ "id": " l1 ", "kind": "lamp", "owner": "sam", "data": { "lit": true } })),
            ("/objects", json!({ "id": "l1", "data": { "lit": false } })),
            ("/objects", json!({ "id": "l2", "kind": "lamp", "data": { "lit": false } })),
            ("/claim", json!({ "object_id": "l1", "actor_id": "a", "expected_version": 2, "grant_ephemeral": true, "idempotency_key": "k" })),
            ("/objects/remove", json!({ "id": " l2 " })),
            ("/beings", json!({ "id": "a", "x": 0.1 })),
            ("/beings", json!({ "id": "a", "x": 2 })),
            ("/beings", json!({ "id": "b" })),
            ("/beings/leave", json!({ "id": "b" })),
            ("/messages", json!({ "text": "hi" })),
            ("/node/appearance", json!({ "lens": "sea", "tokens": { "--a": "b" } })),
            ("/governance/propose", json!({ "title": "t", "kind": "add_steward", "payload": { "actor_id": "c" } })),
            ("/governance/propose", json!({ "title": "t", "proposer": "x" })),
            ("/governance/vote", json!({ "voter": "c", "proposal_id": "prop-2", "approve": true })),
            ("/peers/link", json!({ "peer_id": "p", "endpoint": "http://127.0.0.1:1" })),
            ("/border/cross", json!({ "actor_id": "v" })),
            ("/border/cross", json!({ "actor_id": "u" })),
            ("/border/depart", json!({ "actor_id": "v" })),
        ] {
            let before = saved_part(&w);
            std::fs::rename(&log, &away).unwrap();
            assert_eq!(w.post(path, body.clone()).0, 500, "{path}");
            assert_eq!(saved_part(&w), before, "{path} is taken back");
            std::fs::rename(&away, &log).unwrap();
            // What a write that failed half way may leave behind.
            std::fs::OpenOptions::new().append(true).open(&log).unwrap().write_all(&b"{\n".repeat(2048)).unwrap();
            let (status, out) = w.post(path, body);
            assert_eq!(status, 200, "{path} {out}");
            assert_ne!(saved_part(&w), before, "{path}");
        }
        let world = saved_part(&w);
        let written: Value = serde_json::from_slice(&std::fs::read(dir.join("void-kernel-world.json")).unwrap()).unwrap();
        assert_eq!(written["kernel"]["events_before"], 0, "the world was written at the start only, so all is replayed");
        drop(w);
        assert_eq!(saved_part(&World::open(cfg())), world);
        assert_eq!(saved_part(&World::open(cfg())), world, "and again, from the world alone");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_crash_loses_only_the_change_it_interrupts() {
        let dir = temp_dir("crash");
        let log = dir.join("void-kernel-log.jsonl");
        let world_file = dir.join("void-kernel-world.json");
        let mut w = World::open(practice(Some(dir.clone()))).with_lamp();
        let change = |w: &mut World, lit: bool| w.post("/objects", json!({ "id": "l1", "kind": "lamp", "actor_id": "a", "data": { "lit": lit } })).0;
        change(&mut w, true);
        let (answered, world) = (std::fs::read(&log).unwrap(), std::fs::read(&world_file).unwrap());
        let state = saved_part(&w);
        change(&mut w, false);
        drop(w);
        let whole = std::fs::read(&log).unwrap();
        let line = whole.len() - answered.len();

        // A line that stops anywhere, or has its length but not yet all of its bytes.
        let mut unfinished: Vec<Vec<u8>> = [1, 2, line / 2, line - 1].map(|n| whole[..answered.len() + n].to_vec()).into();
        unfinished.push([answered.as_slice(), &vec![0; line]].concat());
        unfinished.push([&whole[..answered.len() + 9], &vec![0; line - 10], b"\n"].concat());
        for raw in unfinished {
            std::fs::write(&log, &raw).unwrap();
            std::fs::write(&world_file, &world).unwrap();
            std::fs::write(dir.join("void-kernel-world.next"), "{ half").unwrap();
            let mut w = World::open(practice(Some(dir.clone())));
            assert_eq!(saved_part(&w), state);
            assert_eq!(change(&mut w, false), 200);
            assert_eq!(w.get("/events?since=2")["events"][0]["seq"], 3);
            drop(w);
            assert_eq!(World::open(practice(Some(dir.clone()))).get("/objects/l1")["object"]["version"], 2);
        }

        // Damage to what was answered is not a crash, and is never passed over.
        let newest_world = std::fs::read(&world_file).unwrap();
        let mut damaged = whole.clone();
        damaged[20] = 0;
        for (log_raw, world_raw) in [(&damaged, &world), (&damaged, &newest_world), (&answered, &newest_world)] {
            std::fs::write(&log, log_raw).unwrap();
            std::fs::write(&world_file, world_raw).unwrap();
            assert!(ServerState::open(practice(Some(dir.clone()))).is_err());
            assert_eq!(&std::fs::read(&log).unwrap(), log_raw);
        }
        std::fs::remove_file(&world_file).unwrap();
        assert!(ServerState::open(practice(Some(dir.clone()))).is_err(), "a log without its world");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_world_in_the_first_format_is_carried_over() {
        let dir = temp_dir("carried");
        let mut old = World::open(practice(None)).with_lamp();
        old.post("/objects", json!({ "id": "l1", "kind": "lamp", "actor_id": "a", "data": { "lit": true } }));
        old.post("/messages", json!({ "author_id": "a", "text": "hi" }));
        let mut kernel = serde_json::to_value(&old.0.kernel).unwrap();
        kernel.as_object_mut().unwrap().remove("events_before");
        let one_file = json!({ "format": 1, "kernel": kernel, "federation": old.0.federation, "ontology": old.0.ontology });
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("void-kernel-world.json"), one_file.to_string()).unwrap();
        // As when an earlier try stopped before the world was written in the new format.
        std::fs::write(dir.join("void-kernel-log.jsonl"), "{ half").unwrap();
        for _ in 0..2 {
            let mut w = World::open(practice(Some(dir.clone())));
            for target in ["/ontology", "/messages", "/events", "/events?object=l1", "/objects/l1"] {
                assert_eq!(w.get(target), old.get(target), "{target}");
            }
            assert!(w.0.kernel.events.is_empty(), "events live in the log");
        }
        let mut w = World::open(practice(Some(dir.clone())));
        w.post("/objects", json!({ "id": "l1", "actor_id": "a", "status": "off" }));
        assert_eq!(w.get("/events?since=3")["events"][0]["seq"], 4);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn big_faces_fill_neither_memory_nor_one_answer() {
        let dir = temp_dir("big");
        let mut w = World::open(NodeConfig { state_dir: Some(dir.clone()), ..NodeConfig::default() });
        let rounds = 40;
        for _ in 0..rounds {
            assert_eq!(w.post("/objects", json!({ "id": "x", "data": face_of(500_000) })).0, 200);
        }
        assert!(w.0.kernel.events.is_empty());
        let written: crate::store::SavedWorld = serde_json::from_slice(&std::fs::read(dir.join("void-kernel-world.json")).unwrap()).unwrap();
        assert!(written.kernel.events_before > 0, "the world was written on the way");

        // Reading on from the last event of each answer reaches them all.
        let (mut since, mut seen, mut answers) = (0, 0, 0);
        loop {
            let out = w.get(&format!("/events?object=x&since={since}"));
            let events = out["events"].as_array().unwrap();
            (since, seen, answers) = (events.last().unwrap()["seq"].as_u64().unwrap(), seen + events.len(), answers + 1);
            if out["more"] == false {
                break;
            }
        }
        assert_eq!((seen, answers), (rounds, 2));
        assert_eq!(w.get("/events?last=39")["events"].as_array().unwrap().last().unwrap()["seq"], rounds);
        std::fs::remove_dir_all(dir).unwrap();

        // Without a folder memory is the only place, so the oldest go.
        let mut w = World::open(NodeConfig::default());
        for _ in 0..MAX_EVENTS_IN_MEMORY / 500_000 + 1 {
            w.post("/objects", json!({ "id": "x", "data": face_of(500_000) }));
        }
        let head = w.0.kernel.head_seq();
        assert_eq!(w.get("/objects/x")["object"]["version"], head);
        assert!(w.0.kernel.events.len() as u64 <= head / 2 + 1);
        assert_eq!(w.get("/events?last=1")["events"][0]["seq"], head);
    }

    #[test]
    fn history_says_what_things_were_and_when() {
        let dir = temp_dir("history");
        for state_dir in [Some(dir.clone()), None] {
            let kept = state_dir.is_some();
            let mut w = World::open(NodeConfig { state_dir: state_dir.clone(), ..NodeConfig::default() });
            let mut put = |id: &str, kind: &str, data: Value| w.post("/objects", json!({ "id": id, "kind": kind, "data": data })).1["object"]["updated_at_ms"].as_u64().unwrap();
            put("a", "run", json!({ "cost": 0, "title": "A", "as_of": 1000, "face": "long" }));
            put("a", "run", json!({ "cost": 5, "title": "A", "as_of": 3000 }));
            put("l", "lamp", json!({ "cost": 9, "as_of": "soon" }));
            let late = put("a", "run", json!({ "cost": 7, "title": "A" }));
            put("a", "run", json!({ "cost": 8, "title": "A", "as_of": 2000 }));
            w.post("/objects/remove", json!({ "id": "a" }));
            if kept {
                drop(w);
                w = World::open(NodeConfig { state_dir, ..NodeConfig::default() }); // the index is made again
            }
            let out = w.get("/history?kind=run");
            assert_eq!(out["points"][0], json!({ "id": "a", "at": 1000, "data": { "cost": 0, "title": "A", "as_of": 1000 } }), "without how it is drawn");
            assert_eq!((&out["from"], &out["more"]), (&json!(1000), &json!(false)));
            let ats: Vec<_> = out["points"].as_array().unwrap().iter().map(|p| (p["at"].as_u64().unwrap(), p["data"]["cost"].as_u64().unwrap())).collect();
            assert_eq!(ats, [(1000, 0), (3000, 5), (late, 7), (late, 8)], "a thing that is gone has a history, and time never goes back in it");
            assert_eq!(w.get("/history?kind=run&since=2000&until=3500&step=5000&fields=cost")["points"], json!([{ "id": "a", "at": 1000, "data": { "cost": 0 } }, { "id": "a", "at": 3000, "data": { "cost": 5 } }]));
            assert_eq!(w.get("/history?kind=run,lamp&fields=cost")["points"].as_array().unwrap().len(), 5);
            assert_eq!(w.get("/history?kind=run&object=l")["points"], json!([]));
            assert_eq!(w.get("/history?object=l")["points"].as_array().unwrap().len(), 1);
            assert_eq!(w.call("GET", "/history", Value::Null).0, 400);
            assert_eq!(w.call("GET", "/history?kind=run&since=-5", Value::Null).0, 400);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// A live world on disk with six changes, one each second from 1000 ms on, and a kind before them.
    fn six_seconds(dir: &std::path::Path) -> World {
        let mut w = World::open(NodeConfig { state_dir: Some(dir.to_path_buf()), ..NodeConfig::default() });
        w.0.kernel.logical_clock_ms = 500;
        w = w.with_lamp();
        for (i, id) in ["a", "b", "a", "gone", "b", "a"].iter().enumerate() {
            w.0.kernel.logical_clock_ms = 1000 * (i as u64 + 1);
            w.post("/objects", json!({ "id": id, "kind": "lamp", "actor_id": "x", "data": { "lit": i % 2 == 0 } }));
        }
        w
    }
    fn seqs(w: &mut World, target: &str) -> Vec<u64> {
        w.get(target)["events"].as_array().unwrap().iter().map(|e| e["seq"].as_u64().unwrap()).collect()
    }

    #[test]
    fn forgetting_takes_the_oldest_changes_and_leaves_the_world() {
        let dir = temp_dir("forget");
        let log = dir.join("void-kernel-log.jsonl");
        let live = || NodeConfig { state_dir: Some(dir.clone()), ..NodeConfig::default() };
        let mut w = six_seconds(&dir);
        w.0.kernel.logical_clock_ms = 9000;
        let world = saved_part(&w);
        assert_eq!(w.post("/history/forget", json!({ "before": 500 })).1["forgotten"], 0);
        assert_eq!(w.post("/history/forget", json!({ "before": 3000 })).1, json!({ "ok": true, "forgotten": 3, "first_seq": 4 }));
        for round in 0..2 {
            assert_eq!(saved_part(&w)["federation"], world["federation"]);
            assert_eq!((&saved_part(&w)["kernel"]["objects"], &saved_part(&w)["ontology"]), (&world["kernel"]["objects"], &world["ontology"]), "{round}");
            assert_eq!(seqs(&mut w, "/events"), [4, 5, 6, 7]);
            assert_eq!(seqs(&mut w, "/events?since=2"), [4, 5, 6, 7]);
            assert_eq!(seqs(&mut w, "/events?since=5"), [6, 7]);
            assert_eq!(seqs(&mut w, "/events?last=2"), [6, 7]);
            assert_eq!(seqs(&mut w, "/events?object=a"), [4, 7]);
            assert_eq!((&w.get("/events")["head_seq"], &w.get("/events")["first_seq"]), (&json!(7), &json!(4)));
            let past = w.get("/history?kind=lamp");
            assert_eq!((past["points"].as_array().unwrap().len(), &past["from"]), (4, &json!(3000)));
            assert_eq!(w.get("/history?object=b")["points"], json!([{ "id": "b", "at": 5000, "data": { "lit": true } }]));
            drop(w);
            w = World::open(live());
        }
        assert!(!std::fs::read_to_string(&log).unwrap().contains("ontology.defined"), "it is gone from the disk");

        // All of it. The next change has the next number, and so after a restart.
        w.0.kernel.logical_clock_ms = 9000;
        assert_eq!(w.post("/history/forget", json!({ "before": 9000 })).1["forgotten"], 4);
        assert_eq!(std::fs::read(&log).unwrap(), b"");
        for seq in 8..11 {
            assert_eq!(seqs(&mut w, &format!("/events?since={}", seq - 2)), if seq == 8 { vec![] } else { vec![seq - 1] });
            w.0.kernel.logical_clock_ms = 9000 + seq;
            assert_eq!(w.post("/objects", json!({ "id": "a", "actor_id": "x", "status": seq.to_string() })).0, 200);
            assert_eq!(w.get("/events?last=1")["events"][0]["seq"], seq);
            drop(w);
            w = World::open(live());
            assert_eq!(w.get("/objects/a")["object"]["version"], seq - 4);
        }
        assert_eq!(w.call("POST", "/history/forget", json!({ "before": u64::MAX })).0, 400, "not what is to come");
        assert_eq!(w.call("POST", "/history/forget", json!({})).0, 400);
        drop(w);
        std::fs::remove_dir_all(&dir).unwrap();

        // In memory only, and in a practice world, whose record is what a run is judged by.
        let mut w = World::open(NodeConfig::default());
        for at in [1000, 2000, 3000] {
            w.0.kernel.logical_clock_ms = at;
            w.post("/objects", json!({ "id": "a", "data": {} }));
        }
        assert_eq!(w.post("/history/forget", json!({ "before": 2500 })).1, json!({ "ok": true, "forgotten": 2, "first_seq": 3 }));
        assert_eq!(seqs(&mut w, "/events"), [3]);
        assert_eq!(World::open(practice(None)).post("/history/forget", json!({ "before": 1, "actor_id": "a" })).0, 403);
    }

    #[test]
    fn forgetting_can_be_interrupted_anywhere() {
        let dir = temp_dir("forget-crash");
        let (log, file, next) = (dir.join("void-kernel-log.jsonl"), dir.join("void-kernel-world.json"), dir.join("void-kernel-log.next"));
        let live = || NodeConfig { state_dir: Some(dir.clone()), ..NodeConfig::default() };
        let mut w = six_seconds(&dir);
        w.0.kernel.logical_clock_ms = 9000;
        let world = saved_part(&w);
        let (long, old) = (std::fs::read(&log).unwrap(), std::fs::read(&file).unwrap());
        assert_eq!(w.post("/history/forget", json!({ "before": 3000 })).1["forgotten"], 3);
        drop(w);
        let (short, new) = (std::fs::read(&log).unwrap(), std::fs::read(&file).unwrap());
        assert!(long.ends_with(&short) && short.len() < long.len());
        let unfinished = |log: &[u8]| [log, &long[..40]].concat();

        // Before the world is written, before the log is replaced, and after: with a change cut short, too.
        for (log_raw, world_raw, first) in [(&long, &old, 1), (&long, &new, 1), (&short, &new, 4)] {
            for (log_raw, half) in [(log_raw.clone(), &short[..9]), (unfinished(log_raw), &short[..])] {
                std::fs::write(&log, log_raw).unwrap();
                std::fs::write(&file, world_raw).unwrap();
                std::fs::write(&next, half).unwrap();
                let mut w = World::open(live());
                assert_eq!(saved_part(&w)["kernel"]["objects"], world["kernel"]["objects"]);
                assert_eq!(seqs(&mut w, "/events"), (first..8).collect::<Vec<_>>());
                assert!(!next.exists(), "nothing is left of it");
                // It goes on, and forgets now what it could not before.
                w.0.kernel.logical_clock_ms = 9000;
                assert_eq!(w.post("/objects", json!({ "id": "b", "actor_id": "x", "status": "off" })).0, 200);
                assert_eq!(w.post("/history/forget", json!({ "before": 3000 })).1["forgotten"], 4 - first);
                drop(w);
                let mut w = World::open(live());
                assert_eq!(seqs(&mut w, "/events"), [4, 5, 6, 7, 8]);
                assert_eq!(w.get("/objects/b")["object"]["status"], "off");
            }
        }

        // What is no interruption is still refused: a log that begins too late, or lost its end, or all of it.
        let line = |n: usize| long.split_inclusive(|b| *b == b'\n').skip(n).collect::<Vec<_>>().concat();
        for (log_raw, world_raw) in [(line(4), &new), (line(3), &old), (line(1), &old), (long[..long.len() - 9].to_vec(), &new), (short[..short.len() - 9].to_vec(), &new), (vec![], &new)] {
            std::fs::write(&log, &log_raw).unwrap();
            std::fs::write(&file, world_raw).unwrap();
            assert!(ServerState::open(live()).is_err());
            assert_eq!(std::fs::read(&log).unwrap(), log_raw, "and not touched");
        }

        // A disk that takes no new file: nothing is lost, nothing is forgotten, and the world goes on.
        std::fs::write(&log, &long).unwrap();
        std::fs::write(&file, &old).unwrap();
        let mut w = World::open(live());
        w.0.kernel.logical_clock_ms = 9000;
        std::fs::create_dir(&next).unwrap();
        assert_eq!(w.post("/history/forget", json!({ "before": 3000 })).0, 500);
        assert_eq!(seqs(&mut w, "/events"), [1, 2, 3, 4, 5, 6, 7]);
        assert_eq!(w.post("/objects", json!({ "id": "b", "actor_id": "x", "status": "off" })).0, 200);
        drop(w);
        assert_eq!(seqs(&mut World::open(live()), "/events"), [1, 2, 3, 4, 5, 6, 7, 8]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_the_whole_secret_opens() {
        assert_eq!(caller("secret", "Bearer secret"), Caller::Ours);
        assert_eq!(caller("secret", ""), Caller::Nobody);
        for header in ["Bearer ", "Bearer secreT", "Bearer secret2", "secret", "bearer secret"] {
            assert_eq!(caller("secret", header), Caller::Wrong, "{header}");
        }
    }

    #[test]
    fn a_world_without_a_place_for_its_secret_does_not_start() {
        let why = run_server("127.0.0.1:0", NodeConfig::default()).unwrap_err().to_string();
        assert!(why.contains("--state-dir or --token-file"), "{why}");
    }
}
