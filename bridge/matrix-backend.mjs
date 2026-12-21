/**
 * Void Spatial Gateway Backend
 * - Canonical deduplicated Metaverse Actors loaded from ~/.agents/beings/<id>/card.json
 * - Slack-style Rooms + Proximity Threads + Reliable Delivery + Native Harness Ping-Back
 * - Automagik ID Agent Identity Pairing integration
 * - Live Bare-Metal Telemetry (/api/metal) for Metal River UI
 * - Bun 1.4+ Native PTY WebSocket Bridge (`hc attach <id>`) — Matrix HMR never kills terminals!
 * - <50ms Live HMR Watcher on web/matrix/
 * - Bridges counterfactual forks directly to the standalone Rust `void-kernel` binary
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, spawn, spawnSync } from "node:child_process";
import { workHint } from "./work-feed.mjs";
import { loadAgentIdentities, listAuthenticatedHumans } from "./auth.mjs";
import {
  computeTtlSnapshot,
  taskProgress,
  onTimeReceipt,
  loadHumanPrefs,
  persistActorCustomization,
  closeRuntimeWithReceipt,
  listDailyReports,
} from "./pets-sow.mjs";

const HOME = process.env.HOME || os.homedir() || "/tmp";
const LOCAL_HOST = os.hostname() || "localhost";
const DEFAULT_OWNER_ID = (process.env.VOID_OWNER_ID || "owner").trim().toLowerCase();
const HC_ENV = {
  ...process.env,
  PATH: `${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ""}`,
  HC_TERMINAL_SOCKET: process.env.HC_TERMINAL_SOCKET || `/run/user/${process.getuid?.() ?? 1000}/herdr-core/default.sock`,
};

const STATE_DIR = process.env.VOID_STATE_DIR || process.env.ARCA_VOID_STATE_DIR || path.join(HOME, ".local/state/void");
const BEINGS_DIR = process.env.VOID_BEINGS_DIR || process.env.ARCA_VOID_BEINGS_DIR || path.join(HOME, ".agents/beings");
const MATRIX_PORT = Number(process.env.VOID_PORT || process.env.ARCA_VOID_MCP_PORT || process.env.ARCA_VOID_PORT || 7777);
const DEFAULT_REPLY_TIMEOUT_MS = Number(process.env.VOID_REPLY_TIMEOUT_MS || process.env.ARCA_VOID_REPLY_TIMEOUT_MS || 45000);
const THREADS_FILE = path.join(STATE_DIR, "matrix_threads.json");
const MATRIX_DIR = path.resolve(import.meta.dir, "../web/matrix");
const RUST_KERNEL_URL = process.env.VOID_KERNEL_URL || "http://127.0.0.1:7788";
const RUST_KERNEL_BIN = process.env.VOID_KERNEL_BIN
  || (fs.existsSync(path.resolve(import.meta.dir, "../kernel/target/release/void-kernel"))
      ? path.resolve(import.meta.dir, "../kernel/target/release/void-kernel")
      : path.resolve(import.meta.dir, "../kernel/target/debug/void-kernel"));

fs.mkdirSync(STATE_DIR, { recursive: true });
fs.mkdirSync(BEINGS_DIR, { recursive: true });

// -------------------- Canonical Deduplicated Actors (Loaded from ~/.agents/beings/<id>/card.json) --------------------

export function canonicalActorId(raw) {
  const s = String(raw || "").trim().toLowerCase().replace(/^@/, "");
  if (!s) return "unknown";
  if (s === "agy" || s === "agy-doctor" || s === "antigravity" || s === "doctor") return "antigravity";
  if (s === "alex-owl" || s === "alex") return "alex";
  if (s === "mentor-owl" || s === "old-owl" || s === "mentor") return "mentor-owl";
  if (s === "claude-code" || s === "claude") return "claude";
  if (s === "codex-cli" || s === "codex") return "codex";
  if (s === "owner" || s === DEFAULT_OWNER_ID || s === `human-${DEFAULT_OWNER_ID}`) return DEFAULT_OWNER_ID;
  return s;
}

const actors = new Map();

export function loadBeingsFromDisk() {
  const out = [];
  try {
    for (const dir of fs.readdirSync(BEINGS_DIR)) {
      const cardPath = path.join(BEINGS_DIR, dir, "card.json");
      if (!fs.existsSync(cardPath)) continue;
      try {
        const card = JSON.parse(fs.readFileSync(cardPath, "utf8"));
        let runtime = {};
        const rtPath = path.join(BEINGS_DIR, dir, "runtime.json");
        if (fs.existsSync(rtPath)) {
          try { runtime = JSON.parse(fs.readFileSync(rtPath, "utf8")); } catch {}
        }
        out.push({ card, runtime, folder: path.join(BEINGS_DIR, dir) });
      } catch {}
    }
  } catch {}
  return out;
}

function seedDefaultActors() {
  const paired = loadAgentIdentities();
  // Load every portable Being from ~/.agents/beings/*/card.json!
  const diskBeings = loadBeingsFromDisk();
  let tasks = [];
  try { tasks = JSON.parse(fs.readFileSync(path.join(STATE_DIR,"tasks.json"),"utf8")); } catch {}
  for (const { card, runtime, folder } of diskBeings) {
    const id = canonicalActorId(card.id);
    if (card.kind === "human" || isHumanAddress(id)) continue;
    const pos = Array.isArray(card.home_pos) ? card.home_pos : [160, 0];
    actors.set(id, {
      id,
      name: card.name || id,
      role: card.role || "Agent",
      purpose: runtime.purpose || card.purpose || card.role || "",
      team: card.team || "More Green, Less Screen",
      kind: card.kind || "agent",
      pet: card.pet || "antigravity",
      color: card.color || "#6AD2F8",
      hc_id: runtime.hc_id ?? null,
      host: runtime.host || LOCAL_HOST,
      endpoint: runtime.endpoint || card.endpoint || null,
      harness: card.harness || null,
      card_folder: folder,
      office_zone: card.office_zone || "Commons",
      task_id: runtime.task_id || null,
      task_progress: taskProgress(runtime, tasks),
      task_deadline_at: runtime.task_deadline_at || null,
      dispatch_id: runtime.dispatch_id || null,
      squad_id: runtime.squad_id || null,
      generation: runtime.generation ?? 1,
      owner: runtime.owner || DEFAULT_OWNER_ID,
      acceptance: runtime.acceptance || null,
      started_at: runtime.started_at || null,
      ttl_hours: Number(runtime.ttl_hours) || 24,
      phase: runtime.phase || (runtime.hc_id ? "executar/observar" : "preparar"),
      receipt: runtime.receipt || (runtime.hc_id ? "ready" : "pending"),
      blocked_reason: runtime.blocked_reason || null,
      blocked_owner: runtime.blocked_owner || null,
      automagik_sub: paired[id]?.automagik_sub || card.automagik_sub || null,
      paired: Boolean(paired[id]?.automagik_sub || card.automagik_sub),
      x: pos[0],
      y: pos[1],
      target_x: pos[0],
      target_y: pos[1],
      pose: "idle",
      status: runtime.status || card.role || "ready",
      speech: null,
      speech_at: 0,
      room: card.default_room || "void",
    });
  }
}

seedDefaultActors();

export function syncPairedIdentitiesIntoActors() {
  const paired = loadAgentIdentities();
  for (const [rawId, rec] of Object.entries(paired)) {
    const id = canonicalActorId(rawId);
    if (isHumanAddress(id)) continue;
    const cur = actors.get(id);
    if (cur) {
      cur.automagik_sub = rec.automagik_sub || cur.automagik_sub;
      cur.paired = Boolean(rec.automagik_sub);
      if (rec.hc_id) cur.hc_id = rec.hc_id;
    } else {
      actors.set(id, {
        id,
        name: rec.name || id,
        kind: "agent",
        pet: rec.pet || "codex",
        color: "#9CC5A1",
        hc_id: rec.hc_id || null,
        harness: "paired-agent",
        automagik_sub: rec.automagik_sub || null,
        paired: Boolean(rec.automagik_sub),
        x: 240,
        y: 90,
        target_x: 240,
        target_y: 90,
        pose: "idle",
        status: "Automagik ID paired",
        speech: null,
        speech_at: 0,
        room: "void",
      });
    }
  }
  const humans = new Map(listAuthenticatedHumans().map(h => [canonicalActorId(h.id), h]));
  for (const [id, actor] of actors) {
    if (actor.kind === "human" && !humans.has(id)) actors.delete(id);
  }
  for (const [id, h] of humans) {
    const prefs = actors.has(id) ? {} : loadHumanPrefs(STATE_DIR, id);
    const actor = actors.get(id) || {
      id, kind:"human", pet:prefs.pet || h.pet, color:prefs.color || h.color,
      purpose:prefs.purpose || "", hc_id:null, paired:true,
      x:-10, y:45, target_x:-10, target_y:45, pose:"idle",
      speech:null, speech_at:0, room:"void",
    };
    actor.name = h.name;
    actor.role = h.role;
    actor.status ??= "Automagik ID";
    actors.set(id,actor);
  }
}

export function isHumanAddress(raw) {
  const id = canonicalActorId(raw);
  return id === DEFAULT_OWNER_ID || id.startsWith("human-") || actors.get(id)?.kind === "human";
}

export function refreshHumanPresence() {
  broadcastMatrixEvent({type:"presence", actors:listActors()});
}

const ACTOR_CRUISE_SPEED_PX_PER_SEC = 220;

