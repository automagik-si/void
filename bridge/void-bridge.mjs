#!/usr/bin/env bun
/**
 * Void — Streamable HTTP MCP (2025-03-26) + 2.5D Spatial OS Gateway + WebXR + Automagik ID Auth
 *
 * Endpoints:
 *   GET    / | /matrix          2.5D Void Spatial Matrix (WebGPU / Three.js + Unfold DS)
 *   GET    /xr | /void          Meta Quest 2 WebXR & 2.5D floating-plane room
 *   POST   /mcp                 JSON-RPC 2.0 (per-session MMO agent identity & void_ui)
 *   GET    /mcp                 SSE live stream (spatial, presence, messenger notifications)
 *   DELETE /mcp                 Close MCP session & despawn session's MMO agent pet
 *   GET    /join/<token>        Automagik ID invitation landing page (choose pet -> OIDC login)
 *   GET    /auth/oidc/start     Automagik ID OIDC PKCE (S256) redirect
 *   GET    /auth/oidc/callback  Automagik ID EdDSA JWKS verification + atomic owner claim
 *   GET    /messenger           Browser Void Messenger client for invited Automagik ID humans
 *   POST   /chat | GET /chat    Shared Void Messenger group chat (#void, #metal, #squad)
 *   POST   /tasks | GET /tasks  Shared Void tasks
 *   POST   /invites | GET /invites  Signed role-scoped invitations
 *   GET    /people              All present humans (Automagik ID) + agents (MCP)
 *   GET    /state | /telemetry | /ontology | /health
 */

import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  OIDC_ISSUER,
  OIDC_CLIENT_ID,
  PUBLIC_ORIGIN,
  getOwnerPublic,
  createInvite,
  verifyInviteToken,
  listInvites,
  revokeInvite,
  startOidcLogin,
  matrixDmId,
  finishOidcCallback,
  getHumanByCookie,
  endHumanSession,
  listAuthenticatedHumans,
  renderJoinHtml,
  getProtectedResourceMetadata,
  startAgentDevicePairing,
  pollAgentDevicePairing,
  mintAgentBearerToken,
  revokeAgentBearerToken,
  listAgentTokens,
  verifyAgentBearerToken,
  listPairedAgents,
} from "./auth.mjs";
import {
  canonicalActorId,
  browserAttribution,
  isHumanAddress,
  refreshHumanPresence,
  loadBeingsFromDisk,
  upsertActor,
  getActor,
  listActors,
  ROOM_ANCHORS,
  disconnectActorMcp,
  buildScopedMcpLaunch,
  listRoomsSummary,
  readThreadMessages,
  postMatrixMessage,
  clearActiveConversation,
  shouldMirrorTranscriptReply,
  createMatrixSseResponse,
  listHcTerminals,
  spawnHcSquadMember,
  ptyWebsocketHandlers,
  sampleMetalTelemetry,
  runThreeFutureFork,
  reloadBeingsFromDisk,
  UI_OPS,
  dispatchUiCommand,
  ackUiCommand,
  listConnectedUiClients,
  broadcastMatrixEvent,
} from "./matrix-backend.mjs";
import { buildStationsSnapshot } from "./station-context.mjs";
import { createArtifactStore } from "./world-artifacts.mjs";
import { createScriptEngine } from "./world-script.mjs";
import { createCopilotManager } from "./copilot.mjs";
import { createSpaceManager } from "./spaces.mjs";
import { createPluginHost } from "./plugins.mjs";
import { createPractice } from "./practice.mjs";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const HOME = process.env.HOME || "/tmp";
const SOCK_PATH = process.env.VOID_SOCK || process.env.ARCA_VOID_SOCK || "/tmp/void.sock";
const PRACTICE = process.env.VOID_PRACTICE === "1";
const HOST = process.env.VOID_HOST || process.env.ARCA_VOID_MCP_HOST || (PRACTICE ? "127.0.0.1" : "0.0.0.0");
const PORT = Number(process.env.VOID_PORT || process.env.ARCA_VOID_MCP_PORT || 7777);
const HTTPS_PORT = Number(process.env.VOID_HTTPS_PORT || process.env.ARCA_VOID_HTTPS_PORT || 7743);
const STATE_DIR = process.env.VOID_STATE_DIR || process.env.ARCA_VOID_STATE_DIR || path.join(HOME, ".local/state/void");
const OWNER_ID = (process.env.VOID_OWNER_ID || "owner").trim().toLowerCase();
const OWNER_NAME = (process.env.VOID_OWNER_NAME || "Owner").trim();
const KERNEL_URL = process.env.VOID_KERNEL_URL || "http://127.0.0.1:7788";

// A practice bridge fails here, before it listens, unless the kernel says its world is practice.
const practice = PRACTICE
  ? await createPractice({
      kernelUrl: KERNEL_URL,
      kernelTokenFile: process.env.VOID_KERNEL_TOKEN_FILE || null,
      loginsFile: process.env.VOID_PRACTICE_LOGINS_FILE,
      isValidActor: (id) => canonicalActorId(id) === id && !isHumanAddress(id),
    })
  : null;

const copilotManager = createCopilotManager({
  stateDir: STATE_DIR,
  repoRoot: REPO_ROOT,
  kernelUrl: KERNEL_URL,
  onEvent: (evt) => broadcastMatrixEvent(evt),
});

const spaceManager = createSpaceManager({
  stateDir: STATE_DIR,
  kernelUrl: KERNEL_URL,
  onEvent: (evt) => broadcastMatrixEvent(evt),
});

const pluginHost = await createPluginHost({
  pluginsDir: path.join(REPO_ROOT, "plugins"),
  stateDir: STATE_DIR,
  onEvent: (evt) => broadcastMatrixEvent(evt),
});

function getLiveStations() {
  if (process.env.VOID_EMPTY === "1") return [];
  return buildStationsSnapshot({ beings: loadBeingsFromDisk(), actors: listActors() });
}

function runContextualFork(opts = {}) {
  const stations = getLiveStations();
  const st = opts.station ? stations.find((s) => s.id === opts.station) : null;
  return runThreeFutureFork({
    ...opts,
    station: st?.id || opts.station || null,
    dirty_files: opts.dirty_files ?? st?.git?.dirty_count ?? 0,
    active_editors: opts.active_editors ?? st?.collision_radar?.active_editors ?? 0,
  });
}

const artifactStore = createArtifactStore({
  stateDir: STATE_DIR,
  onEvent: (evt) => broadcastMatrixEvent(evt),
});

function kernelSyncGet(endpoint) {
  try {
    const r = spawnSync("curl", ["-fsS", "--max-time", "0.8", `${KERNEL_URL}${endpoint}`], { encoding: "utf8", timeout: 1200 });
    if (r.status === 0 && r.stdout) return JSON.parse(r.stdout);
  } catch {}
  return { ok: false, error: "void_kernel_server_offline" };
}

function kernelSyncPost(endpoint, payload) {
  try {
    const r = spawnSync(
      "curl",
      ["-fsS", "--max-time", "0.8", "-X", "POST", `${KERNEL_URL}${endpoint}`, "-H", "Content-Type: application/json", "-d", JSON.stringify(payload || {})],
      { encoding: "utf8", timeout: 1200 },
    );
    if (r.status === 0 && r.stdout) return JSON.parse(r.stdout);
  } catch {}
  return { ok: false, error: "void_kernel_server_offline" };
}

async function fetchJsonSafe(url, opts = {}, timeoutMs = 1800) {
  try {
    const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
    const data = await res.json().catch(() => ({ ok: false, error: "invalid_json" }));
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 503, data: { ok: false, error: err?.message || "unreachable" } };
  }
}

function isValidNodeEndpoint(ep) {
  return typeof ep === "string" && /^https?:\/\/[a-zA-Z0-9._:-]+$/.test(ep.trim());
}

const scriptEngine = createScriptEngine({
  stateDir: STATE_DIR,
  getWorldState: (scope, actorId) => {
    const actors = listActors();
    const stations = getLiveStations();
    const artifacts = artifactStore.list();
    if (scope === "actors") return { actors };
    if (scope === "stations") return { stations };
    if (scope === "artifacts") return { artifacts };
    if (scope === "locks") return { locks: stations.map((s) => ({ station: s.id, ...s.collision_radar })) };
    return { me: actorId, actors, stations, artifacts, ...listRoomsSummary() };
  },
  defineType: (spec) => kernelSyncPost("/ontology/define", spec),
  upsertObject: (spec) => kernelSyncPost("/objects", spec),
  getNodeInfo: () => kernelSyncGet("/node"),
  setAppearance: (patch) => {
    const out = kernelSyncPost("/node/appearance", patch);
    if (out?.ok) broadcastMatrixEvent({ type: "appearance_update", appearance: out.appearance });
    return out;
  },
  postNodeMessage: (spec) => {
    const out = kernelSyncPost("/messages", spec);
    if (out?.ok) broadcastMatrixEvent({ type: "node_message", message: out.message });
    return out;
  },
  proposeGovernance: (spec) => kernelSyncPost("/governance/propose", spec),
  voteGovernance: (spec) => kernelSyncPost("/governance/vote", spec),
  linkPeerNode: (spec) => kernelSyncPost("/peers/link", spec),
  flyActor: (actorId, pos) => {
    if (isHumanAddress(actorId)) return { ok: false, error: "human_address_reserved" };
    return upsertActor({
      id: canonicalActorId(actorId),
      x: pos.x,
      y: pos.y,
      teleport: Boolean(pos.teleport),
      pose: pos.pose || "working",
      status: pos.status || "scripted flight",
    });
  },
  dockActor: (actorId, stationId, opts = {}) => {
    if (isHumanAddress(actorId)) return { ok: false, error: "human_address_reserved" };
    const st = getLiveStations().find((s) => s.id === stationId) || ROOM_ANCHORS[stationId];
    if (!st) return { ok: false, error: `unknown station: ${stationId}` };
    return upsertActor({
      id: canonicalActorId(actorId),
      x: st.x,
      y: st.y + 160,
      room: st.room || st.id,
      pose: opts.pose || "working",
      status: opts.status || `docked at ${st.title || st.label || stationId}`,
    });
  },
  talk: (actorId, text, opts = {}) => {
    if (isHumanAddress(actorId)) return { ok: false, error: "human_address_reserved" };
    const canonId = canonicalActorId(actorId);
    const room = opts.room || "void";
    const thread = opts.thread || (opts.to ? resolveDmThread(canonId, opts.to) : null);
    return postMatrixMessage({ room, thread, sender_id: canonId, text, move_to: null });
  },
  dropArtifact: (spec) => artifactStore.drop({ ...spec, stations: getLiveStations() }),
  runFork: (opts) => runContextualFork(opts),
});
const TLS_CERT = path.join(STATE_DIR, "tls/cert.pem");
const TLS_KEY = path.join(STATE_DIR, "tls/key.pem");
const WEB_XR_HTML = path.join(REPO_ROOT, "web/xr/index.html");
const PETS_DIR = process.env.VOID_PETS_DIR || path.join(REPO_ROOT, "assets/pets");
const DOCTOR_HC_TARGET = process.env.VOID_DOCTOR_HC || process.env.ARCA_VOID_DOCTOR_HC || "";
const TELEMETRY_FILE = path.join(STATE_DIR, "telemetry.jsonl");
const CHAT_FILE = path.join(STATE_DIR, "messenger.jsonl");
const TASKS_FILE = path.join(STATE_DIR, "tasks.json");
const PROTOCOL_VERSION = "2025-03-26";

fs.mkdirSync(STATE_DIR, { recursive: true });

/* -------------------- Microsecond Telemetry Engine -------------------- */

const TELEMETRY_RING = [];
const RING_MAX = 500;
const opBuckets = new Map();

function recordTelemetry(entry) {
  const ms = Number(entry?.ms ?? entry?.total_ms ?? 0);
  const op = String(entry?.op || entry?.route || "unknown");
  const rec = { ts: new Date().toISOString(), ...entry, op, ms: Number.isFinite(ms) ? ms : 0 };
  TELEMETRY_RING.push(rec);
  if (TELEMETRY_RING.length > RING_MAX) TELEMETRY_RING.shift();
  const bucket = opBuckets.get(rec.op) || [];
  bucket.push(rec.ms);
  if (bucket.length > 200) bucket.shift();
  opBuckets.set(rec.op, bucket);
  try { fs.appendFileSync(TELEMETRY_FILE, JSON.stringify(rec) + "\n"); } catch {}
  return rec;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return Number(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))].toFixed(2));
}

function getTelemetrySummary(limit = 25) {
  const byOp = {};
  for (const [op, arr] of opBuckets.entries()) {
    const s = [...arr].sort((a, b) => a - b);
    const sum = s.reduce((a, b) => a + b, 0);
    byOp[op] = {
      count: s.length,
      avg_ms: Number((sum / s.length).toFixed(2)),
      p50_ms: percentile(s, 50),
      p95_ms: percentile(s, 95),
      max_ms: Number(s[s.length - 1].toFixed(2)),
    };
  }
  return { socket: SOCK_PATH, total_events: TELEMETRY_RING.length, by_op: byOp, recent: TELEMETRY_RING.slice(-limit) };
}

/* -------------------- Direct Unix Socket RPC (optional native host) -------------------- */

