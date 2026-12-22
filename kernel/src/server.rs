//! Persistent Live Rust MMO World Server (`void-kernel serve`)
//!
//! One `void-kernel` process = One Sovereign World Node.
//! Pure stdlib HTTP/1.1 server (zero extra crate bloat, <2s release compile, sub-ms response):
//! - Sovereign Node Identity & Composable Governance (`GET /node`, `GET /governance`, `POST /governance/propose`, `POST /governance/vote`)
//! - Spatial Peering & Portals (`GET /peers`, `POST /peers/link`, `POST /border/cross`, `POST /border/depart`)
//! - Dynamic Ontology Registry (`GET /ontology`, `POST /ontology/define`) — zero hardcoded world types!
//! - Live World State & Optimistic Commits (`GET /world`, `POST /objects`, `POST /claim`)
//! - One ordered record of every committed change and who made it (`GET /events?since=<seq>`)
//! - Live Counterfactual Fork Engine (`POST /fork`)

use crate::WorldKernel;
use crate::contract::{CapabilityGrant, CapabilityKind, VisibilityScope, WorldObject};
use crate::ontology::{Violation, check_data, check_schema};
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
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OntologyType {
    pub kind: String,
    pub label: String,
    pub schema: serde_json::Value,
    pub actions: Vec<String>,
    pub registered_by: String,
    pub version: u64,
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
    /// When set, every request except `GET /health` must carry it as a bearer token.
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
            tick: 0,
            started_at: Instant::now(),
            requests: 0,
            forks_run: 0,
        }
    }

    /// Open the world saved in `cfg.state_dir`, or start a new one there.
    /// A saved world keeps its own rules and record; only its identity follows the configuration.
    fn open(cfg: NodeConfig) -> std::io::Result<(Self, Option<Store>)> {
        let Some(dir) = cfg.state_dir.clone() else {
            return Ok((Self::with_config(cfg), None));
        };
        let store = Store::open(&dir)?;
        let practice = cfg.practice;
        let mut st = Self::with_config(cfg);
        if let Some(saved) = store.load()? {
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
        st.save_to(&store)?;
        Ok((st, Some(store)))
    }

    fn save_to(&self, store: &Store) -> std::io::Result<()> {
        store.save(&self.kernel, &self.federation, &self.ontology)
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
}

fn write_json(reply: &mut Reply, status: u16, reason: &str, body: &serde_json::Value) {
    *reply = Reply { status, reason: reason.to_string(), body: body.clone() };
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

fn send(stream: &mut TcpStream, reply: &Reply) {
    let Reply { status, reason, body } = reply;
    let payload = body.to_string();
    let resp = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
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

/// Whether a request may pass, given its `Authorization` header. Compares in constant time.
fn may_enter(token: Option<&str>, method: &str, path: &str, authorization: &str) -> bool {
    let Some(token) = token else { return true };
    if (method, path) == ("GET", "/health") {
        return true;
    }
    let given = authorization.strip_prefix("Bearer ").unwrap_or("").as_bytes();
    given.len() == token.len() && given.iter().zip(token.as_bytes()).fold(0, |diff, (a, b)| diff | (a ^ b)) == 0
}

/// What every connection shares.
struct Shared {
    state: Mutex<ServerState>,
    store: Option<Store>,
    token: Option<String>,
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
                content_len = v.trim().parse().unwrap_or(0).min(1_048_576);
            } else if k.eq_ignore_ascii_case("authorization") {
                authorization = v.trim().to_string();
            }
        }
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

    if method == "OPTIONS" {
        let _ = stream.write_all(b"HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nConnection: close\r\n\r\n");
        return;
    }

    if !may_enter(shared.token.as_deref(), method, path, &authorization) {
        let mut reply = Reply::default();
        write_json(&mut reply, 401, "Unauthorized", &serde_json::json!({ "ok": false, "error": "token_required" }));
        send(&mut stream, &reply);
        return;
    }

    let mut st = shared.state.lock().unwrap();
    st.requests += 1;
    st.kernel.logical_clock_ms = now_ms();
    let reply = answer(&mut st, shared.store.as_ref(), method, path, query, &body_json);
    drop(st);
    send(&mut stream, &reply);
}

/// Route one request, and save the world before a change is answered. A change that cannot be
/// saved is undone, so the world never holds anything its file does not.
fn answer(
    st: &mut ServerState,
    store: Option<&Store>,
    method: &str,
    path: &str,
    query: &str,
    body: &serde_json::Value,
) -> Reply {
    let before = (store.is_some() && method != "GET")
        .then(|| (st.kernel.clone(), st.federation.clone(), st.ontology.clone()));
    let mut reply = Reply::default();
    route(st, method, path, query, body, &mut reply);
    if let (Some(store), Some((kernel, federation, ontology))) = (store, before)
        && st.kernel.events.len() != kernel.events.len()
        && let Err(e) = st.save_to(store)
    {
        eprintln!("void-kernel could not save the world: {e}");
        st.kernel = kernel;
        st.federation = federation;
        st.ontology = ontology;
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
                "events": st.kernel.events.len(),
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
                "events_count": st.kernel.events.len(),
            });
            write_json(stream, 200, "OK", &out);
        }
        ("GET", "/events") => {
            let since = query.split('&').find_map(|p| p.strip_prefix("since=")).unwrap_or("0");
            let Ok(since) = since.parse::<u64>() else {
                write_json(stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "since must be a whole number" }));
                return;
            };
            write_json(stream, 200, "OK", &serde_json::json!({
                "ok": true,
                "events": st.kernel.events.iter().filter(|e| e.seq > since).collect::<Vec<_>>(),
                "head_seq": st.kernel.events.len(),
            }));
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
    let token = cfg.token.clone();
    let (state, store) = ServerState::open(cfg)?;
    let mode = state.mode();
    let objects = state.kernel.objects.len();
    let shared = Arc::new(Shared { state: Mutex::new(state), store, token });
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
        if st.tick % 15 == 0 {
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

    struct World(ServerState, Option<Store>);

    impl World {
        fn open(cfg: NodeConfig) -> Self {
            let (st, store) = ServerState::open(cfg).unwrap();
            Self(st, store)
        }
        fn call(&mut self, method: &str, target: &str, body: Value) -> (u16, Value) {
            let (path, query) = target.split_once('?').unwrap_or((target, ""));
            let reply = answer(&mut self.0, self.1.as_ref(), method, path, query, &body);
            (reply.status, reply.body)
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

        let bad_rule = json!({ "kind": "x", "registered_by": "maker", "schema": { "minimum": 1 } });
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

    #[test]
    fn a_token_guards_everything_but_health() {
        let key = Some("secret");
        assert!(may_enter(None, "POST", "/objects", ""));
        assert!(may_enter(key, "GET", "/health", ""));
        assert!(may_enter(key, "GET", "/world", "Bearer secret"));
        for header in ["", "Bearer ", "Bearer secreT", "Bearer secret2", "secret"] {
            assert!(!may_enter(key, "GET", "/world", header), "{header}");
        }
    }
}
