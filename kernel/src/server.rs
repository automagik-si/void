//! Persistent Live Rust MMO World Server (`void-kernel serve`)
//!
//! Pure stdlib HTTP/1.1 server (zero extra crate bloat, <2s release compile, sub-ms response):
//! - Dynamic Ontology Registry (`GET /ontology`, `POST /ontology/define`) — zero hardcoded world types!
//! - Live World State & Optimistic Commits (`GET /world`, `POST /objects`, `POST /claim`, `GET /events`)
//! - Live Counterfactual Fork Engine (`POST /fork`)
//! - Live colorized MMO Engine Console logs to stdout (ticks, commits, forks, ontology, µs latency)

use crate::WorldKernel;
use crate::contract::{CapabilityGrant, CapabilityKind, VisibilityScope, WorldObject};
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

pub struct ServerState {
    pub kernel: WorldKernel,
    pub ontology: BTreeMap<String, OntologyType>,
    pub tick: u64,
    pub started_at: Instant,
    pub requests: u64,
    pub forks_run: u64,
}

impl ServerState {
    pub fn new() -> Self {
        let mut kernel = WorldKernel::new(true);
        kernel.logical_clock_ms = now_ms();
        Self {
            kernel,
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

fn log_line(level: &str, color: &str, tag: &str, msg: &str) {
    let secs = now_ms() / 1000;
    let h = (secs / 3600) % 24;
    let m = (secs / 60) % 60;
    let s = secs % 60;
    println!("\x1b[90m{h:02}:{m:02}:{s:02}Z\x1b[0m {color}[{level:<5}]\x1b[0m \x1b[1m{tag:<10}\x1b[0m {msg}");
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

    match (method, path) {
        ("GET", "/health") => {
            let out = serde_json::json!({
                "ok": true,
                "engine": "rust:void-kernel",
                "version": env!("CARGO_PKG_VERSION"),
                "mode": "mmo_world_server",
                "tick": st.tick,
                "uptime_secs": st.started_at.elapsed().as_secs(),
                "ontology_types": st.ontology.len(),
                "objects": st.kernel.objects.len(),
                "events": st.kernel.events.len(),
                "forks_run": st.forks_run,
            });
            write_json(&mut stream, 200, "OK", &out);
        }
        ("GET", "/ontology") => {
            let types: Vec<&OntologyType> = st.ontology.values().collect();
            write_json(&mut stream, 200, "OK", &serde_json::json!({ "ok": true, "types": types }));
        }
        ("POST", "/ontology/define") => {
            let kind = body_json.get("kind").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if kind.is_empty() {
                write_json(&mut stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "kind required" }));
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
                registered_by: body_json.get("registered_by").and_then(|v| v.as_str()).unwrap_or("system").to_string(),
                version: next_ver,
            };
            st.ontology.insert(kind.clone(), entry.clone());
            log_line(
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
            if id.is_empty() {
                write_json(&mut stream, 400, "Bad Request", &serde_json::json!({ "ok": false, "error": "id required" }));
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
                        "CLAIM",
                        "\x1b[32m",
                        "commit",
                        &format!("actor={} object={} v{}->v{} ({}µs)", actor, obj_id, expected, updated.version, t0.elapsed().as_micros()),
                    );
                    write_json(&mut stream, 200, "OK", &serde_json::json!({ "ok": true, "object": updated }));
                }
                Err(err) => {
                    log_line(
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

pub fn run_server(addr: &str) -> std::io::Result<()> {
    let listener = TcpListener::bind(addr)?;
    let shared = Arc::new(Mutex::new(ServerState::new()));

    log_line(
        "BOOT",
        "\x1b[32m",
        "kernel",
        &format!("void-kernel v{} MMO World Server online on http://{} (stem-cell empty ontology)", env!("CARGO_PKG_VERSION"), addr),
    );

    // Heartbeat / world simulation tick thread (logs clean summary every 15s so console stays readable & alive)
    let tick_state = Arc::clone(&shared);
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        let mut st = tick_state.lock().unwrap();
        st.tick += 1;
        st.kernel.logical_clock_ms = now_ms();
        if st.tick % 15 == 0 {
            log_line(
                "TICK",
                "\x1b[34m",
                "heartbeat",
                &format!(
                    "tick={} ontology={} objects={} events={} forks={} reqs={}",
                    st.tick,
                    st.ontology.len(),
                    st.kernel.objects.len(),
                    st.kernel.events.len(),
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
            Err(e) => log_line("WARN", "\x1b[33m", "accept", &format!("{e}")),
        }
    }
    Ok(())
}