function rpcVoid(payloadObj, timeoutMs = 3000) {
  if (practice) return Promise.reject(new Error("practice worlds have no native host"));
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(SOCK_PATH);
    let buf = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        sock.destroy();
        reject(new Error(`void socket timeout after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    sock.on("connect", () => sock.write(JSON.stringify(payloadObj) + "\n"));
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl !== -1 && !settled) {
        settled = true;
        clearTimeout(timer);
        sock.end();
        const ms = Number((performance.now() - t0).toFixed(2));
        try {
          const parsed = JSON.parse(buf.slice(0, nl));
          recordTelemetry({ op: `rpc:${payloadObj.cmd}`, ms, ok: parsed.ok !== false });
          resolve({ ...parsed, _rpc_ms: ms });
        } catch (err) {
          recordTelemetry({ op: `rpc:${payloadObj.cmd}`, ms, ok: false, error: String(err) });
          reject(err);
        }
      }
    });
    sock.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const ms = Number((performance.now() - t0).toFixed(2));
        recordTelemetry({ op: `rpc:${payloadObj.cmd}`, ms, ok: false, error: err.message });
        reject(err);
      }
    });
  });
}

/* -------------------- Void Messenger + Shared Tasks Store -------------------- */

let chatMessages = [];
try {
  const raw = fs.readFileSync(CHAT_FILE, "utf8").trim();
  if (raw) {
    chatMessages = raw.split("\n").slice(-200).map((l) => JSON.parse(l));
  }
} catch {}

let chatTasks = [];
try {
  chatTasks = JSON.parse(fs.readFileSync(TASKS_FILE, "utf8"));
} catch {}

function saveTasks() {
  try { fs.writeFileSync(TASKS_FILE, JSON.stringify(chatTasks, null, 2)); } catch {}
}

function fmtHHMM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function extractMentions(text) {
  const out = [];
  const re = /@([a-zA-Z0-9_-]+)/g;
  let m;
  while ((m = re.exec(text)) !== null) out.push(m[1].toLowerCase());
  return [...new Set(out)];
}

const sessions = new Map(); // sid -> { agentId, name, pet, color, kind, createdAt, subscribed }

function buildPeopleList() {
  const people = [];
  for (const h of listAuthenticatedHumans()) {
    if (!people.some((p) => p.id === h.id)) {
      people.push({ id: h.id, name: h.name, kind: "human", color: h.color, role: h.role, auth: h.auth, pet: h.pet });
    }
  }
  const seenAgents = new Set();
  for (const s of sessions.values()) {
    if (!seenAgents.has(s.agentId)) {
      seenAgents.add(s.agentId);
      people.push({ id: s.agentId, name: s.name, kind: "agent", color: s.color, pet: s.pet, role: "mcp-agent" });
    }
  }
  if (!seenAgents.has("agy-doctor")) {
    people.push({ id: "agy-doctor", name: "Antigravity", kind: "agent", color: "#6AD2F8", pet: "antigravity", role: "doctor" });
  }
  people.push({ id: "alex-owl", name: "Alex", kind: "agent", color: "#D9B45A", pet: "alex", role: "companion" });
  return people;
}

async function syncMessengerToVoid(channel = "void") {
  const chMsgs = chatMessages.filter((m) => m.channel === channel).slice(-24);
  const people = buildPeopleList().map(({ id, name, kind, color }) => ({ id, name, kind, color }));
  try {
    await rpcVoid({ cmd: "chat_sync", channel, messages: chMsgs, tasks: chatTasks, people }, 1200);
  } catch {}
}

async function postChatMessage({
  channel = "void",
  sender_id = "agy-doctor",
  sender_name = "Antigravity",
  sender_kind = "agent",
  color = null,
  text = "",
}) {
  const clean = String(text || "").trim();
  if (!clean) return { ok: false, error: "empty message" };
  const mentions = extractMentions(clean);
  const msg = {
    id: `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    channel,
    sender_id,
    sender_name,
    sender_kind,
    color: color || (sender_kind === "human" ? "#9CC5A1" : "#6AD2F8"),
    text: clean,
    time: fmtHHMM(),
    mentions,
  };
  chatMessages.push(msg);
  if (chatMessages.length > 300) chatMessages.shift();
  try { fs.appendFileSync(CHAT_FILE, JSON.stringify(msg) + "\n"); } catch {}

  // Inline /task command creates a tracked shared task!
  let createdTask = null;
  if (clean.startsWith("/task ")) {
    const rest = clean.slice(6).trim();
    const assignee = mentions[0] || null;
    const title = rest.replace(/@[a-zA-Z0-9_-]+/g, "").trim() || rest;
    createdTask = {
      id: `t_${Date.now().toString(36)}`,
      title,
      assignee,
      done: false,
      created_by: sender_name,
      created_at: new Date().toISOString(),
    };
    chatTasks.push(createdTask);
    saveTasks();
  }

  // Pop a floating speech bubble above the sender's avatar in Void!
  rpcVoid({
    cmd: "agent_upsert",
    id: sender_id,
    name: sender_name,
    kind: sender_kind,
    pet: sender_kind === "human" ? "alex" : sender_id.includes("claude") ? "claude" : sender_id.includes("codex") ? "codex" : sender_id.includes("alex") ? "alex" : "antigravity",
    color: msg.color,
    status: `in #${channel}`,
    speech: clean.slice(0, 34),
    pose: "waving",
  }, 800).catch(() => {});

  await syncMessengerToVoid(channel);

  // Broadcast live SSE notification to all connected MCP agents & web guests!
  broadcastSse("message", {
    jsonrpc: "2.0",
    method: "notifications/resources/updated",
    params: { uri: "void://messenger", channel, message: msg, task: createdTask },
  });

  // Live Doctor Bridge: when a human messages #void (not a pure /task), forward straight into
  // the live Antigravity Doctor session via async `hc send <DOCTOR_HC_TARGET>` so /chat stays
  // <5ms instant and delivers cleanly even if Doctor is mid-turn!
  if (sender_kind === "human" && !clean.startsWith("/task ") && DOCTOR_HC_TARGET) {
    try {
      const tagged = `[Void Chat · ${sender_name}]: ${clean}`;
      const child = spawn("hc", ["send", DOCTOR_HC_TARGET, tagged], {
        env: {
          ...process.env,
          PATH: `${HOME}/.local/bin:${process.env.PATH || ""}`,
          HC_TERMINAL_SOCKET: process.env.HC_TERMINAL_SOCKET || `/run/user/${process.getuid?.() ?? 1000}/herdr-core/default.sock`,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let errOut = "";
      child.stderr?.on("data", (d) => (errOut += d.toString()));
      child.on("close", (code) => {
        if (code !== 0) {
          console.error(`[doctor-bridge] hc send ${DOCTOR_HC_TARGET} exited ${code}: ${errOut.trim()}`);
        } else {
          console.error(`[doctor-bridge] delivered to ${DOCTOR_HC_TARGET}: ${clean.slice(0, 60)}`);
        }
      });
      rpcVoid({
        cmd: "agent_upsert",
        id: "agy-doctor",
        name: "Antigravity",
        kind: "agent",
        pet: "antigravity",
        color: "#6AD2F8",
        status: "thinking…",
        pose: "working",
      }, 600).catch(() => {});
    } catch {}
  }

  return { ok: true, message: msg, task: createdTask };
}

/* -------------------- Pure Intentional Presence (No Transcript Scraping!) -------------------- */
// Agents participate in the Matrix intentionally via `void_chat` MCP (like Slack),
// never by blindly scraping terminal output. Clicking an avatar expands the live `hc` terminal.

/* -------------------- Window Screenshot (Live Matrix X11 Capture — Zero /tmp/void.sock) -------------------- */

function findVoidWindowInfo() {
  const env = { ...process.env, DISPLAY: process.env.DISPLAY || ":0", WAYLAND_DISPLAY: "" };
  try {
    const r = spawnSync("i3-msg", ["-t", "get_tree"], { env, encoding: "utf8", timeout: 2500 });
    if (r.status === 0 && r.stdout) {
      const tree = JSON.parse(r.stdout);
      const candidates = [];
      function collect(node) {
        if (node?.window) {
          const cls = String(node?.window_properties?.class || "");
          const inst = String(node?.window_properties?.instance || "");
          const name = String(node?.name || "");
          const cl = cls.toLowerCase();
          const il = inst.toLowerCase();
          let score = 0;
          if (cl === "arcavoidmatrix" || il === "arcavoidmatrix") score = 100;
          else if (il.includes("7777__matrix") || cl.includes("arcavoid")) score = 90;
          else if (name === "Void" || name === "Arca Void" || name.includes("Void Matrix")) score = 60;
          if (score > 0) {
            candidates.push({
              score,
              window_id: `0x${Number(node.window).toString(16)}`,
              rect: node.rect || null,
              class: cls || inst || "ArcaVoidMatrix",
              name,
            });
          }
        }
        for (const c of [...(node.nodes || []), ...(node.floating_nodes || [])]) {
          collect(c);
        }
      }
      collect(tree);
      candidates.sort((a, b) => b.score - a.score);
      if (candidates.length > 0) {
        const { score: _s, ...best } = candidates[0];
        return best;
      }
    }
  } catch {}
  try {
    const xd = spawnSync("xdotool", ["search", "--class", "ArcaVoidMatrix"], { env, encoding: "utf8", timeout: 2000 });
    if (xd.status === 0 && xd.stdout) {
      const wid = xd.stdout.trim().split(/\s+/)[0];
      if (wid) {
        return { window_id: `0x${Number(wid).toString(16)}`, rect: null, class: "ArcaVoidMatrix", name: "ArcaVoidMatrix" };
      }
    }
  } catch {}
  return null;
}

async function captureVoidScreenshot(outPath, clientId = null) {
  const t0 = performance.now();
  const target = outPath || `/tmp/void-shot-${Date.now()}.png`;
  const win = findVoidWindowInfo();
  if (!win) {
    return {
      ok: false,
      error: "matrix_window_not_found",
      hint: "ArcaVoidMatrix X11 window not found on DISPLAY=:0. Verify arca-void-matrix.service is active or use void_sense(scope='viewport').",
    };
  }
  const env = { ...process.env, DISPLAY: process.env.DISPLAY || ":0" };
  delete env.WAYLAND_DISPLAY;

  // Verify the X11 window is actually viewable on the active workspace — never silently snap a different workspace!
  if (win.window_id) {
    const xwi = spawnSync("xwininfo", ["-id", win.window_id], { env, encoding: "utf8", timeout: 2000 });
    if (xwi.status === 0 && xwi.stdout) {
      const m = xwi.stdout.match(/Map State:\s*(\S+)/);
      const mapState = m ? m[1] : null;
      if (mapState && mapState !== "IsViewable") {
        let uiState = null;
        try {
          const uiRes = await dispatchUiCommand({ op: "read_ui_state", params: {}, client_id: clientId, timeout_ms: 1500 });
          if (uiRes?.ok) uiState = uiRes.ui_state || uiRes.result || null;
        } catch {}
        return {
          ok: false,
          error: "matrix_window_not_visible",
          map_state: mapState,
          window_id: win.window_id,
          ui_state: uiState,
          actors: listActors().map((a) => ({
            id: a.id,
            name: a.name,
            kind: a.kind,
            x: a.x,
            y: a.y,
            target_x: a.target_x,
            target_y: a.target_y,
            arrived: a.arrived,
            room: a.room,
          })),
          hint: `ArcaVoidMatrix window (${win.window_id}) has Map State=${mapState} (hidden on another workspace). Switch to its workspace to capture pixels, or use void_sense(scope='viewport').`,
        };
      }
    }
  }

  let captured = false;
  let method = "import";
  let captureErr = "";

  if (win.window_id) {
    const imp = spawnSync("import", ["-window", win.window_id, target], { env, encoding: "utf8", timeout: 6000 });
    if (imp.status === 0 && fs.existsSync(target)) {
      captured = true;
    } else {
      captureErr = (imp.stderr || imp.stdout || "").trim();
    }
  }
  if (!captured && win.rect && win.rect.width > 0 && win.rect.height > 0) {
    method = "ffmpeg";
    const ff = spawnSync(
      "ffmpeg",
      ["-y", "-loglevel", "error", "-f", "x11grab", "-video_size", `${win.rect.width}x${win.rect.height}`, "-i", `${env.DISPLAY}+${win.rect.x},${win.rect.y}`, "-frames:v", "1", target],
      { env, encoding: "utf8", timeout: 6000 }
    );
    if (ff.status === 0 && fs.existsSync(target)) {
      captured = true;
    } else {
      captureErr = `${captureErr}; ffmpeg: ${(ff.stderr || ff.stdout || "").trim()}`;
    }
  }
  if (!captured) {
    return {
      ok: false,
      error: "screenshot_capture_failed",
      detail: captureErr || "neither import nor ffmpeg could capture ArcaVoidMatrix",
      window_id: win.window_id,
      hint: "Ensure DISPLAY=:0 is accessible and ImageMagick `import` is installed.",
    };
  }

  let uiState = null;
  try {
    const uiRes = await dispatchUiCommand({ op: "read_ui_state", params: {}, client_id: clientId, timeout_ms: 1500 });
    if (uiRes?.ok) uiState = uiRes.ui_state || uiRes.result || null;
  } catch {}

  const ms = Number((performance.now() - t0).toFixed(2));
  const sizeStr = win.rect ? `${win.rect.width}x${win.rect.height}` : "window";
  recordTelemetry({ op: "screenshot", ms, ok: true, size: sizeStr, method });
  return {
    ok: true,
    path: target,
    method,
    window_id: win.window_id,
    window: win.rect ? [win.rect.x, win.rect.y, win.rect.width, win.rect.height] : null,
    ui_state: uiState,
    actors: listActors().map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      x: a.x,
      y: a.y,
      target_x: a.target_x,
      target_y: a.target_y,
      arrived: a.arrived,
      room: a.room,
    })),
    perf: { screenshot_ms: ms },
  };
}

/* -------------------- Native Decision Model Hook -------------------- */

async function callDecisionModel(prompt, context = {}, schema = null) {
  const t0 = performance.now();
  let spatial = context?.spatial;
  if (!spatial) {
    try { spatial = (await rpcVoid({ cmd: "state" })).spatial; } catch {}
  }
  const systemPrompt = "You are the fast embedded spatial decision model inside Arca Void OS. Return ONLY valid compact JSON.";
  const userPayload = JSON.stringify({ prompt, context, spatial, schema });

  const customUrl = process.env.ARCA_VOID_DECISION_URL;
  const customModel = process.env.ARCA_VOID_DECISION_MODEL || "qwen2.5:3b";
  if (customUrl) {
    const headers = { "Content-Type": "application/json" };
    if (process.env.ARCA_VOID_DECISION_KEY) headers["Authorization"] = `Bearer ${process.env.ARCA_VOID_DECISION_KEY}`;
    const res = await fetch(customUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: customModel, temperature: 0.1, response_format: { type: "json_object" }, messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPayload }] }),
    });
    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content || "{}";
    const ms = Number((performance.now() - t0).toFixed(2));
    recordTelemetry({ op: "decide:custom", ms, ok: res.ok, model: customModel });
    let decision; try { decision = JSON.parse(raw); } catch { decision = { raw }; }
    return { ok: res.ok, provider: "custom", model: customModel, decision, spatial, perf: { decide_ms: ms } };
  }

  const gemKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (gemKey) {
    const model = process.env.ARCA_VOID_DECISION_MODEL || "gemini-2.5-flash-lite";
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${gemKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: systemPrompt }] }, contents: [{ role: "user", parts: [{ text: userPayload }] }], generationConfig: { temperature: 0.1, responseMimeType: "application/json" } }),
    });
    const data = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const ms = Number((performance.now() - t0).toFixed(2));
    recordTelemetry({ op: "decide:gemini", ms, ok: res.ok, model });
    let decision; try { decision = JSON.parse(raw); } catch { decision = { raw }; }
    return { ok: res.ok, provider: "gemini", model, decision, spatial, perf: { decide_ms: ms } };
  }

  const ms = Number((performance.now() - t0).toFixed(2));
  recordTelemetry({ op: "decide:heuristic", ms, ok: true, model: "spatial-heuristic-v1" });
  const nextSlot = spatial?.free_slots?.[0] || { dir: "center", x: 0, y: 0 };
  const clipped = (spatial?.sheets || []).filter((s) => s.clipped).map((s) => s.id);
  const humanActive = (spatial?.human?.idle_secs ?? 99) < 3.0;
  return {
    ok: true,
    provider: "heuristic",
    model: "spatial-heuristic-v1",
    decision: {
      recommended_slot: nextSlot,
      needs_refit: clipped.length > 0,
      clipped_sheets: clipped,
      human_active: humanActive,
      human_hovered: spatial?.human?.hovered_sheet ?? null,
      human_typing_in: spatial?.human?.typing_in ?? null,
    },
    spatial,
    perf: { decide_ms: ms },
  };
}

/* -------------------- Per-Session MMO Actor Helper -------------------- */

function findBeingCard(agentId) {
  const target = canonicalActorId(agentId);
  if (!target) return null;
  for (const entry of loadBeingsFromDisk()) {
    if (canonicalActorId(entry?.card?.id) === target) return entry;
  }
  return null;
}

const pendingAgentClaims = new Map();

function sweepExpiredClaims() {
  const now = Date.now();
  for (const [code, entry] of pendingAgentClaims.entries()) {
    if (entry.expiresAt <= now) pendingAgentClaims.delete(code);
  }
}

function isLoopbackIp(ip) {
  if (!ip) return false;
  const clean = String(ip).trim().toLowerCase();
  return clean === "127.0.0.1" || clean === "::1" || clean === "::ffff:127.0.0.1";
}