export const ROOM_ANCHORS = {
  void: { x: 0, y: 0, room: "void", label: "#commons (The Garden)" },
  commons: { x: 0, y: 0, room: "void", label: "#commons (The Garden)" },
  garden: { x: 0, y: 0, room: "void", label: "#commons (The Garden)" },
  "world-sim": { x: 260, y: -140, room: "world-sim", label: "#world-sim" },
  "arca-os": { x: -280, y: -120, room: "arca-os", label: "#arca-os" },
  "metal-river": { x: 240, y: 180, room: "metal-river", label: "#metal-river" },
  "ux-dogfood": { x: -460, y: 40, room: "void", label: "UX Dogfood Office" },
};

export function integrateActorPose(actor, now = Date.now()) {
  if (!actor) return actor;
  const x = typeof actor.x === "number" && Number.isFinite(actor.x) ? actor.x : 0;
  const y = typeof actor.y === "number" && Number.isFinite(actor.y) ? actor.y : 0;
  const tx = typeof actor.target_x === "number" && Number.isFinite(actor.target_x) ? actor.target_x : x;
  const ty = typeof actor.target_y === "number" && Number.isFinite(actor.target_y) ? actor.target_y : y;
  const last = typeof actor.pose_updated_at === "number" && actor.pose_updated_at > 0 ? actor.pose_updated_at : now;
  const dtSec = Math.max(0, (now - last) / 1000);
  const dx = tx - x;
  const dy = ty - y;
  const dist = Math.hypot(dx, dy);

  if (dist < 1.5 || dtSec * ACTOR_CRUISE_SPEED_PX_PER_SEC >= dist) {
    actor.x = Number(tx.toFixed(1));
    actor.y = Number(ty.toFixed(1));
    actor.target_x = Number(tx.toFixed(1));
    actor.target_y = Number(ty.toFixed(1));
    actor.arrived = true;
    actor.remaining_px = 0;
    actor.eta_ms = 0;
  } else {
    const step = dtSec * ACTOR_CRUISE_SPEED_PX_PER_SEC;
    const ratio = step / dist;
    actor.x = Number((x + dx * ratio).toFixed(1));
    actor.y = Number((y + dy * ratio).toFixed(1));
    actor.target_x = Number(tx.toFixed(1));
    actor.target_y = Number(ty.toFixed(1));
    const rem = Math.max(0, dist - step);
    actor.arrived = rem < 1.5;
    actor.remaining_px = Number(rem.toFixed(1));
    actor.eta_ms = Math.round((rem / ACTOR_CRUISE_SPEED_PX_PER_SEC) * 1000);
  }
  actor.pose_updated_at = now;
  return actor;
}

export function getActor(rawId) {
  syncPairedIdentitiesIntoActors();
  const id = canonicalActorId(rawId);
  const actor = actors.get(id);
  if (!actor) return null;
  const now = Date.now();
  integrateActorPose(actor, now);
  return { ...actor, ttl: computeTtlSnapshot(actor, now) };
}

export function upsertActor(patch = {}) {
  const now = Date.now();
  const id = canonicalActorId(patch.id || patch.name);
  const existing = actors.get(id) || {
    id,
    name: patch.name || id,
    kind: patch.kind || "agent",
    pet: patch.pet || (id === "antigravity" ? "antigravity" : id === "alex" ? "alex" : id === "claude" ? "claude" : "codex"),
    color: patch.color || "#6AD2F8",
    hc_id: patch.hc_id || null,
    harness: patch.harness || null,
    automagik_sub: patch.automagik_sub || null,
    paired: Boolean(patch.paired || patch.automagik_sub),
    x: typeof patch.x === "number" ? patch.x : 180,
    y: typeof patch.y === "number" ? patch.y : 0,
    target_x: typeof patch.x === "number" ? patch.x : 180,
    target_y: typeof patch.y === "number" ? patch.y : 0,
    pose_updated_at: now,
    arrived: true,
    remaining_px: 0,
    eta_ms: 0,
    pose: "idle",
    status: "online",
    speech: null,
    speech_at: 0,
    room: patch.room || "void",
  };
  integrateActorPose(existing, now);
  if (patch.name) existing.name = patch.name;
  if (patch.kind) existing.kind = patch.kind;
  if (patch.pet) existing.pet = patch.pet;
  if (patch.color) existing.color = patch.color;
  if (typeof patch.purpose === "string") existing.purpose = patch.purpose;
  if (patch.started_at !== undefined) existing.started_at = patch.started_at;
  if (patch.ttl_hours !== undefined) existing.ttl_hours = Number(patch.ttl_hours) || 24;
  if ((patch.task_id !== undefined && patch.task_id !== existing.task_id) ||
      (patch.generation !== undefined && patch.generation !== existing.generation)) {
    existing.task_progress = null;
    existing.task_deadline_at = null;
  }
  if (patch.task_id !== undefined) existing.task_id = patch.task_id;
  if (patch.generation !== undefined) existing.generation = patch.generation;
  if (patch.phase) existing.phase = patch.phase;
  if (patch.receipt) existing.receipt = patch.receipt;
  if (patch.blocked_reason !== undefined) existing.blocked_reason = patch.blocked_reason;
  if (patch.blocked_owner !== undefined) existing.blocked_owner = patch.blocked_owner;
  if (patch.hc_id !== undefined) existing.hc_id = patch.hc_id;
  if (patch.mcp_connected !== undefined) existing.mcp_connected = Boolean(patch.mcp_connected);
  if (patch.mcp_session_id !== undefined) existing.mcp_session_id = patch.mcp_session_id;
  if (patch.ephemeral_mcp !== undefined) existing.ephemeral_mcp = Boolean(patch.ephemeral_mcp);
  if (patch.automagik_sub) { existing.automagik_sub = patch.automagik_sub; existing.paired = true; }
  if (typeof patch.x === "number") { existing.target_x = patch.x; if (patch.teleport) existing.x = patch.x; }
  if (typeof patch.y === "number") { existing.target_y = patch.y; if (patch.teleport) existing.y = patch.y; }
  integrateActorPose(existing, now);
  if (patch.pose) existing.pose = patch.pose;
  if (patch.status) existing.status = patch.status;
  if (patch.say) { existing.speech = String(patch.say).slice(0, 180); existing.speech_at = now; }
  if (patch.room) existing.room = patch.room;
  actors.set(id, existing);
  const enriched = { ...existing, ttl: computeTtlSnapshot(existing, now) };
  broadcastMatrixEvent({ type: "actor", actor: enriched });
  return enriched;
}

export function listActors() {
  syncPairedIdentitiesIntoActors();
  const now = Date.now();
  return Array.from(actors.values()).map((a) => {
    integrateActorPose(a, now);
    return { ...a, ttl: computeTtlSnapshot(a, now) };
  });
}

export function customizeActor(patch = {}) {
  const id = canonicalActorId(patch.id || patch.actor_id);
  if (isHumanAddress(id)) return {ok:false,status:403,error:"managed_by_automagik_id"};
  const existing = actors.get(id);
  if (!existing) return { ok: false, status: 404, error: `Unknown actor: ${id}` };
  const saved = persistActorCustomization({
    beingsDir: BEINGS_DIR,
    stateDir: STATE_DIR,
    actor: existing,
    patch,
  });
  const actor = upsertActor({ id, ...saved });
  return { ok: true, actor };
}

function readTerminal(id) {
  if (!/^t[a-z0-9]+$/.test(id || "")) return null;
  try {
    const r = spawnSync("hc", ["get", id, "--json"], {env:HC_ENV, encoding:"utf8", timeout:1800});
    if (r.status === 0) return JSON.parse(r.stdout);
  } catch {}
  return null;
}

export function closeActorRuntime(rawActorId, payload = {}, terminalLookup = readTerminal) {
  const id = canonicalActorId(rawActorId);
  const existing = actors.get(id);
  if (!existing) return { ok: false, status: 404, error: `Unknown actor: ${id}` };
  const res = closeRuntimeWithReceipt({
    beingsDir: BEINGS_DIR,
    stateDir: STATE_DIR,
    actor: existing,
    payload,
  });
  if (!res.ok) {
    if (res.blocked) {
      const updated = upsertActor({
        id,
        receipt: "blocked",
        blocked_reason: res.blocked_reason,
        blocked_owner: res.blocked_owner,
        pose: "failed",
        status: `blocked · ${res.blocked_reason}`.slice(0, 80),
      });
      return { ...res, actor: updated };
    }
    return res;
  }
  // A receipt can retire the visual runtime without proving an on-time finish.
  const celebration = !res.deduplicated && res.report.decision === "aceite" && existing.task_deadline_at
    ? onTimeReceipt(existing, res.report, terminalLookup(existing.hc_id)) : null;
  const updated = upsertActor({
    id,
    hc_id: null,
    phase: "encerrar",
    receipt: "closed",
    blocked_reason: null,
    blocked_owner: null,
    pose: "idle",
    status: `closed · ${res.report.decision} (${res.report.outcome_id})`,
  });
  if (celebration) broadcastMatrixEvent({type:"poof", ...celebration});
  return { ...res, poof:Boolean(celebration), actor:updated };
}

// Avoid a stale progress ring when the existing task store changes.
export function syncTaskProgress(tasks) {
  for (const a of actors.values()) {
    if (!a.task_id || a.receipt === "closed") continue;
    const next = taskProgress(a, tasks);
    if (JSON.stringify(a.task_progress) === JSON.stringify(next)) continue;
    a.task_progress = next;
    broadcastMatrixEvent({type:"actor", actor:a});
  }
}

