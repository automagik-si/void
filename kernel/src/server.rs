//! Persistent Live Rust MMO World Server (`void-kernel serve`)
//!
//! One `void-kernel` process = One Sovereign World Node.
//! Pure stdlib HTTP/1.1 server (zero extra crate bloat, <2s release compile, sub-ms response):
//! - Sovereign Node Identity & Composable Governance (`GET /node`, `GET /governance`, `POST /governance/propose`, `POST /governance/vote`)
//! - Spatial Peering & Portals (`GET /peers`, `POST /peers/link`, `POST /border/cross`, `POST /border/depart`)
//! - Dynamic Ontology Registry (`GET /ontology`, `POST /ontology/define`) — zero hardcoded world types!
//! - Live World State & Optimistic Commits (`GET /world`, `POST /objects`, `POST /claim`)
//! - Live Counterfactual Fork Engine (`POST /fork`)

use crate::WorldKernel;
use crate::contract::{CapabilityGrant, CapabilityKind, VisibilityScope, WorldObject};
use crate::federation::{
    BeingState, EntryPolicy, FederationState, GovernanceModel, LinkKind, NodeIdentity, PeerLink,
    TreatyLevel,
};
use crate::fork::{ForkScenario, fork_futures};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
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
        let mut kernel = WorldKernel::new(true);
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