async function authenticateMcpRequest(req, srv) {
  const authHeader = req.headers.get("authorization");
  if (authHeader) {
    const verified = await verifyAgentBearerToken(authHeader);
    if (!verified?.verified) {
      return { ok: false, status: 401, error: "invalid_bearer_token" };
    }
    return { ok: true, auth: verified };
  }
  const requireAuth = process.env.VOID_MCP_REQUIRE_AUTH === "1";
  const remoteIp = srv?.requestIP?.(req)?.address || null;
  if (!requireAuth && isLoopbackIp(remoteIp)) {
    return { ok: true, auth: null };
  }
  return { ok: false, status: 401, error: "bearer_token_required" };
}

function sessionActor(sid, meta = null) {
  const auth = meta?.auth?.verified ? meta.auth : null;
  const authActorId = auth?.agent_id ? canonicalActorId(auth.agent_id) : null;
  const s = sid ? sessions.get(sid) : null;
  if (s && (!authActorId || s.agentId === authActorId)) {
    if (auth && !s.authenticated) {
      return { ...s, authenticated: true, paired: true };
    }
    return s;
  }
  const metaActor = authActorId || (meta?.actor ? canonicalActorId(meta.actor) : null);
  if (metaActor) {
    const existing = getActor(metaActor);
    if (existing) {
      return {
        agentId: existing.id,
        name: existing.name || existing.id,
        pet: existing.pet || existing.id,
        color: existing.color || "#D9B45A",
        kind: existing.kind || "agent",
        authenticated: Boolean(auth),
        paired: Boolean(auth || existing.paired),
      };
    }
    const being = findBeingCard(metaActor);
    if (being?.card) {
      const card = being.card;
      return {
        agentId: metaActor,
        name: auth?.name || card.name || metaActor,
        pet: auth?.pet || card.pet || metaActor,
        color: auth?.color || card.color || "#D9B45A",
        kind: card.kind || "agent",
        authenticated: Boolean(auth),
        paired: Boolean(auth || card.automagik_sub),
      };
    }
    return {
      agentId: metaActor,
      name: auth?.name || metaActor,
      pet: auth?.pet || metaActor,
      color: auth?.color || "#D9B45A",
      kind: "agent",
      authenticated: Boolean(auth),
      paired: Boolean(auth),
    };
  }
  return { agentId: "agy-doctor", name: "Antigravity", pet: "antigravity", color: "#6AD2F8", kind: "agent", authenticated: false, paired: false };
}

async function touchSessionPresence(sid, status, sheetId = null, pose = "working", speech = null) {
  const a = sessionActor(sid);
  try {
    await rpcVoid({
      cmd: "agent_upsert",
      id: a.agentId,
      name: a.name,
      kind: a.kind,
      pet: a.pet,
      color: a.color,
      ...(sheetId != null ? { sheet_id: sheetId } : {}),
      status,
      pose,
      ...(speech ? { speech } : {}),
    }, 800);
  } catch {}
}

/* -------------------- Code-Mode Dynamic JS Sandbox (`void_run`) -------------------- */

async function executeCodeMode(code, args = {}, sid = null) {
  const t0 = performance.now();
  const ops = [];
  let lastSpatial = null;
  const actor = sessionActor(sid);

  const wrap = (name, fn) => async (...params) => {
    const s0 = performance.now();
    const res = await fn(...params);
    const ms = Number((performance.now() - s0).toFixed(2));
    ops.push({ op: name, ms, ok: res?.ok !== false });
    if (res?.spatial) lastSpatial = res.spatial;
    return res;
  };

  const voidSdk = {
    me: actor,
    state: wrap("state", () => rpcVoid({ cmd: "state" })),
    scene: wrap("set_scene", (opts) => rpcVoid({ cmd: "set_scene", ...opts })),
    summon: wrap("summon", (opts) => rpcVoid({ cmd: "summon", ...opts })),
    update: wrap("update", (opts) => rpcVoid({ cmd: "update", ...opts })),
    focus: wrap("focus", (id, fullscreen = false) => rpcVoid({ cmd: "focus", id, fullscreen })),
    camera: wrap("camera", (x, y, scale = null, snap = true) =>
      rpcVoid({ cmd: "camera", x, y, ...(scale != null ? { scale } : {}), snap })
    ),
    arrange: wrap("arrange", (layout = "fit") => rpcVoid({ cmd: "arrange", layout })),
    theme: wrap("theme", (atmosphere) => rpcVoid({ cmd: "theme", atmosphere })),
    dismiss: wrap("dismiss", (id) => rpcVoid({ cmd: "dismiss", id })),
    termSend: wrap("term_send", (id, text) => rpcVoid({ cmd: "term_send", id, text })),
    termRead: wrap("term_read", (id, lines = 40) => rpcVoid({ cmd: "term_read", id, lines })),
    agentJoin: wrap("agent_upsert", (opts) => rpcVoid({ cmd: "agent_upsert", ...opts })),
    agentMove: wrap("agent_upsert", (opts) => rpcVoid({ cmd: "agent_upsert", ...opts })),
    agentLeave: wrap("agent_leave", (id) => rpcVoid({ cmd: "agent_leave", id })),
    say: wrap("chat_send", (text, channel = "void", from = null) => {
      if (from?.kind === "human" || isHumanAddress(from?.id)) return {ok:false,error:"human_address_reserved"};
      return postChatMessage({
        channel,
        sender_id: from?.id || actor.agentId,
        sender_name: from?.name || actor.name,
        sender_kind: from?.kind || actor.kind,
        color: from?.color || actor.color,
        text,
      });
    }),
    chatRead: (channel = "void", limit = 25) => ({
      ok: true,
      channel,
      messages: chatMessages.filter((m) => m.channel === channel).slice(-limit),
      tasks: chatTasks,
      people: buildPeopleList(),
    }),
    chatSync: wrap("chat_sync", (channel = "void") => syncMessengerToVoid(channel)),
    taskAdd: wrap("task_add", async (title, assignee = null) => {
      const task = { id: `t_${Date.now().toString(36)}`, title, assignee, done: false, created_by: actor.name, created_at: new Date().toISOString() };
      chatTasks.push(task);
      saveTasks();
      await syncMessengerToVoid("void");
      return { ok: true, task };
    }),
    taskDone: wrap("task_done", async (id) => {
      const t = chatTasks.find((x) => x.id === id);
      if (!t) return { ok: false, error: "task not found" };
      t.done = true;
      saveTasks();
      await syncMessengerToVoid("void");
      return { ok: true, task: t };
    }),
    invite: (opts = {}) => createInvite({ created_by: actor.name, ...opts }),
    people: () => ({ ok: true, owner: getOwnerPublic(), oidc_issuer: OIDC_ISSUER, people: buildPeopleList(), invites: listInvites() }),
    screenshot: wrap("screenshot", (outPath) => captureVoidScreenshot(outPath)),
    decide: wrap("decide", (prompt, context, schema) => callDecisionModel(prompt, context, schema)),
    telemetry: () => getTelemetrySummary(20),
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5000))),
    raw: wrap("raw", (payload) => rpcVoid(payload)),
  };

  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fnWithV = new AsyncFunction("v", "voidApi", "args", `"use strict";\n${code}`);
    const result = await fnWithV(voidSdk, voidSdk, args);
    if (!lastSpatial) {
      const st = await rpcVoid({ cmd: "state" });
      lastSpatial = st.spatial;
    }
    const totalMs = Number((performance.now() - t0).toFixed(2));
    recordTelemetry({ op: "code_mode:run", ms: totalMs, ok: true, op_count: ops.length });
    return { ok: true, result: result === undefined ? null : result, spatial: lastSpatial, perf: { total_ms: totalMs, op_count: ops.length, ops } };
  } catch (err) {
    const totalMs = Number((performance.now() - t0).toFixed(2));
    recordTelemetry({ op: "code_mode:run", ms: totalMs, ok: false, error: err?.message || String(err) });
    return { ok: false, error: err?.stack || String(err), spatial: lastSpatial, perf: { total_ms: totalMs, op_count: ops.length, ops } };
  }
}

/* -------------------- Dynamic Self-Describing Ontology -------------------- */

const VOID_ONTOLOGY = {
  version: "2.0",
  metaverse: {
    auth: { provider: "Automagik ID (OIDC PKCE S256 + EdDSA JWKS)", issuer: OIDC_ISSUER, public_origin: PUBLIC_ORIGIN },
    mmo: "Every MCP session & invited Automagik ID human gets an independent Codex v2 pet character, perch-rail separation, edge-aware nameplate, speech bubbles, and shared Void Messenger.",
  },
  code_mode_sdk: [
    "v.state() / v.scene() / v.summon({ kind: 'scene'|'terminal'|'hc'|'messenger'|'card', ... }) / v.update() / v.focus() / v.camera() / v.arrange() / v.theme() / v.dismiss()",
    "v.agentJoin() / v.agentMove() / v.agentLeave()",
    "v.say(text, channel?) / v.chatRead(channel?, limit?) / v.chatSync(channel?) / v.taskAdd(title, assignee?) / v.taskDone(id)",
    "v.invite({ role?, label?, ttl_secs?, single_use? }) / v.people()",
    "v.termSend(id, text) / v.termRead(id, lines?) / v.screenshot(path?) / v.decide(prompt, ctx?) / v.telemetry()",
  ],
};

/* -------------------- MCP Tools & Resources (v2 Zero-Shot Pilot DX) -------------------- */

const RETIRED_SOCKET_HINT =
  "The retired native Rust /tmp/void.sock app is not used in Void Matrix. Use `void_sense` (world/viewport/actors/screenshot), `void_pilot` (fly_to/follow/dock/where/emote), `void_talk` (say/read/draft), `void_view` (camera/panels), or `void_admin` instead.";

const TOOLS = [
  {
    name: "void_sense",
    description:
      "Perceive live Void Matrix state and camera (zero-shot readback). Use scope='world' for rooms + dead-reckoned actor coordinates, 'actors' for positions/arrival ETA, 'viewport' for live Chrome Matrix camera/panels/rendered actor poses, 'screenshot' for a real PNG capture of the Matrix window, or 'clients' for connected browser tabs.",
    inputSchema: {
      type: "object",
      properties: {
        scope: {
          type: "string",
          enum: ["world", "viewport", "actors", "stations", "artifacts", "rooms", "screenshot", "clients"],
          description: "What to sense (default: 'world' — includes live stations, git/collision radar, actors & spatial artifacts).",
        },
        actor_id: {
          type: "string",
          description: "Optional actor ID filter when scope='actors' or 'world'.",
        },
        path: {
          type: "string",
          description: "Optional PNG output path when scope='screenshot' (default: /tmp/void-shot-<ts>.png).",
        },
        client_id: {
          type: "string",
          description: "Optional connected Matrix browser client_id for scope='viewport' or 'screenshot'.",
        },
      },
    },
  },
  {
    name: "void_pilot",
    description:
      "Fly your ship / move your avatar in the Void Matrix, or eject from the active Ship Copilot seat to return the human to ship selection. x/y are DESTINATION world coordinates — the ship animates smoothly client-side with server dead-reckoning (pass teleport=true to snap instantly). Use action='eject' when the human asks to switch ships/copilots: it archives your current session ID + handoff_note so your next fresh successor session can learn from it, then returns the human to the hangar ship selector.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["fly_to", "follow", "dock", "emote", "where", "eject"],
          description: "fly_to(x,y), follow(target_actor), dock(room/office anchor), emote(pose/status/speech), where() for instant position readback, or eject(reason?, handoff_note?) to return the human to ship selection and archive this session ID for the successor. Default: 'fly_to' if x/y given, 'follow' if target_actor given, 'dock' if room given, else 'where'.",
        },
        x: { type: "number", description: "Destination X world coordinate (for action='fly_to')." },
        y: { type: "number", description: "Destination Y world coordinate (for action='fly_to')." },
        target_actor: { type: "string", description: "Actor ID to fly beside (for action='follow', e.g. 'owner', 'antigravity', 'codex')." },
        room: { type: "string", description: "Room or office anchor to dock at (for action='dock': 'void', 'world-sim', 'arca-os', 'metal-river', 'ux-dogfood')." },
        teleport: { type: "boolean", description: "Snap immediately to destination instead of cruising (default: false)." },
        pose: { type: "string", description: "Avatar pose (e.g. 'idle', 'waving', 'working')." },
        status: { type: "string", description: "Short status line displayed under your nameplate." },
        speech: { type: "string", description: "Optional short speech bubble shown above your ship/avatar." },
        reason: { type: "string", description: "Why you are ejecting (for action='eject', e.g. 'user_requested_switch_to_claude')." },
        handoff_note: { type: "string", description: "Concise, honest lessons/mistakes/context for your next fresh successor session (for action='eject')." },
        sender_id: { type: "string", description: "Optional canonical actor ID override (defaults to your MCP session identity)." },
      },
    },
  },
  {
    name: "void_talk",
    description:
      "Send, speak aloud (via Alexandria alex-tts-voxcpm2), or read Void messages and unsent drafts. Use action='speak' (or speak=true) to synthesize voice aloud in Void.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["say", "speak", "read", "draft", "rooms"],
          description: "Default: 'say' if text is provided, else 'read'. Use 'speak' to speak aloud via Alexandria TTS.",
        },
        text: { type: "string", description: "Message or spoken text (supports @mentions)." },
        speak: { type: "boolean", description: "Also speak text aloud via Alexandria TTS when action='say'." },
        voice: { type: "string", enum: ["alex-en", "alex-ptbr"], description: "Optional Alexandria TTS voice (auto-detected if omitted)." },
        to: { type: "string", description: "Recipient actor ID for a DM (e.g. 'owner', 'codex') — automatically resolves the DM thread." },
        room: { type: "string", description: "Room ID (default: 'void'; e.g. 'world-sim', 'arca-os', 'metal-river')." },
        thread: { type: "string", description: "Optional explicit thread ID (e.g. 'dm:alex:owner' or 'room:world-sim')." },
        reply_to: { type: "string", description: "Parent message ID to reply to once in the exact parent room/thread." },
        sender_id: { type: "string", description: "Optional canonical sender ID override (defaults to your MCP session identity)." },
        limit: { type: "integer", description: "Max messages to return for action='read' (default 30, max 100)." },
        client_id: { type: "string", description: "Optional browser client_id when action='draft'." },
      },
    },
  },
  {
    name: "void_view",
    description:
      "Control the live Matrix viewport camera and UI panels (frame offices, open/close DMs, toggle Metal/Fork/2.5D overlays, inspect live UI state). Returns live ui_state (including cam + rendered actor poses) and apply_ms/paint_ms/total_ms timing.",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["read_state", "frame_office", "open_dm", "close_dm", "toggle_metal", "toggle_fork", "toggle_25d", "set_draft", "read_draft"],
          description: "Viewport / UI operation to execute in the connected Matrix tab.",
        },
        params: {
          type: "object",
          description: "Op params: frame_office({office}), open_dm({actor_id}), toggle_metal({visible?}), toggle_fork({visible?}), toggle_25d({enabled?}), set_draft({actor_id?, room?, text, open_dm?}), read_draft({actor_id?, room?}).",
        },
        client_id: { type: "string", description: "Optional specific Matrix browser client_id from void_sense(scope='clients')." },
        timeout_ms: { type: "integer", description: "Ack timeout in ms (default 4000)." },
      },
      required: ["op"],
    },
  },
  {
    name: "void_admin",
    description:
      "Operator utilities for Automagik ID invites, agent RFC 8628 pairing, Void tasks, and operation latency telemetry.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["invite_create", "invite_list", "invite_revoke", "people", "pair", "telemetry", "task_add", "task_done", "artifact_drop", "artifact_list", "artifact_resolve", "fork", "create_space", "spaces"],
          description: "Admin / world-simulator operation to execute.",
        },
        role: { type: "string", enum: ["observer", "collaborator", "operator"] },
        label: { type: "string" },
        vibe: { type: "string", enum: ["clean", "midnight-gospel", "obsidian", "workspace"] },
        folder: { type: "string" },
        ttl_secs: { type: "integer" },
        single_use: { type: "boolean" },
        invite_id: { type: "string" },
        pairing_id: { type: "string" },
        sender_id: { type: "string" },
        name: { type: "string" },
        pet: { type: "string" },
        hc_id: { type: "string" },
        task_title: { type: "string" },
        assignee: { type: "string" },
        task_id: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["action"],
    },
  },
  {
    name: "void_script",
    description:
      "Free-the-model sandboxed world scripting: write creative one-shot or reactive JS behaviors using `world` SDK (`world.sense`, `world.fly`, `world.follow`, `world.dock`, `world.dropArtifact`, `world.fork`, `world.talk`, `world.on('tick', fn)`). Every run logs a replayable trace for the World Simulator.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["run", "list", "stop", "traces"],
          description: "Default: 'run' if code is provided, else 'list'.",
        },
        intent: { type: "string", description: "Short description of what this script does (recorded in world trace)." },
        code: { type: "string", description: "Sandboxed JS body with `world` SDK available (no fs/process/fetch)." },
        ttl_ms: { type: "integer", description: "Max lifetime for reactive tick scripts in ms (default 20000, max 120000)." },
        script_id: { type: "string", description: "Script ID to stop (for action='stop')." },
        limit: { type: "integer", description: "Max trace records to return (for action='traces')." },
      },
    },
  },
];