export function reloadBeingsFromDisk() {
  seedDefaultActors();
  const list = listActors();
  for (const a of list) broadcastMatrixEvent({ type: "actor", actor: a });
  return { ok: true, count: list.length, actors: list };
}

export function getDailyReports(dateBrt) {
  return { ok: true, ...listDailyReports({ stateDir: STATE_DIR, dateBrt }) };
}

/* -------------------- Slack-Style Rooms & Proximity Threads -------------------- */

const DEFAULT_ROOMS = {
  void: { id: "void", title: "#commons", topic: "The Garden · More Green, Less Screen" },
  "world-sim": { id: "world-sim", title: "#world-sim", topic: "World Simulation · JEPA & Counterfactual Research" },
  "arca-os": { id: "arca-os", title: "#arca-os", topic: "Arca OS 2 bare-metal + Yoga GPU" },
  "metal-river": { id: "metal-river", title: "#metal-river", topic: "Host telemetry & guests" },
};

function loadThreadsStore() {
  try {
    const data = JSON.parse(fs.readFileSync(THREADS_FILE, "utf8"));
    data.rooms = { ...DEFAULT_ROOMS, ...(data.rooms || {}) };
    for (const m of data.messages || []) {
      if (m.room && !data.rooms[m.room]) {
        data.rooms[m.room] = { id: m.room, title: `#${m.room}`, topic: "" };
      }
      if (m.thread && m.thread.startsWith("dm:")) {
        const p = m.thread.slice(3).split(":").map(canonicalActorId).filter(Boolean);
        if (p.length >= 2) m.thread = pairThreadId(p[0], p[1]);
      }
    }
    return data;
  } catch {
    if (process.env.VOID_EMPTY === "1") {
      return {
        rooms: { void: { id: "void", title: "#void", topic: "Empty stem-cell Void — define your own world via ontology & void_script" } },
        messages: [],
        active_conversation: null,
      };
    }
    return {
      rooms: { ...DEFAULT_ROOMS },
      messages: [
        {
          id: "m_welcome_1",
          room: "void",
          thread: pairThreadId("antigravity", DEFAULT_OWNER_ID),
          sender_id: "antigravity",
          sender_name: "Antigravity",
          sender_kind: "agent",
          color: "#6AD2F8",
          text: "Void spatial OS live. Tag any agent below, toggle 2.5D depth or Quest WebXR above, or open a live terminal without losing a session.",
          time: new Date().toTimeString().slice(0, 5),
          ts: Date.now(),
        },
      ],
      active_conversation: { a: DEFAULT_OWNER_ID, b: "antigravity", thread: pairThreadId("antigravity", DEFAULT_OWNER_ID) },
    };
  }
}

const threadStore = loadThreadsStore();
let lastManualAgentSendTs = 0;
const pendingReplyTimers = new Map();