fn write_json(stream: &mut TcpStream, status: u16, reason: &str, body: &serde_json::Value) {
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

fn handle_client(mut stream: TcpStream, shared: Arc<Mutex<ServerState>>) {
    let t0 = Instant::now();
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
    let path = parts[1].split('?').next().unwrap_or("/");

    let mut content_len: usize = 0;
    loop {
        let mut h = String::new();
        if reader.read_line(&mut h).unwrap_or(0) == 0 || h == "\r\n" || h == "\n" {
            break;
        }
        if let Some((k, v)) = h.split_once(':')
            && k.eq_ignore_ascii_case("content-length")
        {
            content_len = v.trim().parse().unwrap_or(0).min(1_048_576);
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

    let mut st = shared.lock().unwrap();
    st.requests += 1;
    st.kernel.logical_clock_ms = now_ms();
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
            write_json(&mut stream, 200, "OK", &out);
        }
        ("GET", "/node") => {
            let out = serde_json::json!({
                "ok": true,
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
            write_json(&mut stream, 200, "OK", &out);
        }
        ("POST", "/node/appearance") => {
            let actor = body_json.get("actor_id").and_then(|v| v.as_str()).unwrap_or("owner");
            let lens = body_json.get("lens").and_then(|v| v.as_str()).map(String::from);
            let theme_name = body_json.get("theme_name").and_then(|v| v.as_str()).map(String::from);
            let tagline = body_json.get("tagline").and_then(|v| v.as_str()).map(String::from);
            let tokens = body_json.get("tokens").and_then(|v| v.as_object()).map(|m| {
                m.iter()
                    .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                    .collect::<BTreeMap<String, String>>()
            });
            match st.federation.update_appearance(actor, lens, theme_name, tagline, tokens) {
                Ok(app) => {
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
                    write_json(&mut stream, 200, "OK", &serde_json::json!({ "ok": true, "appearance": app }));
                }
                Err(err) => {
                    write_json(&mut stream, 403, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                }
            }
        }
        ("GET", "/beings") => {
            write_json(&mut stream, 200, "OK", &serde_json::json!({
                "ok": true,
                "beings": st.federation.beings.values().collect::<Vec<_>>(),
            }));
        }
        ("POST", "/beings") => {
            let id = body_json.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if id.is_empty() {
                write_json(&mut stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "id required" }));
                return;
            }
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
            log_line(
                &node_id,
                "BEING",
                "\x1b[32m",
                "upsert",
                &format!("id={} kind={} pos=({:.0},{:.0}) ({}µs)", saved.id, saved.kind, saved.x, saved.y, t0.elapsed().as_micros()),
            );
            write_json(&mut stream, 200, "OK", &serde_json::json!({ "ok": true, "being": saved }));
        }
        ("GET", "/messages") => {
            write_json(&mut stream, 200, "OK", &serde_json::json!({
                "ok": true,
                "messages": st.federation.messages,
            }));
        }
        ("POST", "/messages") => {
            let channel = body_json.get("channel").and_then(|v| v.as_str()).unwrap_or("general");
            let author_id = body_json.get("author_id").and_then(|v| v.as_str()).unwrap_or("owner");
            let author_name = body_json.get("author_name").and_then(|v| v.as_str()).unwrap_or(author_id);
            let text = body_json.get("text").and_then(|v| v.as_str()).unwrap_or("");
            let ts = st.kernel.logical_clock_ms;
            match st.federation.append_message(channel, author_id, author_name, text, ts) {
                Ok(msg) => {
                    log_line(
                        &node_id,
                        "MSG",
                        "\x1b[36m",
                        channel,
                        &format!("by={} len={} ({}µs)", author_id, msg.text.len(), t0.elapsed().as_micros()),
                    );
                    write_json(&mut stream, 200, "OK", &serde_json::json!({ "ok": true, "message": msg }));
                }
                Err(err) => {
                    write_json(&mut stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": err }));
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
            write_json(&mut stream, 200, "OK", &out);
        }
        ("POST", "/governance/propose") => {
            let proposer = body_json.get("proposer").and_then(|v| v.as_str()).unwrap_or("owner");
            let title = body_json.get("title").and_then(|v| v.as_str()).unwrap_or("");
            let kind = body_json.get("kind").and_then(|v| v.as_str()).unwrap_or("update_policy");
            let payload = body_json.get("payload").cloned().unwrap_or(serde_json::json!({}));
            let ts = st.kernel.logical_clock_ms;
            match st.federation.propose(proposer, title, kind, payload, ts) {
                Ok(prop) => {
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
                    write_json(&mut stream, 200, "OK", &serde_json::json!({
                        "ok": true,
                        "proposal": prop,
                        "constitution": st.federation.constitution,
                    }));
                }
                Err(err) => {
                    write_json(&mut stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": err }));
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
                    write_json(&mut stream, 200, "OK", &serde_json::json!({
                        "ok": true,
                        "proposal": prop,
                        "constitution": st.federation.constitution,
                    }));
                }
                Err(err) => {
                    let code = if err.contains("steward") { 403 } else { 400 };
                    write_json(&mut stream, code, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                }
            }
        }
        ("GET", "/peers") => {
            write_json(&mut stream, 200, "OK", &serde_json::json!({
                "ok": true,
                "node_id": st.federation.identity.node_id,
                "peers": st.federation.peers.values().collect::<Vec<_>>(),
            }));
        }
        ("POST", "/peers/link") => {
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
                    write_json(&mut stream, 200, "OK", &serde_json::json!({ "ok": true, "peer": saved }));
                }
                Err(err) => {
                    let code = if err.contains("governance") { 403 } else { 400 };
                    write_json(&mut stream, code, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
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
                write_json(&mut stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "actor_id required" }));
                return;
            }
            let ts = st.kernel.logical_clock_ms;
            match st.federation.admit_visitor(actor, display_name, from_node, invited, pos, ts) {
                Ok(rec) => {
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
                    write_json(&mut stream, 200, "OK", &serde_json::json!({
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
                    write_json(&mut stream, 403, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                }
            }
        }
        ("POST", "/border/depart") => {
            let actor = body_json.get("actor_id").and_then(|v| v.as_str()).unwrap_or("").trim();
            let removed = st.federation.depart_visitor(actor);
            log_line(
                &node_id,
                "BORDER",
                "\x1b[34m",
                "depart",
                &format!("actor={} was_present={} ({}µs)", actor, removed, t0.elapsed().as_micros()),
            );
            write_json(&mut stream, 200, "OK", &serde_json::json!({ "ok": true, "removed": removed }));
        }
        ("GET", "/ontology") => {
            let types: Vec<&OntologyType> = st.ontology.values().collect();
            write_json(&mut stream, 200, "OK", &serde_json::json!({ "ok": true, "types": types }));
        }
        ("POST", "/ontology/define") => {
            let kind = body_json.get("kind").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let registered_by = body_json.get("registered_by").and_then(|v| v.as_str()).unwrap_or("owner").to_string();
            if kind.is_empty() {
                write_json(&mut stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "kind required" }));
                return;
            }
            let visitor_treaty = st.federation.visitors.get(&registered_by).map(|v| v.treaty);
            if let Err(err) = st.federation.constitution.can_define_ontology(&registered_by, visitor_treaty) {
                log_line(&node_id, "GOV", "\x1b[31m", "deny", &format!("ontology.define actor={} reason={}", registered_by, err));
                write_json(&mut stream, 403, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                return;
            }
            let next_ver = st.ontology.get(&kind).map(|o| o.version + 1).unwrap_or(1);
            let entry = OntologyType {
                kind: kind.clone(),
                label: body_json.get("label").and_then(|v| v.as_str()).unwrap_or(&kind).to_string(),
                schema: body_json.get("schema").cloned().unwrap_or(serde_json::json!({})),
                actions: body_json
                    .get("actions")
                    .and_then(|v| v.as_array())
                    .map(|arr| arr.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                    .unwrap_or_default(),
                registered_by: registered_by.clone(),
                version: next_ver,
            };
            st.ontology.insert(kind.clone(), entry.clone());
            log_line(
                &node_id,
                "ONTO",
                "\x1b[36m",
                "define",
                &format!("kind={} v{} by={} actions={} ({}µs)", kind, next_ver, entry.registered_by, entry.actions.len(), t0.elapsed().as_micros()),
            );
            write_json(&mut stream, 200, "OK", &serde_json::json!({ "ok": true, "type": entry }));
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
            write_json(&mut stream, 200, "OK", &out);
        }
        ("POST", "/objects") => {
            let id = body_json.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let kind = body_json.get("kind").and_then(|v| v.as_str()).unwrap_or("entity").to_string();
            let actor = body_json.get("owner").and_then(|v| v.as_str()).unwrap_or("owner");
            if id.is_empty() {
                write_json(&mut stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "id required" }));
                return;
            }
            let visitor_treaty = st.federation.visitors.get(actor).map(|v| v.treaty);
            if let Err(err) = st.federation.constitution.can_build(actor, visitor_treaty) {
                log_line(&node_id, "GOV", "\x1b[31m", "deny", &format!("objects.upsert actor={} reason={}", actor, err));
                write_json(&mut stream, 403, "Forbidden", &serde_json::json!({ "ok": false, "error": err }));
                return;
            }
            let next_ver = st.kernel.objects.get(&id).map(|o| o.version + 1).unwrap_or(1);
            let mut data = BTreeMap::new();
            if let Some(obj) = body_json.get("data").and_then(|v| v.as_object()) {
                for (k, v) in obj {
                    data.insert(k.clone(), v.clone());
                }
            }
            let entity = WorldObject {
                id: id.clone(),
                kind: kind.clone(),
                version: next_ver,
                owner: body_json.get("owner").and_then(|v| v.as_str()).map(String::from),
                status: body_json.get("status").and_then(|v| v.as_str()).unwrap_or("active").to_string(),
                visibility: VisibilityScope::Public,
                data,
                updated_at_ms: st.kernel.logical_clock_ms,
            };
            st.kernel.seed_object(entity.clone());
            log_line(
                &node_id,
                "WORLD",
                "\x1b[32m",
                "upsert",
                &format!("object={} kind={} v{} ({}µs)", id, kind, next_ver, t0.elapsed().as_micros()),
            );
            write_json(&mut stream, 200, "OK", &serde_json::json!({ "ok": true, "object": entity }));
        }
        ("POST", "/claim") => {
            let actor = body_json.get("actor_id").and_then(|v| v.as_str()).unwrap_or("agent");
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
            match st.kernel.claim_object(actor, obj_id, expected, idem) {
                Ok(updated) => {
                    log_line(
                        &node_id,
                        "CLAIM",
                        "\x1b[32m",
                        "commit",
                        &format!("actor={} object={} v{}->v{} ({}µs)", actor, obj_id, expected, updated.version, t0.elapsed().as_micros()),
                    );
                    write_json(&mut stream, 200, "OK", &serde_json::json!({ "ok": true, "object": updated }));
                }
                Err(err) => {
                    log_line(
                        &node_id,
                        "GATE",
                        "\x1b[33m",
                        "reject",
                        &format!("actor={} object={} err={:?}", actor, obj_id, err),
                    );
                    write_json(&mut stream, 409, "Conflict", &serde_json::json!({ "ok": false, "error": err }));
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
            write_json(&mut stream, 200, "OK", &serde_json::to_value(&result).unwrap());
        }
        _ => {
            write_json(&mut stream, 404, "Not Found", &serde_json::json!({ "ok": false, "error": "not_found", "path": path }));
        }
    }
}

pub fn run_server(addr: &str, cfg: NodeConfig) -> std::io::Result<()> {
    let listener = TcpListener::bind(addr)?;
    let node_id = cfg.node_id.clone();
    let node_name = cfg.name.clone();
    let model = cfg.governance_model;
    let entry = cfg.entry_policy;
    let shared = Arc::new(Mutex::new(ServerState::with_config(cfg)));

    log_line(
        &node_id,
        "BOOT",
        "\x1b[32m",
        "world-node",
        &format!(
            "void-kernel v{} \"{}\" online on http://{} (gov={:?} entry={:?})",
            env!("CARGO_PKG_VERSION"),
            node_name,
            addr,
            model,
            entry
        ),
    );

    let tick_state = Arc::clone(&shared);
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        let mut st = tick_state.lock().unwrap();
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