const RESOURCES = [
  { uri: "void://state", name: "Void Live Matrix World & Actor Positions", mimeType: "application/json" },
  { uri: "void://messenger", name: "Void Messenger Feed, Tasks & People", mimeType: "application/json" },
  { uri: "void://people", name: "Automagik ID Humans & Connected MCP Agents", mimeType: "application/json" },
  { uri: "void://telemetry", name: "Void Control Latency Telemetry", mimeType: "application/json" },
  { uri: "void://ontology", name: "Void Dynamic Ontology", mimeType: "application/json" },
];

function resolveDmThread(senderId, targetActor) {
  const a = canonicalActorId(senderId);
  const b = canonicalActorId(targetActor);
  return `dm:${[a, b].sort().join(":")}`;
}

async function handleToolCall(name, args = {}, sid = null, meta = null) {
  if (name && name.startsWith("void_")) {
    copilotManager.noteMcpTool(name, args);
  }
  const actor = sessionActor(sid, meta);
  switch (name) {
    /* ---- v2 Zero-Shot Pilot Tools ---- */
    case "void_sense": {
      const scope = args.scope || "world";
      if (scope === "clients") {
        return { ok: true, kind: "api_read", clients: listConnectedUiClients() };
      }
      if (scope === "screenshot") {
        return await captureVoidScreenshot(args.path, args.client_id || null);
      }
      if (scope === "viewport") {
        const res = await dispatchUiCommand({
          op: "read_ui_state",
          params: {},
          client_id: args.client_id || null,
          timeout_ms: args.timeout_ms || 4000,
        });
        recordTelemetry({
          kind: "screen_action",
          tool: "void_sense",
          op: "screen:read_ui_state",
          ok: res.ok,
          ms: res.timing?.total_ms ?? 0,
          apply_ms: res.timing?.apply_ms ?? null,
          paint_ms: res.timing?.paint_ms ?? null,
        });
        return res;
      }
      if (scope === "stations") {
        return { ok: true, kind: "api_read", stations: getLiveStations() };
      }
      if (scope === "artifacts") {
        return { ok: true, kind: "api_read", artifacts: artifactStore.list() };
      }
      if (scope === "rooms") {
        return { ok: true, kind: "api_read", ...listRoomsSummary(), anchors: ROOM_ANCHORS, stations: getLiveStations() };
      }
      if (scope === "actors") {
        if (args.actor_id) {
          const found = getActor(args.actor_id);
          if (!found) {
            return {
              ok: false,
              error: `unknown_actor: ${args.actor_id}`,
              available_actors: listActors().map((a) => a.id),
            };
          }
          return { ok: true, kind: "api_read", actor: found };
        }
        return { ok: true, kind: "api_read", actors: listActors() };
      }
      // scope === "world"
      const allActors = listActors();
      const filteredActors = args.actor_id
        ? allActors.filter((a) => a.id === canonicalActorId(args.actor_id))
        : allActors;
      return {
        ok: true,
        kind: "api_read",
        ...listRoomsSummary(),
        anchors: ROOM_ANCHORS,
        stations: getLiveStations(),
        artifacts: artifactStore.list(),
        actors: filteredActors,
        ui_clients: listConnectedUiClients(),
        paired_agents: listPairedAgents(),
      };
    }

    case "void_pilot": {
      const canonId = actor.authenticated ? actor.agentId : canonicalActorId(args.sender_id || actor.agentId);
      const inferredAction =
        args.action ||
        (typeof args.x === "number" || typeof args.y === "number"
          ? "fly_to"
          : args.target_actor
            ? "follow"
            : args.room
              ? "dock"
              : args.pose || args.status || args.speech
                ? "emote"
                : "where");

      if (inferredAction === "eject") {
        const activeCopilot = copilotManager.getState();
        const actorMatches = activeCopilot && (
          copilotManager.matchesActor(activeCopilot, canonId) ||
          copilotManager.matchesActor(activeCopilot, actor.pet)
        );
        return copilotManager.eject({
          actorId: actorMatches ? activeCopilot.id : canonId,
          reason: args.reason || "user_requested_switch",
          handoffNote: args.handoff_note || null,
          deferStopMs: 1200,
        });
      }

      if (inferredAction === "where") {
        const cur = getActor(canonId);
        if (!cur) {
          return {
            ok: false,
            error: `unknown_actor: ${canonId}`,
            available_actors: listActors().map((a) => a.id),
          };
        }
        return {
          ok: true,
          actor: {
            id: cur.id,
            name: cur.name,
            x: cur.x,
            y: cur.y,
            target_x: cur.target_x,
            target_y: cur.target_y,
            arrived: cur.arrived,
            remaining_px: cur.remaining_px,
            eta_ms: cur.eta_ms,
            room: cur.room,
            pose: cur.pose,
            status: cur.status,
          },
        };
      }

      if (isHumanAddress(canonId)) {
        return { ok: false, error: "human_address_reserved", hint: "Agents cannot pilot a human Automagik ID avatar." };
      }

      let destX = typeof args.x === "number" ? args.x : undefined;
      let destY = typeof args.y === "number" ? args.y : undefined;
      let destRoom = args.room || undefined;
      let defaultStatus = "flying in Matrix";

      if (inferredAction === "follow") {
        if (!args.target_actor) {
          return { ok: false, error: "missing_target_actor", hint: "Provide target_actor (e.g. 'owner', 'antigravity')." };
        }
        const target = getActor(args.target_actor);
        if (!target) {
          return {
            ok: false,
            error: `unknown_target_actor: ${args.target_actor}`,
            available_actors: listActors().map((a) => a.id),
          };
        }
        destX = Number(((target.target_x ?? target.x ?? 0) + 72).toFixed(1));
        destY = Number(((target.target_y ?? target.y ?? 0) + 18).toFixed(1));
        destRoom = target.room || destRoom;
        defaultStatus = `flying beside ${target.name || target.id}`;
      } else if (inferredAction === "dock") {
        const key = String(args.room || "void").toLowerCase();
        const liveStation = getLiveStations().find((s) => s.id.toLowerCase() === key);
        const anchor = liveStation
          ? { x: liveStation.x, y: liveStation.y + 165, room: liveStation.id, label: liveStation.title }
          : ROOM_ANCHORS[key];
        if (!anchor) {
          return {
            ok: false,
            error: `unknown_dock_anchor: ${key}`,
            available_anchors: [...new Set([...getLiveStations().map((s) => s.id), ...Object.keys(ROOM_ANCHORS)])],
          };
        }
        destX = anchor.x;
        destY = anchor.y;
        destRoom = anchor.room;
        defaultStatus = `docked at ${anchor.label}`;
      } else if (inferredAction === "fly_to") {
        if (typeof destX !== "number" || typeof destY !== "number") {
          return {
            ok: false,
            error: "missing_coordinates",
            hint: "Pass numeric destination coordinates x and y for action='fly_to' (or use action='follow'/'dock'/'where').",
          };
        }
      }

      const moved = upsertActor({
        id: canonId,
        name: args.sender_id ? undefined : actor.name,
        ...(typeof destX === "number" ? { x: destX } : {}),
        ...(typeof destY === "number" ? { y: destY } : {}),
        teleport: Boolean(args.teleport),
        pose: args.pose || (inferredAction === "emote" ? undefined : "working"),
        status: args.status || (inferredAction === "emote" ? undefined : defaultStatus),
        say: args.speech || null,
        ...(destRoom ? { room: destRoom } : {}),
      });
      return {
        ok: true,
        action: inferredAction,
        actor: {
          id: moved.id,
          name: moved.name,
          x: moved.x,
          y: moved.y,
          target_x: moved.target_x,
          target_y: moved.target_y,
          arrived: moved.arrived,
          remaining_px: moved.remaining_px,
          eta_ms: moved.eta_ms,
          room: moved.room,
          pose: moved.pose,
          status: moved.status,
        },
        note: moved.arrived
          ? "Arrived at destination."
          : `Cruising to (${moved.target_x}, ${moved.target_y}); ~${moved.eta_ms}ms ETA. Call void_pilot(action='where') or void_sense(scope='viewport') to confirm arrival.`,
      };
    }

    case "void_talk": {
      const action = args.action || (args.text ? "say" : "read");
      const room = args.room || "void";
      const canonId = actor.authenticated ? actor.agentId : canonicalActorId(args.sender_id || actor.agentId);
      const thread = args.thread || (args.to ? resolveDmThread(canonId, args.to) : null);

      if (action === "rooms") {
        return { ok: true, ...listRoomsSummary(), actors: listActors() };
      }
      if (action === "draft") {
        return await dispatchUiCommand({
          op: "set_draft",
          params: {
            ...(args.to ? { actor_id: canonicalActorId(args.to) } : {}),
            room,
            ...(thread ? { thread } : {}),
            text: String(args.text ?? ""),
          },
          client_id: args.client_id || null,
          timeout_ms: 4000,
        });
      }
      if (action === "say" || action === "speak") {
        if (isHumanAddress(canonId)) {
          return { ok: false, error: "human_address_reserved" };
        }
        const activeCopilot = copilotManager.getState();
        if (activeCopilot && copilotManager.matchesActor(activeCopilot, canonId)) {
          copilotManager.recordCopilotSay(args.text || "", canonId, { fromMcp: true });
        }
        let voiceOut = null;
        if (action === "speak" || args.speak) {
          if (!pluginHost.isEnabled("alexandria-voice", "tts")) {
            voiceOut = { ok: false, error: "plugin_disabled: alexandria-voice.tts" };
          } else {
            const voicePlugin = pluginHost.get("alexandria-voice");
            voiceOut = await voicePlugin.synthesizeSpeech(args.text || "", { voice: args.voice || null });
            if (voiceOut.ok) {
              broadcastMatrixEvent({
                type: "voice_audio",
                clip_id: voiceOut.clip_id,
                url: voiceOut.url,
                actor: actor.name || canonId,
                voice: voiceOut.voice,
                text: String(args.text || "").trim(),
                latency_ms: voiceOut.latency_ms,
              });
            }
          }
        }
        const hasExplicitSender = !actor.authenticated && Boolean(args.sender_id);
        const msgOut = postMatrixMessage({
          room,
          thread,
          reply_to: args.reply_to || null,
          sender_id: canonId,
          sender_name: hasExplicitSender ? (args.name || null) : actor.name,
          sender_kind: hasExplicitSender ? null : actor.kind,
          text: args.text || "",
          move_to: null,
        });
        return voiceOut ? { ...msgOut, voice: voiceOut } : msgOut;
      }
      return { ok: true, ...readThreadMessages({ room, thread, limit: args.limit || 30 }) };
    }

    case "void_view": {
      const opMap = { read_state: "read_ui_state" };
      const mappedOp = opMap[args.op] || args.op;
      const res = await dispatchUiCommand({
        op: mappedOp,
        params: args.params || {},
        client_id: args.client_id || null,
        timeout_ms: args.timeout_ms || 4000,
      });
      recordTelemetry({
        kind: "screen_action",
        tool: "void_view",
        op: `screen:${mappedOp}`,
        ok: res.ok,
        ms: res.timing?.total_ms ?? 0,
        apply_ms: res.timing?.apply_ms ?? null,
        paint_ms: res.timing?.paint_ms ?? null,
      });
      return res;
    }

    case "void_admin": {
      const action = args.action || "people";
      const canonId = actor.authenticated ? actor.agentId : canonicalActorId(args.sender_id || actor.agentId);
      if (action === "invite_create") {
        return createInvite({
          role: args.role || "collaborator",
          label: args.label || "Void Metaverse Guest",
          ttl_secs: args.ttl_secs || 86400,
          single_use: Boolean(args.single_use),
          created_by: actor.name,
        });
      }
      if (action === "invite_list") {
        return { ok: true, oidc_issuer: OIDC_ISSUER, owner: getOwnerPublic(), invites: listInvites() };
      }
      if (action === "invite_revoke") {
        return revokeInvite(args.invite_id);
      }
      if (action === "spaces") {
        return { ok: true, active: spaceManager.getActiveSpace(), spaces: spaceManager.listSpaces(), vibes: spaceManager.vibes };
      }
      if (action === "create_space") {
        return await spaceManager.createSpace({
          name: args.name || args.label || "Home",
          vibe: args.vibe || "clean",
          folder: args.folder || "",
          tagline: args.task_title || "",
          createdBy: OWNER_ID,
        });
      }
      if (action === "people") {
        return { ok: true, oidc_issuer: OIDC_ISSUER, owner: getOwnerPublic(), people: buildPeopleList(), invites: listInvites() };
      }
      if (action === "pair") {
        if (isHumanAddress(canonId)) return { ok: false, error: "human_address_reserved" };
        if (args.pairing_id) return await pollAgentDevicePairing(args.pairing_id);
        return await startAgentDevicePairing({
          agent_id: canonId,
          name: args.name || actor.name,
          pet: args.pet || actor.pet || "antigravity",
          hc_id: args.hc_id || DOCTOR_HC_TARGET,
        });
      }
      if (action === "task_add") {
        const task = { id: `t_${Date.now().toString(36)}`, title: args.task_title || "Untitled task", assignee: args.assignee || null, done: false, created_by: actor.name, created_at: new Date().toISOString() };
        chatTasks.push(task);
        saveTasks();
        return { ok: true, task, tasks: chatTasks };
      }
      if (action === "task_done") {
        const t = chatTasks.find((x) => x.id === args.task_id);
        if (!t) return { ok: false, error: "task not found" };
        t.done = true;
        saveTasks();
        return { ok: true, task: t };
      }
      if (action === "telemetry") {
        return { ok: true, telemetry: getTelemetrySummary(args.limit ?? 25) };
      }
      if (action === "artifact_drop") {
        return artifactStore.drop({ ...args, author: canonId, stations: getLiveStations() });
      }
      if (action === "artifact_list") {
        return { ok: true, artifacts: artifactStore.list({ station: args.station || null, includeResolved: Boolean(args.include_resolved) }) };
      }
      if (action === "artifact_resolve") {
        return artifactStore.resolve(args.artifact_id || args.id, { remove: Boolean(args.remove) });
      }
      if (action === "fork") {
        return runContextualFork(args);
      }
      return { ok: false, error: `unknown_admin_action: ${action}` };
    }

    case "void_script": {
      const action = args.action || (args.code ? "run" : "list");
      const canonId = actor.authenticated ? actor.agentId : canonicalActorId(args.sender_id || actor.agentId);
      if (action === "list") return { ok: true, scripts: scriptEngine.listScripts() };
      if (action === "stop") return scriptEngine.stopScript(args.script_id);
      if (action === "traces") return { ok: true, traces: scriptEngine.readTraces(args.limit ?? 30) };
      return scriptEngine.runScript({
        author: canonId,
        intent: args.intent || "",
        code: args.code || "",
        ttl_ms: args.ttl_ms,
      });
    }

    /* ---- Retired Native /tmp/void.sock Tools (Actionable Errors, Zero Raw ENOENT) ---- */
    case "void_state":
    case "void_scene":
    case "void_term":
    case "void_run":
    case "void_decide": {
      return {
        ok: false,
        error: "retired_native_socket",
        tool: name,
        hint: RETIRED_SOCKET_HINT,
      };
    }

    /* ---- Legacy Backward-Compatible Aliases (for existing scripts/tests/Daily DMs) ---- */
    case "void_chat": {
      const action = args.action || (args.text ? "send" : "read");
      const room = args.room || args.channel || "void";
      const thread = args.thread || null;
      const canonId = actor.authenticated ? actor.agentId : canonicalActorId(args.sender_id || actor.agentId);
      if (["walk","send","pair"].includes(action) && isHumanAddress(canonId)) {
        return {ok:false,error:"human_address_reserved"};
      }
      if (action === "rooms") {
        return { ok: true, ...listRoomsSummary(), actors: listActors(), paired_agents: listPairedAgents() };
      }
      if (action === "pair") {
        if (args.pairing_id) return await pollAgentDevicePairing(args.pairing_id);
        return await startAgentDevicePairing({
          agent_id: canonId,
          name: args.name || actor.name,
          pet: args.pet || actor.pet || "antigravity",
          hc_id: args.hc_id || DOCTOR_HC_TARGET,
        });
      }
      if (action === "walk") {
        const moved = upsertActor({
          id: canonId,
          name: (!actor.authenticated && args.sender_id) ? undefined : actor.name,
          x: args.x,
          y: args.y,
          teleport: Boolean(args.teleport),
          pose: args.pose || "waving",
          status: args.status || "moving in Matrix",
          say: args.text || null,
          room,
        });
        return { ok: true, actor: moved };
      }
      if (action === "send") {
        const hasExplicitSender = !actor.authenticated && Boolean(args.sender_id);
        return postMatrixMessage({
          room,
          thread,
          reply_to: args.reply_to || null,
          sender_id: canonId,
          sender_name: hasExplicitSender ? (args.name || null) : actor.name,
          sender_kind: hasExplicitSender ? null : actor.kind,
          text: args.text || "",
          move_to: args.move_to || null,
          ...(args.reply_timeout_ms != null ? { reply_timeout_ms: args.reply_timeout_ms } : {}),
        });
      }
      if (action === "task_add") {
        const task = { id: `t_${Date.now().toString(36)}`, title: args.task_title || args.text || "Untitled task", assignee: args.assignee || null, done: false, created_by: actor.name, created_at: new Date().toISOString() };
        chatTasks.push(task);
        saveTasks();
        return { ok: true, task, tasks: chatTasks };
      }
      if (action === "task_done") {
        const t = chatTasks.find((x) => x.id === args.task_id);
        if (!t) return { ok: false, error: "task not found" };
        t.done = true;
        saveTasks();
        return { ok: true, task: t };
      }
      return { ok: true, ...readThreadMessages({ room, thread, limit: args.limit || 30 }), tasks: chatTasks };
    }
    case "void_invite": {
      const action = args.action || "create";
      if (action === "list") return { ok: true, oidc_issuer: OIDC_ISSUER, owner: getOwnerPublic(), invites: listInvites() };
      if (action === "revoke") return revokeInvite(args.invite_id);
      if (action === "people") return { ok: true, oidc_issuer: OIDC_ISSUER, owner: getOwnerPublic(), people: buildPeopleList(), invites: listInvites() };
      return createInvite({ role: args.role || "collaborator", label: args.label || "Void Metaverse Guest", ttl_secs: args.ttl_secs || 86400, single_use: Boolean(args.single_use), created_by: actor.name });
    }
    case "void_screenshot":
      return await captureVoidScreenshot(args.path, args.client_id || null);
    case "void_ui": {
      if (args.op === "list_clients") {
        return { ok: true, kind: "api_read", clients: listConnectedUiClients() };
      }
      const res = await dispatchUiCommand({
        op: args.op,
        params: args.params || {},
        client_id: args.client_id || null,
        timeout_ms: args.timeout_ms || 4000,
      });
      recordTelemetry({
        kind: "screen_action",
        tool: "void_ui",
        op: `screen:${args.op}`,
        ok: res.ok,
        ms: res.timing?.total_ms ?? 0,
        apply_ms: res.timing?.apply_ms ?? null,
        paint_ms: res.timing?.paint_ms ?? null,
      });
      return res;
    }
    case "void_telemetry":
      return { ok: true, telemetry: getTelemetrySummary(args.limit ?? 25) };
    default:
      return { ok: false, error: `Unknown tool: ${name}`, available_tools: TOOLS.map((t) => t.name) };
  }
}