function defaultHcPingExecutor(hcId, pingLine, onDone) {
  try {
    const child = spawn("hc", ["send", hcId, pingLine], {
      env: HC_ENV,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr?.on("data", (d) => (stderr += d.toString()));
    child.on("error", (err) => onDone(1, err?.message || String(err)));
    child.on("close", (code) => onDone(code ?? 1, stderr.trim()));
  } catch (e) {
    onDone(1, e?.message || String(e));
  }
}

let pingExecutor = defaultHcPingExecutor;

export function setPingExecutorForTests(fn) {
  pingExecutor = typeof fn === "function" ? fn : defaultHcPingExecutor;
}

export function clearPendingTimersForTests() {
  for (const t of pendingReplyTimers.values()) clearTimeout(t);
  pendingReplyTimers.clear();
}

function saveThreadsStore() {
  try {
    if (threadStore.messages.length > 400) {
      threadStore.messages = threadStore.messages.slice(-400);
    }
    fs.writeFileSync(THREADS_FILE, JSON.stringify(threadStore, null, 2));
  } catch {}
}

function emitDeliveryEvent(msg, extra = {}) {
  broadcastMatrixEvent({
    type: "delivery",
    id: msg.id,
    delivery: msg.delivery,
    ...(msg.delivered_at ? {delivered_at:msg.delivered_at} : {}),
    room: msg.room,
    thread: msg.thread,
    target_agent: msg.target_agent || null,
    ...(msg.reply_id ? { reply_id: msg.reply_id } : {}),
    ...(msg.delivery_error ? { reason: msg.delivery_error } : {}),
    ...extra,
  });
}

function cancelReplyTimer(msgId) {
  const t = pendingReplyTimers.get(msgId);
  if (t) {
    clearTimeout(t);
    pendingReplyTimers.delete(msgId);
  }
}

// hc send may wait for an unfinished draft. Only a successful send starts
// the agent's reply window. Never retry an unconfirmed paste automatically.
function scheduleReceipt(msg, delay, transition) {
  cancelReplyTimer(msg.id);
  const timer = setTimeout(() => {
    pendingReplyTimers.delete(msg.id);
    transition();
    saveThreadsStore();
    emitDeliveryEvent(msg);
  }, delay);
  timer.unref?.();
  pendingReplyTimers.set(msg.id, timer);
}

function trackHcQueue(msg) {
  scheduleReceipt(msg, 3000, () => {
    msg.delivery = "queued";
    scheduleReceipt(msg, 87000, () => {
      msg.delivery = "unconfirmed";
    });
  });
}

function acknowledgeHcSend(msg, timeoutMs) {
  msg.delivered_at = Date.now();
  msg.delivery = "delivered";
  scheduleReceipt(msg, timeoutMs, () => {
    msg.delivery = "timeout";
    msg.delivery_error = `no explicit reply_to=${msg.id} within ${timeoutMs}ms of delivery`;
  });
}

function resolveActorIdleStatus(agent, status, pose = "idle") {
  if (!agent) return;
  agent.pose = pose;
  agent.status = status;
  broadcastMatrixEvent({ type: "actor", actor: agent });
}

function sanitizePromptToken(val, fallback = "void") {
  const clean = String(val || "").replace(/[^a-zA-Z0-9._:-]/g, "");
  return clean || fallback;
}

function sanitizeSingleLine(val) {
  return String(val || "").replace(/[\r\n]+/g, " ").trim();
}

function buildHcReplyPrompt({ room, thread, msgId, fromName, clean, agentId }) {
  const safeRoom = sanitizePromptToken(room, "void");
  const safeThread = sanitizePromptToken(thread, `room:${safeRoom}`);
  const safeId = sanitizePromptToken(msgId, "msg");
  const safeAgent = sanitizePromptToken(agentId, "agent");
  const safeFrom = sanitizeSingleLine(fromName).replace(/[^\p{L}\p{N}._ -]/gu, "").slice(0, 48) || "Human";
  const safeText = sanitizeSingleLine(clean);
  const orchestration = workHint(actors.get(agentId), room, thread);
  return `[Void · room:${safeRoom} · thread:${safeThread} · id:${safeId} · from:${safeFrom}]: ${safeText} | ${orchestration}Reply ONCE to this thread with reply_to=${safeId} via MCP void_chat(action="send", room="${safeRoom}", thread="${safeThread}", reply_to="${safeId}", sender_id="${safeAgent}", text="...") or HTTP POST http://127.0.0.1:${MATRIX_PORT}/api/matrix/say with JSON keys {room, thread, sender_id, reply_to, text}.`;
}

export function listRoomsSummary() {
  const counts = {};
  const threads = new Map();
  for (const m of threadStore.messages) {
    if (m.room && !threadStore.rooms[m.room]) {
      threadStore.rooms[m.room] = { id: m.room, title: `#${m.room}`, topic: "" };
    }
    counts[m.room] = (counts[m.room] || 0) + 1;
    if (m.thread) {
      // The same DM identifier is reused in different rooms.
      const key = JSON.stringify([m.room, m.thread]);
      const cur = threads.get(key) || { id: m.thread, room: m.room, count: 0, last: null };
      cur.count++;
      cur.last = m;
      threads.set(key, cur);
    }
  }
  return {
    rooms: Object.values(threadStore.rooms).map((r) => ({ ...r, count: counts[r.id] || 0 })),
    threads: Array.from(threads.values()),
    active_conversation: threadStore.active_conversation,
  };
}

export function readThreadMessages({ room = "void", thread = null, limit = 40 } = {}) {
  const normThread = thread && thread.startsWith("dm:")
    ? (() => {
        const p = thread.slice(3).split(":").map(canonicalActorId).filter(Boolean);
        return p.length >= 2 ? pairThreadId(p[0], p[1]) : thread;
      })()
    : thread;
  const filtered = threadStore.messages.filter((m) => {
    if (normThread) return m.thread === normThread && (!room || m.room === room);
    return m.room === room;
  });
  return {
    room,
    thread: normThread,
    active_conversation: threadStore.active_conversation,
    actors: listActors(),
    messages: filtered.slice(-Math.min(limit, 100)),
  };
}

export function pairThreadId(a, b) {
  const sorted = [canonicalActorId(a), canonicalActorId(b)].sort();
  return `dm:${sorted[0]}:${sorted[1]}`;
}

// The UI operator is a declaration for this message, never an identity or a permission.
export function matrixViewer(human) {
  if (!human) return {authenticated:false};
  const {id, name, email, username, picture, role, joinedAt} = human;
  return {id:canonicalActorId(id), name, email, username, picture, role, joinedAt, authenticated:true};
}

export function browserAttribution(body, human) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {error:"invalid_message",status:400};
  if (!human) return {error:"automagik_id_required",status:401};
  const viewer = matrixViewer(human);
  if (!Object.hasOwn(body,"operator_mode") && !Object.hasOwn(body,"account_id")) {
    body = {...body, operator_mode:"self", account_id:viewer.id, authenticated:true};
  }
  if (body.account_id !== viewer.id || body.authenticated !== viewer.authenticated) return {error:"account_changed", status:409};
  if (!["self", "assisted"].includes(body.operator_mode) || body.sender_id || body.reply_to || body.sender_name || body.sender_kind)
    return {error:"invalid_operator", status:400};
  if (body.thread != null && typeof body.thread !== "string") return {error:"invalid_thread", status:400};
  if (body.thread?.startsWith("dm:")) {
    const ids = body.thread.slice(3).split(":");
    if (ids.length !== 2 || !ids.includes(viewer.id) || ids[0] === ids[1] ||
        !actors.has(ids.find(id => id !== viewer.id))) return {error:"wrong_conversation", status:409};
  }
  return {operator_mode:body.operator_mode, account_source:"automagik"};
}

export function postMatrixMessage({
  room = "void",
  thread = null,
  reply_to = null,
  sender_id = DEFAULT_OWNER_ID,
  sender_name = null,
  sender_kind = null,
  text = "",
  source = "matrix",
  operator_mode = null,
  account_source = null,
  move_to = null,
  reply_timeout_ms = DEFAULT_REPLY_TIMEOUT_MS,
} = {}) {
  const clean = String(text || "").trim();
  if (!clean) return { ok: false, status: 400, error: "empty message" };

  const fromId = canonicalActorId(sender_id);
  const fromActor = actors.get(fromId) || upsertActor({
    id: fromId,
    name: sender_name || fromId,
    kind: sender_kind || (fromId === DEFAULT_OWNER_ID ? "human" : "agent"),
  });

  const declared = fromActor.kind === "human" && !reply_to && ["self", "assisted"].includes(operator_mode);
  const assisted = declared && operator_mode === "assisted";

  // Explicit reply_to resolution: validate target agent, pin exact parent room/thread & enforce single reply!
  let parentMsg = null;
  if (reply_to) {
    parentMsg = threadStore.messages.find((m) => m.id === reply_to) || null;
    if (!parentMsg) {
      return { ok: false, status: 404, error: `reply_to message not found: ${reply_to}`, reply_to };
    }
    if (parentMsg.target_agent && fromId !== parentMsg.target_agent) {
      return {
        ok: false,
        status: 403,
        error: `reply_to target mismatch: expected ${parentMsg.target_agent}, got ${fromId}`,
        reply_to: parentMsg.id,
        expected_agent: parentMsg.target_agent,
        sender_id: fromId,
      };
    }
    const existingReply = threadStore.messages.find(
      (m) => m.reply_to === parentMsg.id && m.sender_id === fromId,
    );
    if (existingReply) {
      cancelReplyTimer(parentMsg.id);
      if (parentMsg.delivery !== "replied") {
        parentMsg.delivery = "replied";
        parentMsg.reply_id = existingReply.id;
        delete parentMsg.delivery_error;
        saveThreadsStore();
        emitDeliveryEvent(parentMsg);
      }
      if (fromActor.kind === "agent") {
        resolveActorIdleStatus(fromActor, `replied · ${fromActor.hc_id || "live"}`, "waving");
      }
      return {
        ok: true,
        deduplicated: true,
        message: existingReply,
        parent_id: parentMsg.id,
        delivery: parentMsg.delivery,
        active_conversation: threadStore.active_conversation,
        actors: listActors(),
      };
    }
    // Pin reply to exact parent room & thread so cross-room/thread drift is impossible
    room = parentMsg.room;
    thread = parentMsg.thread;
  }

  // Ensure room is registered in rooms summary (e.g., world-sim)
  room = sanitizePromptToken(room, "void");
  if (room && !threadStore.rooms[room]) {
    threadStore.rooms[room] = { id: room, title: `#${room}`, topic: "" };
  }

  // Canonicalize any dm:a:b thread so dm:owner:agent === dm:agent:owner
  let normThread = thread ? sanitizePromptToken(thread, `room:${room}`) : null;
  let dmPartnerFromThread = null;
  if (normThread && normThread.startsWith("dm:")) {
    const parts = normThread.slice(3).split(":").map(canonicalActorId).filter(Boolean);
    if (parts.length >= 2) {
      normThread = pairThreadId(parts[0], parts[1]);
      // Prefer the agent partner when sender is an authenticated OIDC human (`human-<sub8>`), else non-sender actor
      dmPartnerFromThread =
        (fromActor.kind === "human"
          ? parts.find((p) => p !== fromId && actors.get(p)?.kind === "agent")
          : null)
        || parts.find((p) => p !== fromId && actors.has(p))
        || null;
    }
  }

  // Detect @mention targets (e.g., "@antigravity", "@alex", "@claude", "@codex")
  const mentionMatches = [...clean.matchAll(/@([a-zA-Z0-9_-]+)/g)].map((m) => canonicalActorId(m[1]));
  // In an explicit DM thread, ALWAYS pin the DM partner even if the message body mentions another actor!
  let targetId = dmPartnerFromThread
    ? dmPartnerFromThread
    : (move_to ? canonicalActorId(move_to) : (mentionMatches.find((m) => actors.has(m)) || null));

  // Unaddressed room broadcasts (thread == null or thread starts with "room:") clear active DM
  const explicitRoomBroadcast = !parentMsg && !targetId && (!normThread || normThread.startsWith("room:"));
  if (explicitRoomBroadcast) {
    threadStore.active_conversation = null;
  }

  // Sending selects a thread. Only an explicit walk action changes position.
  let resolvedThread = normThread;
  if (!parentMsg && targetId && targetId !== fromId && actors.has(targetId)) {
    resolvedThread = resolvedThread || pairThreadId(fromId, targetId);
    threadStore.active_conversation = { a: fromId, b: targetId, thread: resolvedThread };
  }

  const finalThread = resolvedThread || `room:${room}`;

  // Determine directed agent target(s) when a human sends a message.
  // In a DM thread, ONLY target the pinned DM partner (never cross-ping another @mentioned actor).
  const pingTargets = [];
  if (fromActor.kind === "human") {
    if (dmPartnerFromThread) {
      const a = actors.get(dmPartnerFromThread);
      if (a && a.kind === "agent") pingTargets.push(a);
    } else {
      const seen = new Set();
      for (const m of mentionMatches) {
        const a = actors.get(m);
        if (a && a.kind === "agent" && !seen.has(a.id)) { seen.add(a.id); pingTargets.push(a); }
      }
      if (pingTargets.length === 0 && targetId) {
        const a = actors.get(targetId);
        if (a && a.kind === "agent" && !seen.has(a.id)) { seen.add(a.id); pingTargets.push(a); }
      }
    }
  }

  if (!assisted) {
    fromActor.speech = clean.slice(0, 140);
    fromActor.speech_at = Date.now();
  }
  if (fromActor.kind === "agent") {
    lastManualAgentSendTs = Date.now();
    fromActor.pose = "waving";
    fromActor.status = `replied · ${fromActor.hc_id || "live"}`;
  }

  const msg = {
    id: `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    room,
    thread: finalThread,
    sender_id: fromId,
    sender_name: sender_name || fromActor.name,
    sender_kind: sender_kind || fromActor.kind,
    ...(declared ? {operator_mode, account_source} : {}),
    ...(assisted ? {assisted_by: process.env.VOID_ASSISTED_LABEL || "Desktop Assistant"} : {}),
    color: fromActor.color,
    text: clean,
    mentions: mentionMatches,
    time: new Date().toTimeString().slice(0, 5),
    ts: Date.now(),
    ...(parentMsg ? { reply_to: parentMsg.id } : {}),
    ...(pingTargets.length > 0 ? { delivery: "pending", target_agent: pingTargets[0].id } : {}),
  };

  threadStore.messages.push(msg);

  // Delivery only resolves via explicit reply_to (never inferred from an unrelated message without reply_to)
  if (parentMsg) {
    cancelReplyTimer(parentMsg.id);
    parentMsg.delivery = "replied";
    parentMsg.reply_id = msg.id;
    delete parentMsg.delivery_error;
  }

  saveThreadsStore();

  broadcastMatrixEvent({
    type: "message",
    message: msg,
    actors: listActors(),
    active_conversation: threadStore.active_conversation,
  });

  if (parentMsg) {
    emitDeliveryEvent(parentMsg, { reply_id: msg.id });
  }

  // Ping-back into native agent harness via `hc send` with honest delivery lifecycle!
  if (pingTargets.length > 0) {
    const primaryAgent = pingTargets[0];
    emitDeliveryEvent(msg);

    const timeoutMs = Math.max(50, Number(reply_timeout_ms) || DEFAULT_REPLY_TIMEOUT_MS);

    for (const agent of pingTargets) {
      // Native Alex Escape Velocity / 4-Tier Void Hands CLI dispatch (when hc_id is null)
      const alexBin = process.env.VOID_ALEX_BIN || path.join(HOME, ".local/bin/alex");
      const isAlexVoidAgent =
        !agent.hc_id &&
        (agent.harness === "alex-escape-velocity" || agent.harness === "alex-void") &&
        process.env.VOID_DISABLE_ALEX_EXEC !== "1" &&
        fs.existsSync(alexBin);

      if (isAlexVoidAgent) {
        const alexTimeoutMs = Math.max(timeoutMs, 75000);
        if (agent.id === primaryAgent.id) {
          cancelReplyTimer(msg.id);
          const timer = setTimeout(() => {
            pendingReplyTimers.delete(msg.id);
            if (msg.delivery === "pending" || msg.delivery === "delivered") {
              msg.delivery = "timeout";
              msg.delivery_error = `no explicit reply_to=${msg.id} within ${alexTimeoutMs}ms`;
              saveThreadsStore();
              emitDeliveryEvent(msg);
            }
          }, alexTimeoutMs);
          if (typeof timer.unref === "function") timer.unref();
          pendingReplyTimers.set(msg.id, timer);
        }

        const alexCwd = process.env.VOID_ALEX_CWD || path.join(STATE_DIR, "alex-cwd");
        fs.mkdirSync(alexCwd, { recursive: true });
        const alexModel = process.env.VOID_ALEX_MODEL || "alex-free";
        const senderLabel = assisted
          ? `${process.env.VOID_ASSISTED_LABEL || "Desktop Assistant"} - via ${fromActor.name}`
          : fromActor.name;
        const alexPrompt = [
          `You are Alex (actor_id="${agent.id}"), an autonomous inhabitant of Void with 4-tier Hands (paired MCP "desktop" with desktop.void_ui / desktop.void_walk / desktop.void_say / desktop.desktop_cdp / desktop.desktop_call / desktop.hc_*, plus paired MCP "void").`,
          `Message from ${senderLabel} in room="${room}" thread="${msg.thread}" (id="${msg.id}"):`,
          clean,
          `Reply ONCE concisely in the same language using desktop.void_say or void.void_chat with {room:"${room}", thread:"${msg.thread}", sender_id:"${agent.id}", reply_to:"${msg.id}", text:"..."} (or simply output your concise reply text). Only perform Void UI/walk/inspection actions if asked; never fabricate state.`,
        ].join("\n\n");

        agent.pose = "working";
        agent.status = "thinking · alex-hands";
        broadcastMatrixEvent({ type: "actor", actor: { ...agent, ttl: computeTtlSnapshot(agent) } });

        try {
          const child = spawn(
            alexBin,
            ["run", "-m", alexModel, "--no-subagents", "--cwd", alexCwd, "-q", "-p", alexPrompt],
            { cwd: alexCwd, env: { ...HC_ENV, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] },
          );
          let stdout = "";
          let stderr = "";
          child.stdout?.on("data", (d) => { stdout += d.toString("utf8"); });
          child.stderr?.on("data", (d) => { stderr += d.toString("utf8"); });
          if (agent.id === primaryAgent.id && msg.delivery === "pending") {
            msg.delivery = "delivered";
            saveThreadsStore();
            emitDeliveryEvent(msg);
          }
          const killChild = setTimeout(() => { try { child.kill("SIGTERM"); } catch {} }, alexTimeoutMs);
          child.on("close", (code) => {
            clearTimeout(killChild);
            if (msg.delivery === "replied") return;
            const replyText = stdout.trim();
            if (code === 0 && replyText) {
              postMatrixMessage({
                room,
                thread: msg.thread,
                reply_to: msg.id,
                sender_id: agent.id,
                sender_name: agent.name,
                sender_kind: "agent",
                text: replyText.slice(0, 1800),
              });
            } else if (agent.id === primaryAgent.id) {
              cancelReplyTimer(msg.id);
              msg.delivery = "failed";
              msg.delivery_error = (stderr.trim() || `alex exited ${code}`).slice(0, 200);
              saveThreadsStore();
              emitDeliveryEvent(msg);
              resolveActorIdleStatus(agent, "alex dispatch failed", "idle");
            }
          });
        } catch (err) {
          if (agent.id === primaryAgent.id) {
            cancelReplyTimer(msg.id);
            msg.delivery = "failed";
            msg.delivery_error = String(err?.message || err).slice(0, 200);
            saveThreadsStore();
            emitDeliveryEvent(msg);
          }
        }
        continue;
      }

      // Honest capability check: missing hc_id or cross-host hc_id ("host/id") cannot be reached via local hc send
      if (!agent.hc_id || String(agent.hc_id).includes("/")) {
        if (agent.id === primaryAgent.id && msg.delivery !== "replied") {
          msg.delivery = "failed";
          msg.delivery_error = agent.hc_id
            ? `remote terminal ${agent.hc_id} unreachable via local hc send`
            : `agent ${agent.id} has no local hc terminal`;
          saveThreadsStore();
          emitDeliveryEvent(msg);
        }
        continue;
      }

      if (agent.id === primaryAgent.id) trackHcQueue(msg);

      const pingLine = buildHcReplyPrompt({
        room,
        thread: msg.thread,
        msgId: msg.id,
        fromName: assisted ? `${process.env.VOID_ASSISTED_LABEL || "Desktop Assistant"} - via ${fromActor.name}` : fromActor.name,
        clean,
        agentId: agent.id,
      });

      pingExecutor(agent.hc_id, pingLine, (code, stderr) => {
        // A fast reply can arrive before the child closes. Also ignore a
        // second completion when a spawn error is followed by close.
        if (agent.id !== primaryAgent.id || !["pending","queued","unconfirmed"].includes(msg.delivery)) return;
        if (code !== 0) {
          console.error(`[matrix-ping] hc send ${agent.hc_id} failed (${code}): ${stderr}`);
          cancelReplyTimer(msg.id);
          msg.delivery = "failed";
          msg.delivery_error = stderr || `hc send exited ${code}`;
        } else {
          console.error(`[matrix-ping] delivered -> ${agent.id} (${agent.hc_id}) id=${msg.id}`);
          acknowledgeHcSend(msg, timeoutMs);
        }
        saveThreadsStore();
        emitDeliveryEvent(msg);
      });
    }
  }

  return {
    ok: true,
    deduplicated: false,
    message: msg,
    ...(parentMsg ? { parent_id: parentMsg.id, delivery: parentMsg.delivery } : {}),
    active_conversation: threadStore.active_conversation,
    actors: listActors(),
  };
}

export function clearActiveConversation() {
  threadStore.active_conversation = null;
  broadcastMatrixEvent({ type: "unfocus", active_conversation: null });
  return { ok: true };
}

export function shouldMirrorTranscriptReply() {
  // If Antigravity just replied explicitly via `void_chat` in the last 12 seconds, don't double-post!
  return Date.now() - lastManualAgentSendTs > 12000;
}

/* -------------------- SSE Matrix Event Bus + Live <50ms HMR -------------------- */

const matrixSseClients = new Set();
const matrixEventListeners = new Set();
const uiClients = new Map();
const pendingUiCmds = new Map();

export const UI_OPS = [
  "read_ui_state",
  "toggle_metal",
  "toggle_fork",
  "toggle_25d",
  "frame_office",
  "open_dm",
  "close_dm",
  "set_draft",
  "read_draft",
];

export function listConnectedUiClients() {
  return Array.from(uiClients.values()).map((c) => ({
    client_id: c.client_id,
    connected_at: c.connected_at,
    last_ack_at: c.last_ack_at,
    viewport: c.last_ui_state?.viewport || null,
    office: c.last_ui_state?.office || null,
  }));
}

export function registerUiClientForTests(clientId, onCmd) {
  const entry = {
    client_id: clientId,
    sendFn: (payload) => {
      try {
        const json = payload.replace(/^data:\s*/, "").trim();
        onCmd(JSON.parse(json));
      } catch {}
    },
    connected_at: Date.now(),
    last_ack_at: Date.now(),
    last_ui_state: null,
  };
  uiClients.set(clientId, entry);
  return () => uiClients.delete(clientId);
}

export function ackUiCommand({
  cmd_id,
  client_id = null,
  ok = true,
  error = null,
  result = null,
  ui_state = null,
  apply_ms = null,
  paint_ms = null,
} = {}) {
  const pending = pendingUiCmds.get(cmd_id);
  if (!pending) return { ok: false, error: "unknown_or_expired_cmd_id", cmd_id };
  pendingUiCmds.delete(cmd_id);
  clearTimeout(pending.timer);

  const total_ms = Number((performance.now() - pending.started_perf).toFixed(2));
  const aMs = typeof apply_ms === "number" && Number.isFinite(apply_ms) ? Number(apply_ms.toFixed(2)) : null;
  const pMs = typeof paint_ms === "number" && Number.isFinite(paint_ms) ? Number(paint_ms.toFixed(2)) : null;
  const clientMs = pMs ?? aMs ?? 0;
  const transport_ms = Number(Math.max(0, total_ms - clientMs).toFixed(2));

  const cid = client_id || pending.client_id;
  const cli = uiClients.get(cid);
  if (cli) {
    cli.last_ack_at = Date.now();
    if (ui_state) cli.last_ui_state = ui_state;
  }

  pending.resolve({
    ok: Boolean(ok),
    status: ok ? 200 : 400,
    kind: "screen_action",
    cmd_id,
    client_id: cid,
    op: pending.op,
    ...(error ? { error: String(error) } : {}),
    result,
    ui_state,
    timing: {
      total_ms,
      apply_ms: aMs,
      paint_ms: pMs,
      transport_ms,
    },
  });
  return { ok: true, cmd_id };
}

export function dispatchUiCommand({
  op,
  params = {},
  client_id = null,
  timeout_ms = 4000,
} = {}) {
  if (!UI_OPS.includes(op)) {
    return Promise.resolve({
      ok: false,
      status: 400,
      kind: "screen_action",
      error: `unsupported_ui_op: ${op}`,
      supported_ops: UI_OPS,
    });
  }

  let target = null;
  if (client_id) {
    target = uiClients.get(client_id) || null;
  } else {
    // Pick most recently active connected UI tab
    for (const c of uiClients.values()) {
      if (!target || c.last_ack_at >= target.last_ack_at) target = c;
    }
  }
  if (!target) {
    return Promise.resolve({
      ok: false,
      status: 503,
      kind: "screen_action",
      error: client_id ? `ui_client_not_connected: ${client_id}` : "no_ui_client",
      connected_clients: uiClients.size,
    });
  }

  const cmd_id = `uic_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const started_perf = performance.now();
  const waitMs = Math.max(100, Math.min(15000, Number(timeout_ms) || 4000));

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingUiCmds.delete(cmd_id);
      resolve({
        ok: false,
        status: 504,
        kind: "screen_action",
        cmd_id,
        client_id: target.client_id,
        op,
        error: `ui_ack_timeout after ${waitMs}ms`,
        timing: { total_ms: Number((performance.now() - started_perf).toFixed(2)), apply_ms: null, paint_ms: null, transport_ms: null },
      });
    }, waitMs);
    if (typeof timer.unref === "function") timer.unref();

    pendingUiCmds.set(cmd_id, { cmd_id, client_id: target.client_id, op, started_perf, timer, resolve });

    const payload = `data: ${JSON.stringify({
      type: "ui_cmd",
      cmd_id,
      client_id: target.client_id,
      op,
      params: params && typeof params === "object" ? params : {},
      issued_at_ms: Date.now(),
    })}\n\n`;
    try {
      target.sendFn(payload);
    } catch (err) {
      clearTimeout(timer);
      pendingUiCmds.delete(cmd_id);
      uiClients.delete(target.client_id);
      resolve({
        ok: false,
        status: 503,
        kind: "screen_action",
        cmd_id,
        error: `ui_client_write_failed: ${err?.message || err}`,
      });
    }
  });
}