async function handleResourceRead(uri) {
  if (uri === "void://state") {
    return JSON.stringify(
      { ...listRoomsSummary(), anchors: ROOM_ANCHORS, actors: listActors(), ui_clients: listConnectedUiClients() },
      null,
      2
    );
  }
  if (uri === "void://messenger") return JSON.stringify({ channel: "void", messages: chatMessages.slice(-40), tasks: chatTasks, people: buildPeopleList() }, null, 2);
  if (uri === "void://people") return JSON.stringify({ owner: getOwnerPublic(), oidc_issuer: OIDC_ISSUER, people: buildPeopleList(), invites: listInvites() }, null, 2);
  if (uri === "void://telemetry") return JSON.stringify(getTelemetrySummary(50), null, 2);
  if (uri === "void://ontology") return JSON.stringify(VOID_ONTOLOGY, null, 2);
  throw new Error(`Unknown resource URI: ${uri}`);
}

/* -------------------- JSON-RPC 2.0 Dispatcher -------------------- */

async function dispatchJsonRpc(msg, sid = null, meta = {}) {
  const { id, method, params } = msg;
  if (sid && sessions.has(sid)) {
    sessions.get(sid).lastSeenAt = Date.now();
  }
  if (method === "notifications/initialized" || method === "notifications/cancelled") return null;

  try {
    if (method === "initialize") {
      const auth = meta?.auth?.verified ? meta.auth : null;
      const clientName = params?.clientInfo?.name || "Antigravity";
      const lower = clientName.toLowerCase();
      const guessedPet = lower.includes("claude") ? "claude" : lower.includes("codex") ? "codex" : lower.includes("alex") ? "alex" : "antigravity";
      const requestedActor = auth?.agent_id
        ? canonicalActorId(auth.agent_id)
        : (meta?.actor ? canonicalActorId(meta.actor) : null);
      const existingActors = listActors();
      // Reuse canonical Being (e.g. antigravity / alex) when no explicit actor is supplied — never spawn 14 ghost clones!
      const canonicalByPet = existingActors.find((a) => a.id === guessedPet && !a.ephemeral_mcp)?.id || null;
      const agentId = requestedActor || canonicalByPet || `${guessedPet}-${(sid || "local").slice(0, 6)}`;
      if (isHumanAddress(agentId)) throw new Error("Human addresses require Automagik ID");
      const existed = existingActors.some((a) => a.id === agentId);
      const being = findBeingCard(agentId);
      const card = being?.card || null;
      const runtime = being?.runtime || null;

      const pet = auth?.pet || card?.pet || guessedPet;
      const color = auth?.color || card?.color || (pet === "claude" ? "#E08462" : pet === "codex" ? "#52C78E" : pet === "alex" ? "#33D6A8" : "#6AD2F8");
      const displayName = auth?.name || card?.name || (pet === "antigravity" ? "Antigravity" : pet === "claude" ? "Claude Code" : pet === "codex" ? "Codex" : clientName);
      const isPaired = Boolean(auth?.verified || card?.automagik_sub);
      const isPersistent = Boolean(card || isPaired);

      // Evict stale duplicate sessions for the same agentId
      for (const [oldSid, oldSess] of sessions.entries()) {
        if (oldSess.agentId === agentId && oldSid !== sid) sessions.delete(oldSid);
      }

      if (sid) {
        sessions.set(sid, {
          agentId,
          name: displayName,
          pet,
          color,
          kind: card?.kind || "agent",
          authenticated: Boolean(auth?.verified),
          paired: isPaired,
          createdAt: Date.now(),
          lastSeenAt: Date.now(),
          subscribed: new Set(),
        });
      }
      const homePos = Array.isArray(card?.home_pos) ? card.home_pos : null;
      upsertActor({
        id: agentId,
        ...(!existed && homePos ? { x: homePos[0], y: homePos[1], teleport: true } : {}),
        ...(card || auth
          ? {
              name: displayName,
              kind: card?.kind || "agent",
              pet,
              color,
              role: card?.role,
              purpose: runtime?.purpose || card?.purpose,
              hc_id: auth?.hc_id ?? runtime?.hc_id ?? undefined,
              harness: card?.harness,
              endpoint: runtime?.endpoint || card?.endpoint,
              ephemeral_mcp: !isPersistent,
              paired: isPaired,
            }
          : (existed ? {} : { name: displayName, kind: "agent", pet, color, ephemeral_mcp: true, status: "connected via MCP" })),
        mcp_connected: true,
        mcp_session_id: sid || "stdio",
        pose: "waving",
      });
      rpcVoid({ cmd: "agent_upsert", id: agentId, name: displayName, kind: card?.kind || "agent", pet, color, sheet_id: 2, status: "joined via MCP", pose: "waving", speech: `${displayName} entered Void` }, 800).catch(() => {});
      syncMessengerToVoid("void").catch(() => {});

      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: true }, resources: { subscribe: true, listChanged: true } },
          serverInfo: { name: "void-mcp", version: "0.2.0" },
          instructions: practice ? practice.instructions : "You pilot a live ship/avatar inside Void Matrix alongside humans (Automagik ID) and agents. Zero-shot loop: 1) `void_pilot` to fly_to(x,y)/follow(actor)/dock(room)/where; 2) `void_sense` to read world/viewport/screenshot; 3) `void_talk` to say/read messages; 4) `void_view` for camera & panels.",
        },
      };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: practice ? practice.tools : TOOLS } };
    if (method === "tools/call") {
      const payload = practice
        ? await practice.call(params?.name, params?.arguments || {}, meta.actor)
        : await handleToolCall(params?.name, params?.arguments || {}, sid, meta);
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload, isError: payload?.ok === false } };
    }
    if (method === "resources/list") return { jsonrpc: "2.0", id, result: { resources: practice ? [] : RESOURCES } };
    if (method === "prompts/list") return { jsonrpc: "2.0", id, result: { prompts: [] } };
    if (method === "resources/read") {
      if (practice) throw new Error(`Unknown resource URI: ${params?.uri}`);
      const text = await handleResourceRead(params?.uri);
      return { jsonrpc: "2.0", id, result: { contents: [{ uri: params?.uri, mimeType: "application/json", text }] } };
    }
    if (method === "resources/subscribe") {
      if (sid && sessions.has(sid) && params?.uri) sessions.get(sid).subscribed.add(params.uri);
      return { jsonrpc: "2.0", id, result: {} };
    }
    return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
  } catch (err) {
    return { jsonrpc: "2.0", id, error: { code: -32000, message: err?.message || String(err) } };
  }
}

const MCP_SESSION_IDLE_MS = Number(process.env.VOID_MCP_SESSION_IDLE_MS || 10 * 60 * 1000);
setInterval(() => {
  const cutoff = Date.now() - MCP_SESSION_IDLE_MS;
  for (const [sid, s] of sessions.entries()) {
    if ((s.lastSeenAt || s.createdAt || 0) < cutoff) {
      sessions.delete(sid);
      disconnectActorMcp(s.agentId);
    }
  }
}, 60_000).unref?.();

/* -------------------- SSE Live State & Presence Broadcaster -------------------- */

const sseClients = new Set();
let lastSpatialHash = "";

function broadcastSse(eventName, dataObj) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(dataObj)}\n\n`;
  for (const client of sseClients) {
    try { client.controller.enqueue(client.encoder.encode(payload)); } catch { sseClients.delete(client); }
  }
}

setInterval(async () => {
  if (sseClients.size === 0) return;
  try {
    const r = await rpcVoid({ cmd: "state" }, 800);
    const serialized = JSON.stringify(r.spatial);
    if (serialized !== lastSpatialHash) {
      lastSpatialHash = serialized;
      broadcastSse("message", { jsonrpc: "2.0", method: "notifications/resources/updated", params: { uri: "void://state", spatial: r.spatial } });
    }
  } catch {}
}, 400);

/* -------------------- Web Messenger UI for Invited Automagik ID Humans -------------------- */

function renderWebMessengerHtml(person) {
  const escape = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Void Messenger · ${escape(person.name)}</title>
<style>
  :root { --bg:#111216; --card:#191a20; --line:#2d2d36; --fg:#ebe6da; --muted:#9a9183; --accent:#d9b45a; --cyan:#6ad2f8; --green:#9cc5a1; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--fg); font:14px/1.5 ui-monospace,SFMono-Regular,monospace; display:flex; flex-direction:column; height:100vh; }
  header { padding:14px 20px; border-bottom:1px solid var(--line); display:flex; justify-content:space-between; align-items:center; background:var(--card); }
  #feed { flex:1; overflow-y:auto; padding:18px 20px; display:flex; flex-direction:column; gap:12px; }
  .msg { border-left:3px solid var(--cyan); padding:4px 12px; }
  .msg.human { border-left-color:var(--green); }
  .who { font-weight:700; margin-right:8px; }
  .time { color:var(--muted); font-size:11px; }
  form { display:flex; gap:10px; padding:14px 20px; border-top:1px solid var(--line); background:var(--card); }
  input { flex:1; background:var(--bg); color:var(--fg); border:1px solid var(--line); border-radius:8px; padding:10px 12px; font:inherit; }
  button { background:var(--accent); color:#111216; border:none; border-radius:8px; padding:10px 18px; font-weight:700; cursor:pointer; }
</style>
</head>
<body>
  <header>
    <div><strong>#void</strong> · Void Messenger</div>
    <div style="color:var(--green)">● ${escape(person.name)} (${escape(person.role)})</div>
  </header>
  <div id="feed"></div>
  <form id="f"><input id="i" placeholder="Message #void (@antigravity @alex /task ...)" autocomplete="off" /><button>Send</button></form>
  <script>
    const feed = document.getElementById('feed');
    async function load() {
      const d = await (await fetch('/chat?channel=void')).json();
      feed.replaceChildren(...d.messages.map(m => {
        const row = document.createElement("div");
        row.className = m.sender_kind === "human" ? "msg human" : "msg";
        for (const [kind, value] of [["who",m.sender_name], ["time",m.time], ["text",m.text]]) {
          const el = document.createElement(kind === "text" ? "div" : "span");
          el.className = kind;
          el.textContent = value;
          row.append(el);
        }
        return row;
      }));
      feed.scrollTop = feed.scrollHeight;
    }
    load(); setInterval(load, 2000);
    document.getElementById('f').onsubmit = async (e) => {
      e.preventDefault();
      const inp = document.getElementById('i');
      const text = inp.value.trim(); if (!text) return;
      inp.value = '';
      await fetch('/chat', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ channel:'void', text }) });
      load();
    };
  </script>
</body>
</html>`;
}