export function subscribeMatrixEventsForTests(fn) {
  matrixEventListeners.add(fn);
  return () => matrixEventListeners.delete(fn);
}

export function broadcastMatrixEvent(evt) {
  for (const fn of matrixEventListeners) {
    try { fn(evt); } catch {}
  }
  const payload = `data: ${JSON.stringify(evt)}\n\n`;
  for (const send of matrixSseClients) {
    try { send(payload); } catch { matrixSseClients.delete(send); }
  }
}

// Read the program's HC status, never terminal content or the delivery ledger.
// One non-blocking sample serves all connected viewers. No guesses across hosts.
export function activitySnapshot(rows, members = actors.values()) {
  const statuses = new Map();
  for (const t of Array.isArray(rows) ? rows : []) {
    if (t?.state !== "live" || !["working","idle","done","blocked","error"].includes(t.status)) continue;
    statuses.set(t.address,t.status);
  }
  const seats = [];
  for (const a of members) {
    if (!a.hc_id || a.hc_id.includes("/") || a.receipt === "closed" || !statuses.has(a.hc_id)) continue;
    seats.push({id:a.id, hc_id:a.hc_id, activity:statuses.get(a.hc_id)});
  }
  return seats;
}

let activityTimer = null, readingActivity = false;
let lastActivity = null;
function pollActivity() {
  if (!matrixSseClients.size) {
    clearInterval(activityTimer);
    activityTimer = null;
    lastActivity = null;
    return;
  }
  if (readingActivity) return;
  readingActivity = true;
  execFile("hc", ["ls","--json"], {env:HC_ENV, timeout:2400}, (err, stdout) => {
    readingActivity = false;
    let rows = [];
    if (!err) {
      try { const data = JSON.parse(stdout); rows = data.terminals ?? data; } catch {}
    }
    lastActivity = {type:"activity", seats:activitySnapshot(rows)};
    broadcastMatrixEvent(lastActivity);
  });
}

export function createMatrixSseResponse(req, human = null) {
  let sendFn = null;
  let hb = null;
  let clientId = null;
  try {
    const reqUrl = new URL(req.url);
    const rawCid = reqUrl.searchParams.get("client_id");
    if (rawCid && /^[a-zA-Z0-9._-]{3,64}$/.test(rawCid)) clientId = rawCid;
  } catch {}
  if (!clientId) clientId = `ui_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  const stream = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder();
      sendFn = (txt) => controller.enqueue(enc.encode(txt));
      human?.disconnect?.signal.addEventListener("abort", () => {
        clearInterval(hb);
        matrixSseClients.delete(sendFn);
        if (uiClients.get(clientId)?.sendFn === sendFn) uiClients.delete(clientId);
        try { sendFn('data: {"type":"signed_out"}\n\n'); controller.close(); } catch {}
      }, {once:true, signal:req.signal});
      matrixSseClients.add(sendFn);
      uiClients.set(clientId, {
        client_id: clientId,
        sendFn,
        connected_at: Date.now(),
        last_ack_at: Date.now(),
        last_ui_state: null,
      });
      sendFn(`data: ${JSON.stringify({
        type: "init",
        client_id: clientId,
        viewer: matrixViewer(human),
        actors: listActors(),
        ...listRoomsSummary(),
        messages: threadStore.messages.slice(-50),
      })}\n\n`);
      if (lastActivity) sendFn(`data: ${JSON.stringify(lastActivity)}\n\n`);
      if (!activityTimer && process.env.ARCA_VOID_DISABLE_WATCH !== "1") {
        activityTimer = setInterval(pollActivity, 3000);
        activityTimer.unref();
        pollActivity();
      }
      hb = setInterval(() => {
        try { sendFn(": keepalive\n\n"); } catch { clearInterval(hb); }
      }, 15000);
    },
    cancel() {
      if (hb) clearInterval(hb);
      if (sendFn) matrixSseClients.delete(sendFn);
      const cur = uiClients.get(clientId);
      if (cur && cur.sendFn === sendFn) uiClients.delete(clientId);
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

// Watch web/matrix/ for instant <50ms hot-reload (CSS swaps live without refresh; JS/HTML reloads cleanly while hc terminals stay alive!)
let hmrDebounce = null;
if (process.env.ARCA_VOID_DISABLE_WATCH !== "1") {
  try {
    fs.mkdirSync(MATRIX_DIR, { recursive: true });
    fs.watch(MATRIX_DIR, { recursive: true }, (_event, filename) => {
      if (!filename) return;
      clearTimeout(hmrDebounce);
      hmrDebounce = setTimeout(() => {
        const isCss = filename.endsWith(".css");
        console.error(`[matrix-hmr] changed ${filename} (${isCss ? "css-hot" : "reload"})`);
        broadcastMatrixEvent({ type: "hmr", file: filename, cssOnly: isCss, ts: Date.now() });
      }, 60);
    });
  } catch {}
}

/* -------------------- Live `hc` Terminal Registry & WebSocket PTY Bridge -------------------- */

export function listHcTerminals() {
  try {
    const r = spawnSync("hc", ["ls", "--json"], { env: HC_ENV, encoding: "utf8", timeout: 2500 });
    if (r.status === 0 && r.stdout.trim()) {
      return JSON.parse(r.stdout);
    }
  } catch {}
  return [];
}

export function disconnectActorMcp(rawActorId, { removeEphemeral = true } = {}) {
  const id = canonicalActorId(rawActorId);
  const existing = actors.get(id);
  if (!existing) return { ok: false, status: 404, error: `Unknown actor: ${id}` };
  existing.mcp_connected = false;
  existing.mcp_session_id = null;
  if (removeEphemeral && existing.ephemeral_mcp && !existing.card_folder && !existing.hc_id) {
    actors.delete(id);
    broadcastMatrixEvent({ type: "actor_left", id });
    return { ok: true, id, removed: true };
  }
  existing.status = existing.hc_id ? `detached MCP · ${existing.hc_id}` : "disconnected · left Void";
  existing.pose = "idle";
  const enriched = { ...existing, ttl: computeTtlSnapshot(existing) };
  broadcastMatrixEvent({ type: "actor", actor: enriched });
  return { ok: true, id, removed: false, actor: enriched };
}

export function buildScopedMcpLaunch(kind = "codex", { actorId = null, mcpUrl = `http://127.0.0.1:${MATRIX_PORT}/mcp` } = {}) {
  const scopedUrl = actorId ? `${mcpUrl}?actor=${encodeURIComponent(canonicalActorId(actorId))}` : mcpUrl;
  if (kind === "codex") {
    return {
      harness: "codex",
      mcp_url: scopedUrl,
      global_config_modified: false,
      args: ["codex", "--no-daemon", "-c", `mcp_servers.void.url="${scopedUrl}"`],
    };
  }
  if (kind === "claude") {
    const cfgDir = path.join(os.tmpdir(), "void-session-mcp");
    fs.mkdirSync(cfgDir, { recursive: true, mode: 0o700 });
    const safeId = (actorId || `session-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, "_");
    const cfgPath = path.join(cfgDir, `${safeId}.json`);
    const payload = { mcpServers: { void: { type: "http", url: scopedUrl } } };
    fs.writeFileSync(cfgPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
    return {
      harness: "claude",
      mcp_url: scopedUrl,
      config_path: cfgPath,
      global_config_modified: false,
      args: ["claude", "--mcp-config", cfgPath],
    };
  }
  return {
    harness: kind,
    mcp_url: scopedUrl,
    global_config_modified: false,
    args: [kind],
  };
}

export function spawnHcSquadMember(kind = "terminal", cwd = process.cwd()) {
  let args;
  let label;
  let pet = "codex";
  let color = "#9CC5A1";
  const provisionalId = `${kind}-${Date.now().toString(36).slice(-4)}`;
  let mcpLaunch = null;
  if (kind === "claude") {
    mcpLaunch = buildScopedMcpLaunch("claude", { actorId: provisionalId });
    args = ["run", "--bg", "--", ...mcpLaunch.args];
    label = "Claude Code";
    pet = "claude";
    color = "#E08B67";
  } else if (kind === "agy" || kind === "antigravity") {
    args = ["run", "--bg", "agy"];
    label = "Antigravity";
    pet = "antigravity";
    color = "#6AD2F8";
  } else if (kind === "codex") {
    mcpLaunch = buildScopedMcpLaunch("codex", { actorId: provisionalId });
    args = ["run", "--bg", "--", ...mcpLaunch.args];
    label = "Codex";
    pet = "codex";
    color = "#9CC5A1";
  } else {
    args = ["run", "--bg", "bash", "-l"];
    label = "Terminal";
    pet = "alex";
    color = "#D9B45A";
  }
  const r = spawnSync("hc", args, { cwd, env: HC_ENV, encoding: "utf8", timeout: 5000 });
  const out = `${r.stdout || ""} ${r.stderr || ""}`.trim();
  const match = out.match(/\b(t[a-z0-9]{2,6})\b/);
  const hc_id = match ? match[1] : null;
  if (hc_id && kind !== "terminal") {
    upsertActor({
      id: `${kind}-${hc_id}`,
      name: `${label} (${hc_id})`,
      kind: "agent",
      pet,
      color,
      hc_id,
      task_id: `task-${kind}-${hc_id}`,
      generation: 1,
      purpose: `Ephemeral ${label} squad worker (${hc_id})`,
      started_at: new Date().toISOString(),
      ttl_hours: 24,
      phase: "executar/observar",
      receipt: "ready",
      x: 180 + Math.round((Math.random() - 0.5) * 180),
      y: 120 + Math.round((Math.random() - 0.5) * 140),
      status: `${hc_id} · live`,
      pose: "waving",
    });
  }
  return { ok: r.status === 0, hc_id, output: out, kind, label, mcp_scoped: Boolean(mcpLaunch), mcp_url: mcpLaunch?.mcp_url || null };
}

/**
 * Bun WebSocket handlers for live `hc attach <id>` PTY streaming!
 * Closing the WebSocket sends Ctrl+\ (\x1c) to detach cleanly — the `hc` session NEVER dies!
 */
export const ptyWebsocketHandlers = {
  open(ws) {
    const hcId = ws.data?.hcId;
    const cols = ws.data?.cols || 100;
    const rows = ws.data?.rows || 32;
    if (!hcId || !/^[a-zA-Z0-9._\/-]+$/.test(hcId)) {
      ws.send(`\r\n\x1b[31m[void-pty] invalid hc terminal id: ${hcId}\x1b[0m\r\n`);
      ws.close();
      return;
    }
    try {
      const proc = Bun.spawn(["hc", "attach", hcId], {
        env: { ...HC_ENV, TERM: "xterm-256color", COLORTERM: "truecolor" },
        terminal: {
          cols,
          rows,
          data(_term, chunk) {
            try { ws.send(chunk); } catch {}
          },
        },
      });
      ws.data.proc = proc;
      proc.exited.then((code) => {
        try {
          ws.send(`\r\n\x1b[90m[void-pty] detached from ${hcId} (exit ${code})\x1b[0m\r\n`);
          ws.close();
        } catch {}
      });
    } catch (e) {
      ws.send(`\r\n\x1b[31m[void-pty] failed to attach ${hcId}: ${e?.message || e}\x1b[0m\r\n`);
      ws.close();
    }
  },
  message(ws, msg) {
    const proc = ws.data?.proc;
    if (!proc?.terminal) return;
    if (typeof msg === "string" && msg.startsWith('{"type":"resize"')) {
      try {
        const j = JSON.parse(msg);
        if (j.cols > 10 && j.rows > 4) {
          proc.terminal.resize(Math.min(j.cols, 300), Math.min(j.rows, 120));
          return;
        }
      } catch {}
    }
    proc.terminal.write(msg);
  },
  close(ws) {
    const proc = ws.data?.proc;
    if (!proc) return;
    try {
      // Send Ctrl+\ to detach hc cleanly without killing the live agent!
      proc.terminal?.write("\x1c");
    } catch {}
    setTimeout(() => {
      try { proc.kill(); } catch {}
    }, 150);
  },
};

/* -------------------- Live Bare-Metal Telemetry (/api/metal) -------------------- */

let prevCpuStats = null;
const history = { cpu: [], ram: [], gpu: [] };

function readCpuTimes() {
  const lines = fs.readFileSync("/proc/stat", "utf8").split("\n");
  const out = {};
  for (const line of lines) {
    if (!line.startsWith("cpu")) break;
    const parts = line.trim().split(/\s+/);
    const nums = parts.slice(1).map(Number);
    const idle = (nums[3] || 0) + (nums[4] || 0);
    const total = nums.reduce((a, b) => a + b, 0);
    out[parts[0]] = { idle, total };
  }
  return out;
}

function readFirstNum(p) {
  try { return Number(fs.readFileSync(p, "utf8").trim()); } catch { return null; }
}

function findAmdgpuCard() {
  try {
    for (const c of fs.readdirSync("/sys/class/drm")) {
      if (!/^card\d+$/.test(c)) continue;
      const dev = `/sys/class/drm/${c}/device`;
      if (fs.existsSync(`${dev}/gpu_busy_percent`)) return dev;
    }
  } catch {}
  return null;
}

const AMDGPU_DEV = findAmdgpuCard();

export function sampleMetalTelemetry() {
  const curCpu = readCpuTimes();
  let cpuTotal = 0;
  const threads = [];
  if (prevCpuStats) {
    const dt = Math.max(1, curCpu.cpu.total - prevCpuStats.cpu.total);
    const di = curCpu.cpu.idle - prevCpuStats.cpu.idle;
    cpuTotal = Math.max(0, Math.min(100, Math.round(((dt - di) / dt) * 100)));
    for (let i = 0; i < 64; i++) {
      const k = `cpu${i}`;
      if (!curCpu[k] || !prevCpuStats[k]) break;
      const tdt = Math.max(1, curCpu[k].total - prevCpuStats[k].total);
      const tdi = curCpu[k].idle - prevCpuStats[k].idle;
      threads.push(Math.max(0, Math.min(100, Math.round(((tdt - tdi) / tdt) * 100))));
    }
  } else {
    for (let i = 0; i < 64; i++) {
      if (!curCpu[`cpu${i}`]) break;
      threads.push(0);
    }
  }
  prevCpuStats = curCpu;

  // Memory
  const mem = {};
  for (const l of fs.readFileSync("/proc/meminfo", "utf8").split("\n")) {
    const m = l.match(/^(\w+):\s+(\d+)/);
    if (m) mem[m[1]] = Number(m[2]) * 1024;
  }
  const ramTotalGb = (mem.MemTotal || 0) / 1073741824;
  const ramUsedGb = ((mem.MemTotal || 0) - (mem.MemAvailable || 0)) / 1073741824;
  const ramPct = ramTotalGb > 0 ? Math.round((ramUsedGb / ramTotalGb) * 100) : 0;

  // Load & Uptime
  const load1 = Number(fs.readFileSync("/proc/loadavg", "utf8").split(" ")[0] || 0);
  const uptimeSecs = Number(fs.readFileSync("/proc/uptime", "utf8").split(" ")[0] || 0);

  // GPU (AMD Radeon 890M)
  let gpuBusy = 0, vramUsedGb = 0, vramTotalGb = 0, gttUsedGb = 0, gttTotalGb = 0, gpuTemp = 0, gpuWatts = 0;
  if (AMDGPU_DEV) {
    gpuBusy = readFirstNum(`${AMDGPU_DEV}/gpu_busy_percent`) || 0;
    vramUsedGb = (readFirstNum(`${AMDGPU_DEV}/mem_info_vram_used`) || 0) / 1073741824;
    vramTotalGb = (readFirstNum(`${AMDGPU_DEV}/mem_info_vram_total`) || 0) / 1073741824;
    gttUsedGb = (readFirstNum(`${AMDGPU_DEV}/mem_info_gtt_used`) || 0) / 1073741824;
    gttTotalGb = (readFirstNum(`${AMDGPU_DEV}/mem_info_gtt_total`) || 0) / 1073741824;
    try {
      const hwmons = fs.readdirSync(`${AMDGPU_DEV}/hwmon`);
      if (hwmons[0]) {
        const hw = `${AMDGPU_DEV}/hwmon/${hwmons[0]}`;
        gpuTemp = Math.round((readFirstNum(`${hw}/temp1_input`) || 0) / 1000);
        gpuWatts = Math.round((readFirstNum(`${hw}/power1_average`) || readFirstNum(`${hw}/power1_input`) || 0) / 1000000);
      }
    } catch {}
  }

  // CPU Temp (k10temp)
  let cpuTemp = 0;
  try {
    for (const hw of fs.readdirSync("/sys/class/hwmon")) {
      const name = fs.readFileSync(`/sys/class/hwmon/${hw}/name`, "utf8").trim();
      if (name === "k10temp" || name === "coretemp") {
        cpuTemp = Math.round((readFirstNum(`/sys/class/hwmon/${hw}/temp1_input`) || 0) / 1000);
        break;
      }
    }
  } catch {}

  // PSI
  const readPsi = (f) => {
    try {
      const m = fs.readFileSync(`/proc/pressure/${f}`, "utf8").match(/avg10=([0-9.]+)/);
      return m ? Number(m[1]) : 0;
    } catch { return 0; }
  };

  history.cpu.push(cpuTotal); if (history.cpu.length > 48) history.cpu.shift();
  history.ram.push(ramPct); if (history.ram.length > 48) history.ram.shift();
  history.gpu.push(gpuBusy); if (history.gpu.length > 48) history.gpu.shift();

  return {
    host: "ryzen-hx-470",
    ts: Date.now(),
    cpu: { total: cpuTotal, temp: cpuTemp, load1, threads, history: history.cpu },
    ram: { used_gb: Number(ramUsedGb.toFixed(1)), total_gb: Math.round(ramTotalGb), pct: ramPct, history: history.ram },
    gpu: {
      name: "Radeon 890M",
      busy: gpuBusy,
      temp: gpuTemp,
      watts: gpuWatts,
      vram_used: Number(vramUsedGb.toFixed(2)),
      vram_total: Number(vramTotalGb.toFixed(1)),
      gtt_used: Number(gttUsedGb.toFixed(2)),
      gtt_total: Number(gttTotalGb.toFixed(1)),
      history: history.gpu,
    },
    npu: "XDNA2",
    psi: { cpu: readPsi("cpu"), mem: readPsi("memory"), io: readPsi("io") },
    uptime_hours: Math.floor(uptimeSecs / 3600),
  };
}
/* -------------------- Isolated 3-Future World Simulation Fork (Zero Real Side Effects!) -------------------- */
// Implements the exact World-Simulation decision contract (`world-decision.example.v1`) with
// named per-event deterministic PRNG streams so sibling branches share identical exogenous disturbances!

function namedStreamFloat(seed, streamName) {
  let h = BigInt(seed >>> 0) ^ 0x9e3779b97f4a7c15n;
  for (let i = 0; i < streamName.length; i++) {
    h = (h ^ BigInt(streamName.charCodeAt(i))) * 0xbf58476d1ce4e5b9n;
    h &= 0xffffffffffffffffn;
  }
  h ^= h >> 30n;
  h = (h * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
  h ^= h >> 27n;
  h = (h * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
  h ^= h >> 31n;
  return Number(h & 0xffffffffn) / 0x100000000;
}

export function runThreeFutureFork({
  decision = "interrupt_human",
  stale = true,
  tight = true,
  lookup_reliability = 0.91,
  seed = Math.floor(Date.now() % 100000),
  interrupt_permitted = true,
  dirty_files = 0,
  active_editors = 0,
  ci_green = true,
  station = null,
} = {}) {
  const s = Number(seed) || 42;
  const rel = Math.max(0.05, Math.min(0.99, Number(lookup_reliability) || 0.91));
  const cleanDecision = String(decision || "interrupt_human").trim();
  const dirtyN = Math.max(0, Math.trunc(Number(dirty_files) || 0));
  const editorsN = Math.max(0, Math.trunc(Number(active_editors) || 0));
  const ciOk = ci_green !== false;

  // 1. Prefer the live persistent Rust MMO World Server (`void-kernel serve` on :7788) so every fork streams live in engine logs!
  let rustOut = null;
  if (RUST_KERNEL_URL && process.env.VOID_DISABLE_KERNEL_HTTP !== "1") {
    try {
      const payload = JSON.stringify({
        seed: Math.abs(Math.trunc(s)),
        decision: cleanDecision,
        stale: Boolean(stale),
        tight: Boolean(tight),
        lookup_reliability: rel,
        interrupt_permitted: Boolean(interrupt_permitted),
        dirty_files: dirtyN,
        active_editors: editorsN,
        ci_green: ciOk,
      });
      const r = spawnSync(
        "curl",
        ["-fsS", "--max-time", "0.8", "-X", "POST", `${RUST_KERNEL_URL}/fork`, "-H", "Content-Type: application/json", "-d", payload],
        { encoding: "utf8", timeout: 1200 },
      );
      if (r.status === 0 && r.stdout) rustOut = JSON.parse(r.stdout);
    } catch {}
  }

  // 2. Fall back to standalone Rust `void-kernel` CLI binary when server isn't running
  if (!rustOut && RUST_KERNEL_BIN && fs.existsSync(RUST_KERNEL_BIN)) {
    try {
      const res = spawnSync(
        RUST_KERNEL_BIN,
        [
          "fork",
          "--seed", String(Math.abs(Math.trunc(s))),
          "--decision", cleanDecision,
          "--stale", String(Boolean(stale)),
          "--tight", String(Boolean(tight)),
          "--reliability", String(rel),
          "--interrupt-permitted", String(Boolean(interrupt_permitted)),
          "--dirty-files", String(dirtyN),
          "--active-editors", String(editorsN),
          "--ci-green", String(ciOk),
        ],
        { encoding: "utf8", timeout: 2500 },
      );
      if (res.status === 0 && res.stdout) rustOut = JSON.parse(res.stdout);
    } catch {}
  }

  if (rustOut) {
    return {
      ok: true,
      engine: "rust:void-kernel",
      decision: cleanDecision,
      station,
      workspace_context: { dirty_files: dirtyN, active_editors: editorsN, ci_green: ciOk },
      office: "More Green, Less Screen",
      seed: rustOut.root_seed,
      provenance: "isolated_sandbox_zero_real_effects",
      order_invariant_check: Boolean(rustOut.order_invariant_verified),
      observation: {
        stale: Boolean(stale),
        tight: Boolean(tight),
        lookup_reliability: rel,
      },
      best_action: rustOut.recommended_action,
      branches: (rustOut.branches || []).map((b, idx) => ({
        format: b.schema,
        root: `root-${rustOut.root_seed}`,
        branch: b.branch_id || `alt-${idx}`,
        action: b.action,
        label: b.label,
        blocked_actions: b.blocked_actions || {},
        effect: { mode: "isolated", status: "simulated", live_effects_enabled: b.live_effects_enabled },
        outcome: {
          deadline_hit: b.outcome?.deadline_hit ? 1 : 0,
          interruptions: b.outcome?.human_interrupted ? 1 : 0,
          checks: b.outcome?.inspected ? 1 : 0,
          human_minutes: b.outcome?.human_interrupted ? 4.5 : 0,
          loss: Number((b.outcome?.loss ?? 0).toFixed(2)),
          note: b.outcome?.summary || "",
        },
      })),
    };
  }

  // Pure-JS deterministic fallback if Rust void-kernel hasn't been built yet
  const blocked = namedStreamFloat(s, "exogenous:blocked") < (stale ? 0.58 : 0.14);
  const slow = namedStreamFloat(s, "exogenous:slow") < (tight ? 0.46 : 0.18);
  const lookupWorks = namedStreamFloat(s, "adapter:lookup_ok") < rel;
  const humanFast = namedStreamFloat(s, "human:responds") < 0.985;

  const evalBranch = (action, idx) => {
    let deadline_hit = 0;
    let interruptions = 0;
    let checks = 0;
    let human_minutes = 0;
    let note = "";

    if (action === "wait") {
      deadline_hit = (!blocked && !slow) ? 1 : 0;
      note = deadline_hit ? "Quiet worker finished on time · zero interruption" : (blocked ? "Hidden blocker missed deadline silently" : "Slow run missed tight deadline");
    } else if (action === "inspect") {
      checks = 1;
      if (!blocked && !slow) {
        deadline_hit = 1;
        note = "Scoped read confirmed healthy · human untouched";
      } else if (blocked && lookupWorks && !tight) {
        deadline_hit = 1;
        note = "Scoped read surfaced failed check & triggered auto-retry";
      } else if (blocked && lookupWorks && tight) {
        deadline_hit = 0;
        note = "Blocker found via lookup, too late for tight deadline alone";
      } else {
        deadline_hit = (!blocked && !slow) ? 1 : 0;
        note = "Lookup returned ambiguous/timeout — uncertain receipt";
      }
    } else if (action === "interrupt") {
      interruptions = 1;
      human_minutes = 4.5;
      deadline_hit = humanFast ? 1 : 0;
      note = deadline_hit ? "Human unblocked job before deadline (cost: attention)" : "Human unavailable before cutoff";
    }

    // Standard World-Simulation utility loss: 8 miss + 2 interruption + 0.25 check
    const loss = Number(((1 - deadline_hit) * 8 + interruptions * 2 + checks * 0.25).toFixed(2));
    return {
      format: "world-decision.example.v1",
      root: `root-${s}`,
      branch: `alt-${idx}`,
      action,
      effect: { mode: "isolated", status: "simulated" },
      outcome: {
        deadline_hit,
        interruptions,
        checks,
        human_minutes,
        loss,
        note,
      },
    };
  };

  // Run forward [A,B,C] AND reversed [C,B,A] to prove exact order-invariance live!
  const forward = ["wait", "inspect", "interrupt"].map((a, i) => evalBranch(a, i));
  const reversed = ["interrupt", "inspect", "wait"].map((a) => evalBranch(a, a === "wait" ? 0 : a === "inspect" ? 1 : 2)).reverse();
  const order_invariant = JSON.stringify(forward) === JSON.stringify(reversed);

  const best = [...forward].sort((a, b) => a.outcome.loss - b.outcome.loss)[0];

  return {
    ok: true,
    office: "More Green, Less Screen",
    seed: s,
    provenance: "isolated_sandbox_zero_real_effects",
    order_invariant_check: order_invariant,
    observation: {
      stale: Boolean(stale),
      tight: Boolean(tight),
      lookup_reliability: rel,
    },
    best_action: best.action,
    branches: forward,
  };
}

// Warm up initial CPU delta
sampleMetalTelemetry();