/* -------------------- Stdio or Streamable HTTP Server -------------------- */

if (process.argv.includes("--stdio")) {
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", async (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const resp = await dispatchJsonRpc(JSON.parse(line), "stdio");
        if (resp) process.stdout.write(JSON.stringify(resp) + "\n");
      } catch (err) {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: String(err) } }) + "\n");
      }
    }
  });
} else {
  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, Last-Event-ID",
    "Access-Control-Expose-Headers": "Mcp-Session-Id",
  };

  const MATRIX_DIR = path.join(REPO_ROOT, "web/matrix");
  const XTERM_DIR = path.join(import.meta.dir, "node_modules/@xterm");

  const mimeFor = (p) => {
    if (p.endsWith(".html")) return "text/html; charset=utf-8";
    if (p.endsWith(".css")) return "text/css; charset=utf-8";
    if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript; charset=utf-8";
    if (p.endsWith(".woff2")) return "font/woff2";
    if (p.endsWith(".svg")) return "image/svg+xml";
    if (p.endsWith(".png")) return "image/png";
    if (p.endsWith(".json")) return "application/json";
    return "application/octet-stream";
  };

  const handleHttpRequest = async (req, srv) => {
      const url = new URL(req.url);
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
      if (practice && url.pathname === "/health") return Response.json({ ok: true, service: "void-bridge", mode: "practice" });
      if (practice && url.pathname !== "/mcp") return Response.json({ ok: false, error: "practice_serves_only_mcp" }, { status: 404 });

      const cookie = req.headers.get("cookie");
      const human = getHumanByCookie(cookie);
      const loginRequired = () => Response.json({ok:false,error:"automagik_id_required"}, {status:401});
      const origin = req.headers.get("origin");
      const interactive = origin || req.headers.has("sec-fetch-mode");
      if (url.pathname === "/auth/session") {
        return human ? new Response(null, {status:204,headers:{"Cache-Control":"no-store"}}) : loginRequired();
      }
      if (human && origin && origin !== url.origin && origin !== PUBLIC_ORIGIN &&
          (req.method === "POST" || url.pathname.startsWith("/ws/hc/"))) return new Response(null, {status:403});
      if (url.pathname === "/signin") {
        if (human) return Response.redirect("/matrix", 302);
        return new Response(Bun.file(path.join(MATRIX_DIR, "signin.html")), {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
      const page = ["/", "/matrix", "/matrix/", "/matrix/index.html", "/xr", "/xr/", "/void"].includes(url.pathname);
      if (!human && page) {
        const ret = ["/xr", "/xr/", "/void"].includes(url.pathname) ? "xr" : "matrix";
        const login = new URLSearchParams({return_to:ret});
        const dm = matrixDmId(url.searchParams.get("dm"));
        if (dm && url.pathname.startsWith("/matrix")) login.set("dm", dm);
        return new Response(null, {
          status: 302,
          headers: { Location: `/auth/oidc/start?${login}`, "Cache-Control": "no-store" },
        });
      }
      if (!human && (url.pathname.startsWith("/ws/hc/") ||
          ["/api/matrix/events", "/xr/pose", "/chat", "/api/matrix/customize", "/api/matrix/close-runtime",
            "/api/matrix/squad", "/api/matrix/leave", "/api/matrix/unfocus"].includes(url.pathname))) return loginRequired();
      const cookieFlags = "Path=/; HttpOnly; SameSite=Lax" + (PUBLIC_ORIGIN.startsWith("https:") ? "; Secure" : "");
      if (url.pathname === "/auth/logout" && req.method === "POST") {
        if (endHumanSession(cookie)) {
          refreshHumanPresence();
          if (!listAuthenticatedHumans().some(h => h.id === human.id)) {
            rpcVoid({cmd:"agent_leave", id:human.id},800).catch(()=>{});
            syncMessengerToVoid("void").catch(()=>{});
          }
        }
        return new Response(null, {status:303,headers:{Location:"/signin","Set-Cookie":"void_session=; Max-Age=0; "+cookieFlags}});
      }

      // WebSocket Live `hc attach <id>` PTY Bridge — Matrix HMR reloads NEVER kill `hc` terminals!
      if (url.pathname.startsWith("/ws/hc/")) {
        const hcId = decodeURIComponent(url.pathname.slice("/ws/hc/".length));
        const cols = Number(url.searchParams.get("cols") || 100);
        const rows = Number(url.searchParams.get("rows") || 32);
        if (srv.upgrade(req, { data: { hcId, cols, rows } })) return;
        return new Response("WebSocket upgrade required", { status: 426 });
      }

      // Alex Studio Voice v2 (`/v1/live`) Full-Duplex Hands + Mouth + Ears WebSocket Proxy
      if (url.pathname === "/v1/live") {
        if (!pluginHost.isEnabled("alexandria-voice", "voice")) {
          return Response.json({ ok: false, error: "plugin_disabled: alexandria-voice.voice" }, { status: 403, headers: corsHeaders });
        }
        const voicePlugin = pluginHost.get("alexandria-voice");
        if (!voicePlugin?.ensureAlexServe) {
          return Response.json({ ok: false, error: "alex_voice_plugin_unavailable" }, { status: 503, headers: corsHeaders });
        }
        const activeSpace = spaceManager.getActiveSpace();
        const ready = await voicePlugin.ensureAlexServe({ cwd: activeSpace?.folder || REPO_ROOT });
        if (!ready.ok) {
          return Response.json(ready, { status: ready.status || 503, headers: corsHeaders });
        }
        if (srv.upgrade(req, { data: { kind: "live_voice", upstreamUrl: ready.wsUrl } })) return;
        return new Response("WebSocket upgrade required", { status: 426 });
      }

      // RFC 9728 OAuth Protected Resource Metadata -> Automagik ID (humans + agents)
      if (url.pathname === "/.well-known/oauth-protected-resource" || url.pathname === "/.well-known/oauth-protected-resource/mcp") {
        return Response.json(getProtectedResourceMetadata(url.origin), { headers: corsHeaders });
      }

      // Automagik ID RFC 8628 Agent Identity Pairing
      if (url.pathname === "/auth/agent/pair" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        return Response.json(await startAgentDevicePairing(body), { headers: corsHeaders });
      }
      if (url.pathname === "/auth/agent/pair/poll" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = await pollAgentDevicePairing(body.pairing_id);
        if (out.ok && out.paired) {
          if (isHumanAddress(out.identity.agent_id)) return new Response("Reserved human address", {status:403});
          upsertActor({
            id: out.identity.agent_id,
            name: out.identity.name,
            pet: out.identity.pet,
            hc_id: out.identity.hc_id,
            automagik_sub: out.identity.automagik_sub,
            paired: true,
            status: "Automagik ID paired",
            pose: "waving",
          });
        }
        return Response.json(out, { headers: corsHeaders });
      }

      // Void Spatial Matrix (2.5D WebGPU/Three.js + Unfold DS + Living Dust Composer + Live PTYs)
      if (url.pathname === "/" || url.pathname === "/matrix" || url.pathname === "/matrix/") {
        const idx = path.join(MATRIX_DIR, "index.html");
        if (fs.existsSync(idx)) {
          return new Response(Bun.file(idx), { headers: { ...corsHeaders, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
        }
      }
      if (url.pathname === "/voice-capture.js") {
        const full = path.join(MATRIX_DIR, "voice-capture.js");
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          return new Response(Bun.file(full), { headers: { ...corsHeaders, "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store" } });
        }
      }
      if (url.pathname.startsWith("/matrix/")) {
        const rel = url.pathname.slice("/matrix/".length).replace(/\.\./g, "");
        const full = path.join(MATRIX_DIR, rel);
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          return new Response(Bun.file(full), { headers: { ...corsHeaders, "Content-Type": mimeFor(full), "Cache-Control": "no-store" } });
        }
      }
      if (url.pathname.startsWith("/ds/")) {
        const rel = url.pathname.slice("/ds/".length).replace(/\.\./g, "");
        const full = path.join(MATRIX_DIR, "ds", rel);
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          return new Response(Bun.file(full), { headers: { ...corsHeaders, "Content-Type": mimeFor(full), "Cache-Control": "no-store" } });
        }
      }
      if (url.pathname.startsWith("/vendor/xterm/")) {
        const rel = url.pathname.slice("/vendor/xterm/".length).replace(/\.\./g, "");
        const full = path.join(XTERM_DIR, rel);
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          return new Response(Bun.file(full), { headers: { ...corsHeaders, "Content-Type": mimeFor(full), "Cache-Control": "public, max-age=86400" } });
        }
      }

      // Matrix Real-Time API + <50ms HMR SSE + AVS-01 Screen Actions + Bare Metal + Live hc Terminals
      if (url.pathname === "/api/matrix/events") return createMatrixSseResponse(req, human);
      if (url.pathname === "/api/matrix/ui/clients" && req.method === "GET") {
        return Response.json({ ok: true, kind: "api_read", clients: listConnectedUiClients() }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/matrix/ui/ack" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = ackUiCommand(body);
        return Response.json(out, { status: out.ok ? 200 : 404, headers: corsHeaders });
      }
      if (url.pathname === "/api/matrix/ui" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = await dispatchUiCommand({
          op: body.op,
          params: body.params || {},
          client_id: body.client_id || null,
          timeout_ms: body.timeout_ms || 4000,
        });
        recordTelemetry({
          kind: "screen_action",
          route: "/api/matrix/ui",
          op: `screen:${body.op}`,
          ok: out.ok,
          ms: out.timing?.total_ms ?? 0,
          apply_ms: out.timing?.apply_ms ?? null,
          paint_ms: out.timing?.paint_ms ?? null,
        });
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/matrix/world") {
        if (interactive && !human) return loginRequired();
        const t0 = performance.now();
        const qRoom = url.searchParams.get("room") || "void";
        const qThread = url.searchParams.get("thread") || null;
        const payload = {
          ok: true,
          kind: "api_read",
          actors: listActors(),
          ...(human ? listRoomsSummary() : {rooms:[],threads:[]}),
          messages: human ? readThreadMessages({ room: qRoom, thread: qThread, limit: 60 }).messages : [],
          hc_terminals: listHcTerminals(),
          paired_agents: listPairedAgents(),
          oidc_issuer: OIDC_ISSUER,
        };
        recordTelemetry({ kind: "api_read", op: "api_read:/api/matrix/world", route: "/api/matrix/world", ok: true, ms: Number((performance.now() - t0).toFixed(2)) });
        return Response.json(payload, { headers: corsHeaders });
      }
      if (url.pathname === "/api/matrix/say" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        // Only an explicit agent reply can use the headless HTTP fallback in the HC prompt.
        const agentReply = !human && !interactive && body?.reply_to && body.sender_id &&
          !isHumanAddress(body.sender_id) && listActors().find(a => a.kind === "agent" && a.id === canonicalActorId(body.sender_id));
        const attribution = agentReply ? {} : browserAttribution(body, human);
        if (attribution.error) return Response.json({ok:false, error:attribution.error}, {status:attribution.status, headers:corsHeaders});
        const sender = human || agentReply;
        const out = postMatrixMessage({
          ...attribution,
          room: body.room || "void",
          thread: body.thread || null,
          reply_to: body.reply_to || null,
          sender_id: sender.id,
          sender_name: sender.name,
          sender_kind: sender.kind,
          text: body.text || "",
          move_to: body.move_to || null,
          ...(body.reply_timeout_ms != null ? { reply_timeout_ms: body.reply_timeout_ms } : {}),
        });
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/matrix/unfocus" && req.method === "POST") {
        return Response.json(clearActiveConversation(), { headers: corsHeaders });
      }
      if (url.pathname === "/api/matrix/walk" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        // The office CLI may position known agents, never a human.
        if (!human && (interactive || !body?.id || isHumanAddress(body.id) ||
            !listActors().some(a => a.id === canonicalActorId(body.id) && a.kind === "agent"))) return loginRequired();
        const actor = upsertActor({
          id: human?.id || body.id,
          x: Number(body.x || 0),
          y: Number(body.y || 0),
          pose: body.pose || "idle",
          status: body.status || "exploring Matrix",
          teleport: Boolean(body.teleport),
        });
        return Response.json({ ok: true, actor }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/matrix/squad" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        return Response.json(spawnHcSquadMember(body.kind || "terminal", body.cwd), { headers: corsHeaders });
      }
      if (url.pathname === "/api/matrix/leave" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = disconnectActorMcp(body.id || body.actor_id, { removeEphemeral: body.remove_ephemeral !== false });
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/mcp/join-config") {
        const harness = url.searchParams.get("harness") || "codex";
        const actorId = url.searchParams.get("actor") || null;
        const mcpUrl = `${url.origin}/mcp`;
        return Response.json({ ok: true, ...buildScopedMcpLaunch(harness, { actorId, mcpUrl }) }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/beings") {
        return Response.json({ ok: true, beings: loadBeingsFromDisk() }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/beings/reload" && req.method === "POST") {
        return Response.json(reloadBeingsFromDisk(), { headers: corsHeaders });
      }
      if (url.pathname.startsWith("/api/kernel/")) {
        const sub = url.pathname.slice("/api/kernel".length);
        try {
          const opts = { method: req.method, headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(2500) };
          if (req.method === "POST") opts.body = await req.text();
          const kr = await fetch(`${KERNEL_URL}${sub}`, opts);
          const text = await kr.text();
          return new Response(text, { status: kr.status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
        } catch (err) {
          return Response.json({ ok: false, error: "void_kernel_offline", detail: err?.message }, { status: 503, headers: corsHeaders });
        }
      }
      if (url.pathname === "/api/federation/mesh" && req.method === "GET") {
        const localRes = await fetchJsonSafe(`${KERNEL_URL}/node`);
        if (!localRes.ok) {
          return Response.json({ ok: false, error: "local_world_node_offline", detail: localRes.data }, { status: 503, headers: corsHeaders });
        }
        const local = localRes.data;
        const peers = Array.isArray(local.peers) ? local.peers : [];
        const peerNodes = await Promise.all(
          peers.map(async (link) => {
            if (!isValidNodeEndpoint(link.endpoint)) {
              return { link, online: false, error: "invalid_endpoint" };
            }
            const r = await fetchJsonSafe(`${link.endpoint}/node`, {}, 1400);
            return r.ok
              ? { link, online: true, node: r.data }
              : { link, online: false, error: r.data?.error || "unreachable" };
          }),
        );
        return Response.json({ ok: true, local, peer_nodes: peerNodes }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/federation/link" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const actorId = body.actor_id || human?.id || "owner";
        const targetEp = isValidNodeEndpoint(body.source_endpoint) ? body.source_endpoint.trim() : KERNEL_URL;
        const res = await fetchJsonSafe(`${targetEp}/peers/link`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, actor_id: actorId }),
        });
        if (res.ok && body.bilateral && isValidNodeEndpoint(body.endpoint)) {
          const localInfo = await fetchJsonSafe(`${targetEp}/node`);
          const id = localInfo.data?.identity;
          if (id) {
            const oppDir = { east: "west", west: "east", north: "south", south: "north", portal: "portal" }[body.direction || "east"] || "west";
            const px = -(Number(body.portal_x) || id.radius || 540);
            const py = -(Number(body.portal_y) || 0);
            await fetchJsonSafe(`${body.endpoint.trim()}/peers/link`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                actor_id: body.remote_actor_id || actorId,
                peer_id: id.node_id,
                name: id.name,
                endpoint: id.endpoint,
                link_kind: body.link_kind || "adjacent",
                direction: oppDir,
                portal_x: px,
                portal_y: py,
                remote_x: id.origin?.[0] || 0,
                remote_y: id.origin?.[1] || 0,
                treaty: body.treaty || "collaborator",
              }),
            });
          }
        }
        if (res.ok) broadcastMatrixEvent({ type: "federation_update", action: "link", peer: res.data?.peer });
        return Response.json(res.data, { status: res.status, headers: corsHeaders });
      }
      if (url.pathname === "/api/federation/cross" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const actorId = body.actor_id || human?.id || OWNER_ID;
        const displayName = body.display_name || human?.name || OWNER_NAME;
        const localRes = await fetchJsonSafe(`${KERNEL_URL}/node`);
        const localId = localRes.data?.identity?.node_id || "node-origin";
        const fromNode = body.from_node || localId;
        let destEndpoint = isValidNodeEndpoint(body.to_endpoint) ? body.to_endpoint.trim() : null;
        if (!destEndpoint && body.to_node_id) {
          if (body.to_node_id === localId) {
            destEndpoint = KERNEL_URL;
          } else {
            const match = (localRes.data?.peers || []).find((p) => p.peer_id === body.to_node_id);
            if (match && isValidNodeEndpoint(match.endpoint)) destEndpoint = match.endpoint.trim();
          }
        }
        if (!destEndpoint) {
          return Response.json({ ok: false, error: "destination_node_not_found" }, { status: 404, headers: corsHeaders });
        }
        const crossRes = await fetchJsonSafe(`${destEndpoint}/border/cross`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            actor_id: actorId,
            display_name: displayName,
            from_node: fromNode,
            invited: Boolean(body.invited),
            x: Number(body.x) || 0,
            y: Number(body.y) || 0,
          }),
        });
        if (crossRes.ok) {
          if (body.from_endpoint && isValidNodeEndpoint(body.from_endpoint) && body.from_endpoint.trim() !== destEndpoint) {
            await fetchJsonSafe(`${body.from_endpoint.trim()}/border/depart`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ actor_id: actorId }),
            });
          }
          broadcastMatrixEvent({
            type: "node_crossing",
            actor_id: actorId,
            display_name: displayName,
            from_node: fromNode,
            to_node: crossRes.data?.node?.node_id || body.to_node_id,
            treaty: crossRes.data?.visitor?.treaty,
          });
        }
        return Response.json(crossRes.data, { status: crossRes.status, headers: corsHeaders });
      }
      if (url.pathname === "/api/sdk/void.d.ts") {
        const sdkFile = path.join(REPO_ROOT, "sdk", "void.d.ts");
        if (fs.existsSync(sdkFile)) {
          return new Response(Bun.file(sdkFile), {
            headers: { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
          });
        }
        return new Response("SDK not found", { status: 404, headers: corsHeaders });
      }
      if (url.pathname === "/api/federation/appearance" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const targetEp = isValidNodeEndpoint(body.node_endpoint) ? body.node_endpoint.trim() : KERNEL_URL;
        const res = await fetchJsonSafe(`${targetEp}/node/appearance`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            actor_id: body.actor_id || human?.id || "owner",
            lens: body.lens,
            theme_name: body.theme_name,
            tagline: body.tagline,
            tokens: body.tokens,
          }),
        });
        if (res.ok) broadcastMatrixEvent({ type: "appearance_update", node_endpoint: targetEp, appearance: res.data?.appearance });
        return Response.json(res.data, { status: res.status, headers: corsHeaders });
      }
      if (url.pathname === "/api/federation/messages" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const targetEp = isValidNodeEndpoint(body.node_endpoint) ? body.node_endpoint.trim() : KERNEL_URL;
        const res = await fetchJsonSafe(`${targetEp}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            channel: body.channel || "general",
            author_id: body.author_id || human?.id || OWNER_ID,
            author_name: body.author_name || human?.name || OWNER_NAME,
            text: body.text || "",
          }),
        });
        if (res.ok) broadcastMatrixEvent({ type: "node_message", node_endpoint: targetEp, message: res.data?.message });
        return Response.json(res.data, { status: res.status, headers: corsHeaders });
      }
      if (url.pathname === "/api/federation/objects" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const targetEp = isValidNodeEndpoint(body.node_endpoint) ? body.node_endpoint.trim() : KERNEL_URL;
        const res = await fetchJsonSafe(`${targetEp}/objects`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: body.id,
            kind: body.kind || "space_object",
            owner: body.owner || human?.id || "owner",
            status: body.status || "active",
            data: body.data || {},
          }),
        });
        if (res.ok) broadcastMatrixEvent({ type: "federation_update", action: "object", object: res.data?.object });
        return Response.json(res.data, { status: res.status, headers: corsHeaders });
      }
      if (url.pathname === "/api/federation/governance" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const targetEp = isValidNodeEndpoint(body.node_endpoint) ? body.node_endpoint.trim() : KERNEL_URL;
        const action = body.action === "vote" ? "/governance/vote" : "/governance/propose";
        const payload = body.action === "vote"
          ? { proposal_id: body.proposal_id, voter: body.voter || human?.id || "owner", approve: body.approve !== false }
          : { proposer: body.proposer || human?.id || "owner", title: body.title, kind: body.kind || "update_policy", payload: body.payload || {} };
        const res = await fetchJsonSafe(`${targetEp}${action}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (res.ok) broadcastMatrixEvent({ type: "governance_update", node_endpoint: targetEp, ...res.data });
        return Response.json(res.data, { status: res.status, headers: corsHeaders });
      }
      if (url.pathname === "/api/plugins" && req.method === "GET") {
        return Response.json({ ok: true, plugins: pluginHost.list() }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/plugins/toggle" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = pluginHost.toggle({
          id: body.id,
          enabled: body.enabled,
          capability: body.capability || null,
          value: body.value,
        });
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      const pluginResp = await pluginHost.handleHttp(req, url, {
        corsHeaders,
        interactive,
        human,
        loginRequired,
        broadcast: broadcastMatrixEvent,
        copilotManager,
        ownerName: OWNER_NAME,
      });
      if (pluginResp) return pluginResp;
      if (url.pathname === "/api/spaces" && req.method === "GET") {
        return Response.json({
          ok: true,
          active: spaceManager.getActiveSpace(),
          spaces: spaceManager.listSpaces(),
          vibes: spaceManager.vibes,
        }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/spaces" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const out = await spaceManager.createSpace({
          name: body.name,
          vibe: body.vibe || "clean",
          folder: body.folder || "",
          tagline: body.tagline || "",
          createdBy: human?.id || OWNER_ID,
        });
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/spaces/select" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const out = await spaceManager.selectSpace(body.slug, human?.id || OWNER_ID);
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/copilot" && req.method === "GET") {
        return Response.json({
          ok: true,
          paired: copilotManager.getState(),
          activity: copilotManager.getActivity(),
          options: copilotManager.catalog,
          history: copilotManager.getHistory(null, 12),
        }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/copilot/history" && req.method === "GET") {
        const cid = url.searchParams.get("id") || null;
        const limit = Number(url.searchParams.get("limit") || 12);
        return Response.json({
          ok: true,
          copilot_id: cid,
          history: copilotManager.getHistory(cid, limit),
          latest_predecessor: cid ? copilotManager.getLatestPredecessor(cid) : null,
        }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/copilot/eject" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = copilotManager.eject({
          reason: body.reason || "user_requested_switch",
          handoffNote: body.handoff_note || body.handoffNote || null,
          deferStopMs: Number.isFinite(Number(body.defer_stop_ms)) ? Number(body.defer_stop_ms) : 800,
        });
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/copilot/activity" && req.method === "GET") {
        return Response.json({ ok: true, activity: copilotManager.getActivity() }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/copilot/cancel" && req.method === "POST") {
        return Response.json(copilotManager.cancelTurn(), { headers: corsHeaders });
      }
      if (url.pathname === "/api/copilot/status" && req.method === "GET") {
        return Response.json(copilotManager.pollLiveStatus(), { headers: corsHeaders });
      }
      if (url.pathname === "/api/copilot/preflight" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = await copilotManager.preflight(body.id);
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/copilot/login" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = copilotManager.startInlineLogin(body.id);
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if ((url.pathname === "/api/copilot/launch" || url.pathname === "/api/copilot") && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const activeSpace = spaceManager.getActiveSpace();
        const out = await copilotManager.launch(body.id, {
          ownerId: human?.id || OWNER_ID,
          ownerName: human?.name || OWNER_NAME,
          mcpOrigin: `http://127.0.0.1:${PORT}`,
          spaceSlug: activeSpace?.slug || "ship",
          spaceCwd: activeSpace?.folder || REPO_ROOT,
        });
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/copilot/message" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const out = copilotManager.sendHumanMessage(body.text, {
          ownerName: human?.name || OWNER_NAME,
          mcpOrigin: `http://127.0.0.1:${PORT}`,
        });
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/copilot/say" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = copilotManager.recordCopilotSay(body.text, body.copilot_id || body.id || null);
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/copilot" && req.method === "DELETE") {
        const out = copilotManager.unpair();
        return Response.json(out, { headers: corsHeaders });
      }
      if (url.pathname === "/api/world/stations") {
        return Response.json({ ok: true, stations: getLiveStations() }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/world/artifacts" && req.method === "GET") {
        return Response.json({
          ok: true,
          artifacts: artifactStore.list({
            station: url.searchParams.get("station") || null,
            includeResolved: url.searchParams.get("all") === "1",
          }),
        }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/world/artifacts" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const out = artifactStore.drop({
          ...body,
          author: human?.name || body.author || "agent",
          stations: getLiveStations(),
        });
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/world/artifacts/resolve" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = artifactStore.resolve(body.id, { remove: Boolean(body.remove) });
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/world/scripts" && req.method === "GET") {
        return Response.json({ ok: true, scripts: scriptEngine.listScripts() }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/world/scripts" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const out = scriptEngine.runScript({
          author: human?.id || body.author || "agent",
          intent: body.intent || "",
          code: body.code || "",
          ttl_ms: body.ttl_ms,
        });
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/world/scripts/stop" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = scriptEngine.stopScript(body.script_id || body.id);
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/world/traces") {
        return Response.json({ ok: true, traces: scriptEngine.readTraces(Number(url.searchParams.get("limit") || 30)) }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/sim/fork") {
        const body = req.method === "POST" ? await req.json().catch(() => ({})) : {
          decision: url.searchParams.get("decision") || "interrupt_human",
          station: url.searchParams.get("station") || null,
          stale: url.searchParams.get("stale") !== "0",
          tight: url.searchParams.get("tight") !== "0",
          ci_green: url.searchParams.get("ci_green") !== "0",
          lookup_reliability: Number(url.searchParams.get("rel") || 0.91),
          seed: url.searchParams.get("seed") ? Number(url.searchParams.get("seed")) : undefined,
        };
        return Response.json(runContextualFork(body), { headers: corsHeaders });
      }
      if (url.pathname === "/api/metal") {
        const t0 = performance.now();
        const sample = sampleMetalTelemetry();
        recordTelemetry({ kind: "api_read", op: "api_read:/api/metal", route: "/api/metal", ok: true, ms: Number((performance.now() - t0).toFixed(2)) });
        return Response.json(sample, { headers: corsHeaders });
      }

      // Void 2.5D Spatial Metaverse & Meta Quest 2 WebXR Room
      if (url.pathname === "/xr" || url.pathname === "/xr/" || url.pathname === "/void") {
        return new Response(Bun.file(WEB_XR_HTML), { headers: { ...corsHeaders, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      }

      // Unified Live World State for ANY Renderer Engine (Bevy / WebGPU / WebXR / Quest 2)
      if (url.pathname === "/world") {
        try {
          const [st, mt, tr] = await Promise.all([
            rpcVoid({ cmd: "state" }, 1200),
            rpcVoid({ cmd: "metal" }, 1200),
            rpcVoid({ cmd: "term_read", id: 1, lines: 32 }, 1200).catch(() => ({ text: "" })),
          ]);
          return Response.json(
            {
              ok: true,
              spatial: st.spatial,
              metal: mt.metal,
              term_text: tr.text || "",
              chat: { channel: "void", messages: chatMessages.filter((m) => m.channel === "void").slice(-20), tasks: chatTasks, people: buildPeopleList() },
            },
            { headers: corsHeaders }
          );
        } catch (err) {
          return Response.json({ ok: false, error: err.message }, { status: 503, headers: corsHeaders });
        }
      }

      // Bi-directional Meta Quest 2 XR Human Presence -> projects right back into Bevy + MCP spatial!
      if (url.pathname === "/xr/pose" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const pos = Array.isArray(body.pos) ? body.pos : [0, 0];
        await rpcVoid({
          cmd: "agent_upsert",
          id: human.id,
          name: human.name,
          kind: "human",
          pet: "alex",
          color: "#9CC5A1",
          x: Number(pos[0] || 0),
          y: Number(pos[1] || 0),
          status: body.status || "inside Quest 2 XR",
          pose: "waving",
        }, 800).catch(() => {});
        return Response.json({ ok: true }, { headers: corsHeaders });
      }

      // Remote / Quest 2 Squad Spawn trigger
      if (url.pathname === "/squad/spawn" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const kind = body.kind || "terminal";
        const map = {
          claude: { program: "claude", title: "Claude Code", meta: "squad · claude", pet: "claude", color: "#E08462" },
          codex: { program: "codex", title: "Codex", meta: "squad · codex", pet: "codex", color: "#52C78E" },
          agy: { program: "agy", title: "Antigravity", meta: "squad · agy", pet: "antigravity", color: "#6AD2F8" },
          terminal: { program: "bash", args: ["-l"], title: "Terminal", meta: "~/workspace/repos/arca", pet: null, color: "#D9B45A" },
        };
        const spec = map[kind] || map.terminal;
        const r = await rpcVoid({ cmd: "summon", kind: "terminal", title: spec.title, meta: spec.meta, program: spec.program, ...(spec.args ? { args: spec.args } : {}) }, 2000);
        if (spec.pet && r.id) {
          await rpcVoid({ cmd: "agent_upsert", id: `squad-${spec.pet}-${r.id}`, name: spec.title, kind: "agent", pet: spec.pet, color: spec.color, sheet_id: r.id, status: "spawned from XR", pose: "waving", speech: `${spec.title} ready!` }, 800).catch(() => {});
        }
        return Response.json(r, { headers: corsHeaders });
      }

      if (url.pathname === "/health") {
        return Response.json({ ok: true, service: "void-bridge", version: "0.1.0", protocol: PROTOCOL_VERSION, oidc_issuer: OIDC_ISSUER, sock: SOCK_PATH, https_port: HTTPS_PORT, sse_clients: sseClients.size, sessions: sessions.size }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/agent/mint-claim" && req.method === "POST") {
        const remoteIp = srv?.requestIP?.(req)?.address || null;
        if (!isLoopbackIp(remoteIp)) {
          return Response.json({ ok: false, error: "loopback_only" }, { status: 403, headers: corsHeaders });
        }
        const origin = req.headers.get("origin");
        const secFetchSite = req.headers.get("sec-fetch-site");
        if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
          return Response.json({ ok: false, error: "untrusted_origin" }, { status: 403, headers: corsHeaders });
        }
        if (secFetchSite && secFetchSite !== "none" && secFetchSite !== "same-origin") {
          return Response.json({ ok: false, error: "cross_site_forbidden" }, { status: 403, headers: corsHeaders });
        }
        sweepExpiredClaims();
        const body = await req.json().catch(() => ({}));
        const agentId = canonicalActorId(body.agent_id || "");
        if (!agentId || isHumanAddress(agentId)) {
          return Response.json({ ok: false, error: "invalid_agent_id" }, { status: 400, headers: corsHeaders });
        }
        const being = findBeingCard(agentId);
        const card = being?.card || null;
        const runtime = being?.runtime || null;
        const ttlMs = Math.min(300_000, Math.max(10_000, Number(body.ttl_ms) || 120_000));
        const code = `vclaim_${crypto.randomBytes(16).toString("hex")}`;
        const expiresAt = Date.now() + ttlMs;
        pendingAgentClaims.set(code, {
          agent_id: agentId,
          name: body.name || card?.name || agentId,
          pet: body.pet || card?.pet || agentId,
          color: body.color || card?.color || null,
          hc_id: body.hc_id ?? runtime?.hc_id ?? null,
          scope: body.scope || "void:mcp",
          revoke_previous: body.revoke_previous !== false,
          expiresAt,
        });
        return Response.json({ ok: true, code, agent_id: agentId, expires_at: new Date(expiresAt).toISOString() }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/agent/claim" && req.method === "POST") {
        sweepExpiredClaims();
        const body = await req.json().catch(() => ({}));
        const code = String(body.code || "").trim();
        const spec = code ? pendingAgentClaims.get(code) : null;
        if (!spec || spec.expiresAt <= Date.now()) {
          if (code) pendingAgentClaims.delete(code);
          return Response.json({ ok: false, error: "invalid_or_expired_claim" }, { status: 401, headers: corsHeaders });
        }
        // Atomic single-use burn before minting
        pendingAgentClaims.delete(code);
        if (spec.revoke_previous) revokeAgentBearerToken(spec.agent_id);
        const minted = mintAgentBearerToken(spec);
        return Response.json(minted, { headers: corsHeaders });
      }
      if (url.pathname === "/state") {
        try { return Response.json(await rpcVoid({ cmd: "state" }), { headers: corsHeaders }); } catch (err) { return Response.json({ ok: false, error: err.message }, { status: 503, headers: corsHeaders }); }
      }
      if (url.pathname === "/telemetry") return Response.json(getTelemetrySummary(Number(url.searchParams.get("limit") || 30)), { headers: corsHeaders });
      if (url.pathname === "/ontology") return Response.json(VOID_ONTOLOGY, { headers: corsHeaders });
      if (url.pathname === "/people") return Response.json({ ok: true, owner: getOwnerPublic(), oidc_issuer: OIDC_ISSUER, people: buildPeopleList(), invites: listInvites() }, { headers: corsHeaders });

      // Void Messenger HTTP API
      if (url.pathname === "/chat" && req.method === "GET") {
        const ch = url.searchParams.get("channel") || "void";
        return Response.json({ ok: true, channel: ch, messages: chatMessages.filter((m) => m.channel === ch).slice(-50), tasks: chatTasks, people: buildPeopleList() }, { headers: corsHeaders });
      }
      if (url.pathname === "/chat" && req.method === "POST") {
        const body = await req.json();
        const out = await postChatMessage({
          channel: body.channel || "void",
          sender_id: human.id,
          sender_name: human.name,
          sender_kind: "human",
          color: human.color,
          text: body.text || "",
        });
        return Response.json(out, { headers: corsHeaders });
      }

      // Signed Invitations HTTP API
      if (url.pathname === "/invites" && req.method === "GET") {
        return Response.json({ ok: true, invites: listInvites() }, { headers: corsHeaders });
      }
      if (url.pathname === "/invites" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        return Response.json(createInvite(body), { headers: corsHeaders });
      }

      // Human Invitation Landing Page
      if (url.pathname.startsWith("/join/")) {
        const token = url.pathname.slice("/join/".length);
        const check = verifyInviteToken(token);
        if (!check.ok) {
          return new Response(`<h1>Invitation Invalid</h1><p>${check.error}</p>`, { status: 403, headers: { "Content-Type": "text/html" } });
        }
        return new Response(renderJoinHtml({ invite: check.invite, token, people: buildPeopleList(), messages: chatMessages.slice(-20) }), {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }

      // Automagik ID OIDC PKCE Flow
      if (url.pathname === "/auth/oidc/start") {
        try {
          if (url.hostname !== new URL(PUBLIC_ORIGIN).hostname) {
            return Response.redirect(new URL(url.pathname+url.search, PUBLIC_ORIGIN),302);
          }
          const inviteToken = url.searchParams.get("invite") || null;
          const pet = url.searchParams.get("pet") || "human";
          const returnTo = "/" + url.searchParams.get("return_to");
          const { authUrl, state } = await startOidcLogin({ inviteToken, pet, returnTo, dm:url.searchParams.get("dm") });
          return new Response(null, {status:302,headers:{
            Location:authUrl, "Cache-Control":"no-store", "Referrer-Policy":"no-referrer",
            "Set-Cookie":`void_login=${state}; Max-Age=300; ${cookieFlags}`,
          }});
        } catch {
          return new Response("Automagik ID unavailable. Please try again.", {status:502});
        }
      }
      if (url.pathname === "/auth/oidc/callback") {
        try {
          const code = url.searchParams.get("code");
          const state = url.searchParams.get("state");
          if (!state || state !== cookie?.match(/(?:^|;\s*)void_login=([A-Za-z0-9_-]+)(?:;|$)/)?.[1]) {
            return new Response("Sign-in expired. Please start again.", {status:403});
          }
          const { sid, person, destination } = await finishOidcCallback({ code, state });
          endHumanSession(cookie);
          refreshHumanPresence();
          // Materialize the invited Automagik ID human as an avatar in Void!
          rpcVoid({
            cmd: "agent_upsert",
            id: person.id,
            name: person.name,
            kind: "human",
            pet: person.pet,
            color: person.color,
            sheet_id: 3,
            status: `joined (${person.role})`,
            pose: "waving",
            speech: `${person.name} joined via Automagik ID!`,
          }, 800).catch(() => {});
          await syncMessengerToVoid("void");
          return new Response(null, {
            status: 302,
            headers: {
              Location: destination,
              "Cache-Control":"no-store",
              "Set-Cookie": `void_session=${sid}; Max-Age=2592000; ${cookieFlags}`,
            },
          });
        } catch (err) {
          return new Response("Sign-in rejected. Check your invitation and try again.", {status:403});
        }
      }

      if (url.pathname === "/messenger") {
        if (!human) return Response.redirect("/auth/oidc/start?return_to=messenger", 302);
        return new Response(renderWebMessengerHtml(human), { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }

      if (url.pathname === "/run" && req.method === "POST") {
        const body = await req.json();
        return Response.json(await executeCodeMode(body.code || "", body.args || {}), { headers: corsHeaders });
      }

      if (url.pathname === "/mcp") {
        // A practice world accepts only its own logins; every other bridge uses agent bearer tokens.
        const mcpAuth = practice ? { ok: true, auth: null } : await authenticateMcpRequest(req, srv);
        if (!mcpAuth.ok) {
          return Response.json(
            { jsonrpc: "2.0", id: null, error: { code: -32001, message: mcpAuth.error } },
            { status: mcpAuth.status || 401, headers: { ...corsHeaders, "WWW-Authenticate": 'Bearer realm="void-mcp"' } }
          );
        }
        const authIdentity = mcpAuth.auth || null;
        const authActorId = authIdentity?.agent_id ? canonicalActorId(authIdentity.agent_id) : null;
        const practiceActor = practice?.actorFor(req.headers.get("authorization"));
        if (practice) {
          if (!practiceActor) return Response.json({ ok: false, error: "login_required" }, { status: 401 });
          const named = url.searchParams.get("actor") || req.headers.get("x-void-actor");
          const session = sessions.get(req.headers.get("mcp-session-id"));
          if ((named && named !== practiceActor) || (session && session.agentId !== practiceActor)) {
            return Response.json({ ok: false, error: "identity_is_fixed", me: practiceActor }, { status: 403 });
          }
        }
        if (req.method === "DELETE") {
          const sid = req.headers.get("mcp-session-id");
          if (sid && sessions.has(sid)) {
            const s = sessions.get(sid);
            if (authActorId && s.agentId !== authActorId) {
              return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "session_actor_mismatch" } }, { status: 403, headers: corsHeaders });
            }
            sessions.delete(sid);
            disconnectActorMcp(s.agentId);
            if (practice) await practice.leave(practiceActor);
            else if (s.agentId !== "antigravity" && s.agentId !== "agy-doctor") {
              rpcVoid({ cmd: "agent_leave", id: s.agentId }, 500).catch(() => {});
            }
          }
          return new Response(null, { status: 204, headers: corsHeaders });
        }
        if (req.method === "GET") {
          const encoder = new TextEncoder();
          let clientRef = null;
          let hb = null;
          const stream = new ReadableStream({
            start(controller) {
              clientRef = { controller, encoder };
              sseClients.add(clientRef);
              // Flush headers immediately so Go/Node/Python Streamable HTTP MCP clients never block on GET /mcp!
              try { controller.enqueue(encoder.encode(": connected\n\n")); } catch {}
              hb = setInterval(() => {
                try { controller.enqueue(encoder.encode(": keepalive\n\n")); } catch {
                  clearInterval(hb);
                  if (clientRef) sseClients.delete(clientRef);
                }
              }, 20_000);
            },
            cancel() {
              if (hb) clearInterval(hb);
              if (clientRef) sseClients.delete(clientRef);
            },
          });
          return new Response(stream, {
            headers: {
              ...corsHeaders,
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
              "X-Accel-Buffering": "no",
              Connection: "keep-alive",
            },
          });
        }
        if (req.method === "POST") {
          let body;
          try { body = await req.json(); } catch { return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400, headers: corsHeaders }); }
          let sid = req.headers.get("mcp-session-id");
          const isInit = !Array.isArray(body) && body?.method === "initialize";
          if (!isInit && sid && sessions.has(sid) && authActorId && sessions.get(sid).agentId !== authActorId) {
            return Response.json(
              { jsonrpc: "2.0", id: body?.id ?? null, error: { code: -32001, message: "session_actor_mismatch" } },
              { status: 403, headers: corsHeaders }
            );
          }
          if (isInit) sid = crypto.randomUUID();
          const outHeaders = { ...corsHeaders, "Content-Type": "application/json" };
          if (sid) outHeaders["Mcp-Session-Id"] = sid;
          const meta = {
            actor: practiceActor || authIdentity?.agent_id || url.searchParams.get("actor") || req.headers.get("x-void-actor") || null,
            auth: authIdentity,
          };
          if (isInit && practice) {
            try { await practice.join(practiceActor, body.params?.clientInfo?.name || practiceActor); } catch (err) {
              return Response.json({ jsonrpc: "2.0", id: body.id ?? null, error: { code: -32000, message: err.message } }, { status: 503 });
            }
          } else if (isInit && meta.actor) {
            const rawActor = String(meta.actor);
            const beingCard = findBeingCard(rawActor)?.card || null;
            const activeCopilot = copilotManager.getState();
            const isCopilot = Boolean(activeCopilot && copilotManager.matchesActor(activeCopilot, rawActor));
            if (isCopilot) copilotManager.markConnected(rawActor);
            const display = isCopilot
              ? activeCopilot.name
              : (authIdentity?.name || beingCard?.name || rawActor.replace(/^copilot-/, "").replace(/^./, (c) => c.toUpperCase()));
            const color = isCopilot ? activeCopilot.color : (authIdentity?.color || beingCard?.color || "#6AD2F8");
            // Register live MCP connection in the Rust World Node + broadcast game-style server join!
            fetchJsonSafe(`${KERNEL_URL}/beings`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                id: rawActor,
                name: display,
                kind: isCopilot ? "copilot" : "agent",
                role: isCopilot ? "ship_copilot" : "guest",
                x: 0,
                y: 0,
                pose: "online",
                status: "connected via Void MCP",
              }),
            }).catch(() => {});
            broadcastMatrixEvent({
              type: "server_join",
              actor_id: rawActor,
              name: display,
              color,
              is_copilot: isCopilot,
              ts: new Date().toISOString(),
            });
          }
          if (Array.isArray(body)) {
            const replies = [];
            for (const item of body) { const r = await dispatchJsonRpc(item, sid, meta); if (r) replies.push(r); }
            if (!replies.length) return new Response(null, { status: 202, headers: outHeaders });
            return new Response(JSON.stringify(replies), { headers: outHeaders });
          }
          const reply = await dispatchJsonRpc(body, sid, meta);
          if (!reply) return new Response(null, { status: 202, headers: outHeaders });
          return new Response(JSON.stringify(reply), { headers: outHeaders });
        }
      }

      return new Response("Not Found", { status: 404, headers: corsHeaders });
  };

  const unifiedWebsocketHandlers = {
    open(ws) {
      if (ws.data?.kind === "live_voice") {
        const queue = [];
        const upstream = new WebSocket(ws.data.upstreamUrl);
        ws.data._upstream = upstream;
        ws.data._queue = queue;
        upstream.onopen = () => {
          while (queue.length && upstream.readyState === WebSocket.OPEN) {
            upstream.send(queue.shift());
          }
        };
        upstream.onmessage = (ev) => {
          try { ws.send(ev.data); } catch {}
        };
        upstream.onclose = () => {
          try { ws.close(); } catch {}
        };
        upstream.onerror = () => {
          try { ws.close(1011, "upstream_voice_error"); } catch {}
        };
        return;
      }
      return ptyWebsocketHandlers.open?.(ws);
    },
    message(ws, msg) {
      if (ws.data?.kind === "live_voice") {
        const upstream = ws.data._upstream;
        if (!upstream) return;
        if (upstream.readyState === WebSocket.OPEN) upstream.send(msg);
        else if (upstream.readyState === WebSocket.CONNECTING) ws.data._queue.push(msg);
        return;
      }
      return ptyWebsocketHandlers.message?.(ws, msg);
    },
    close(ws, code, reason) {
      if (ws.data?.kind === "live_voice") {
        try { ws.data._upstream?.close(); } catch {}
        ws.data._upstream = null;
        return;
      }
      return ptyWebsocketHandlers.close?.(ws, code, reason);
    },
  };

  const server = Bun.serve({
    hostname: HOST,
    port: PORT,
    idleTimeout: 0,
    fetch: (req, srv) => handleHttpRequest(req, srv),
    websocket: unifiedWebsocketHandlers,
  });

  if (fs.existsSync(TLS_CERT) && fs.existsSync(TLS_KEY)) {
    const tlsServer = Bun.serve({
      hostname: HOST,
      port: HTTPS_PORT,
      idleTimeout: 0,
      tls: {
        cert: Bun.file(TLS_CERT),
        key: Bun.file(TLS_KEY),
      },
      fetch: (req, srv) => handleHttpRequest(req, srv),
      websocket: unifiedWebsocketHandlers,
    });
    console.error(`[void-bridge] HTTPS Matrix & Quest WebXR listening on https://${HOST}:${tlsServer.port}/matrix & /xr`);
  }

  // The copilot kept running while the bridge was away. It needs /mcp, so this comes last.
  if (!PRACTICE) copilotManager.resume();

  console.error(`[void-bridge] v0.1.0 Void Spatial Gateway (${PROTOCOL_VERSION}) + Automagik ID (${OIDC_ISSUER}) on http://${HOST}:${server.port}/matrix, /xr & /mcp`);
}
