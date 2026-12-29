/**
 * Void Spatial Gateway Backend
 * - Canonical deduplicated Metaverse Actors loaded from ~/.agents/beings/<id>/card.json
 * - Slack-style Rooms + Proximity Threads + Reliable Delivery + Native Harness Ping-Back
 * - Automagik ID Agent Identity Pairing integration
 * - Bun 1.4+ Native PTY WebSocket Bridge (`hc attach <id>`) — Matrix HMR never kills terminals!
 * - <50ms Live HMR Watcher on web/matrix/
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { workOf } from "./at-work.mjs";
import { loadAgentIdentities, listAuthenticatedHumans } from "./auth.mjs";
import { viewFor } from "./guest-view.mjs";
import { isOwner, isVisitor, manages } from "./roles.mjs";
import { callsIn } from "../web/app/src/called.ts";

const HOME = process.env.HOME || os.homedir() || "/tmp";
const LOCAL_HOST = os.hostname() || "localhost";
const DEFAULT_OWNER_ID = (process.env.VOID_OWNER_ID || "owner").trim().toLowerCase();
export const HC_ENV = {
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
  if (process.env.VOID_EMPTY === "1") return;
  const paired = loadAgentIdentities();
  // Load every portable Being from ~/.agents/beings/*/card.json!
  const diskBeings = loadBeingsFromDisk();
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
      task_id: runtime.task_id || null,
      owner: runtime.owner || DEFAULT_OWNER_ID,
      automagik_sub: paired[id]?.automagik_sub || card.automagik_sub || null,
      paired: Boolean(paired[id]?.automagik_sub || paired[id]?.paired_via || card.automagik_sub),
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
      cur.paired = Boolean(cur.paired || cur.automagik_sub || rec.automagik_sub || rec.paired_via);
      if (rec.hc_id) cur.hc_id = rec.hc_id;
    } else if (process.env.VOID_EMPTY !== "1") {
      actors.set(id, {
        id,
        name: rec.name || id,
        kind: "agent",
        pet: rec.pet || "codex",
        color: rec.color || "#9CC5A1",
        hc_id: rec.hc_id || null,
        harness: "paired-agent",
        automagik_sub: rec.automagik_sub || null,
        paired: Boolean(rec.automagik_sub || rec.paired_via),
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
    const actor = actors.get(id) || {
      id, kind:"human", pet:h.pet, color:h.color,
      purpose: h.role === "visitor" ? "Visiting from another space" : h.role === "admin" ? "Admin of this Void" : "Ship Captain · Alex Copilot", hc_id:null, paired:true,
      x:0, y:0, target_x:0, target_y:0, pose:"idle",
      speech:null, speech_at:0, room:"void",
    };
    actor.name = h.name;
    actor.role = h.role;
    actor.color = h.color;
    actor.here = isHere(id);
    if (!actor.here) actor.view = null; // where they were is not where they will be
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

/* -------------------- People: who has Void open in front of them, and where on the canvas they are -------------------- */

const QUIET_MS = 50_000; // a page that shows somebody else says every 20 s that it is still there (web/matrix/together.js)
const pages = new Map(); // the send function of an open page -> { client_id, who, away, heard_at, place }
const isHere = (id) => [...pages.values()].some((page) => page.who === id && !page.away);

/** A page came, went, or is looked at again: everybody hears it when that brings a person or takes one away. */
function changePages(id, change) {
  const was = isHere(id);
  change();
  if (isHere(id) !== was) refreshHumanPresence();
  if (was || !isHere(id)) return;
  const waited = threadStore.messages.filter((m) => m.away?.includes(id)); // now they can read who called them
  for (const m of waited) { m.away = m.away.filter((one) => one !== id); emitDeliveryEvent(m); }
  if (waited.length) saveThreadsStore();
}
function pageOpens(send, client_id) {
  // Whoever was alone until now had nobody to tell that they are there.
  for (const page of pages.values()) page.heard_at = Date.now();
  changePages(send.viewer, () => pages.set(send, { client_id, who: send.viewer, away: false, heard_at: Date.now(), place: null }));
}
function pageCloses(send) {
  matrixSseClients.delete(send);
  if (pages.has(send)) changePages(send.viewer, () => pages.delete(send));
}

/** A lid that was closed or a network that is gone tells nobody. */
export function dropQuietPages(now = Date.now()) {
  if (new Set([...pages.values()].filter((page) => !page.away).map((page) => page.who)).size < 2) return;
  for (const page of pages.values()) if (!page.away && now - page.heard_at > QUIET_MS) changePages(page.who, () => { page.away = true; });
}
setInterval(dropQuietPages, 10_000).unref();

/**
 * One of a person's pages says where they are: what they point at, or the middle of what they look at. `view` is that
 * middle and how much of the canvas is around it, for who follows them. `away`: nobody looks at this page now. `writes`:
 * they write in the Void chat, and nothing of what. `t`: when that was, by the clock of their page. The others hear it by the clock here, so
 * that they can draw an even way, however unevenly the news came.
 */
export function walkAs(human, { client_id, x, y, pose, view, t, away = false, writes = false } = {}) {
  const id = canonicalActorId(human.id), page = [...pages.values()].find((p) => p.client_id === client_id && p.who === id);
  if (!page) return { ok: false, status: 409, error: "no_such_page" };
  if (away) {
    changePages(id, () => { page.away = true; });
    return { ok: true };
  }
  if (writes) {
    page.heard_at = Date.now();
    tellOthers(id, { type: "writes", id });
    return { ok: true };
  }
  const place = [x, y, view?.x, view?.y, view?.w];
  if (!place.every((n) => Number.isFinite(n) && Math.abs(n) < 1e6) || view.w <= 0) return { ok: false, status: 400, error: "bad_place" };
  const said = JSON.stringify([...place, pose]), moved = page.away || said !== page.place;
  page.place = said;
  page.heard_at = Date.now();
  changePages(id, () => { page.away = false; });
  if (!moved) return { ok: true };
  const now = { x, y, pose: pose === "point" ? "point" : "look", view: { x: view.x, y: view.y, w: view.w } }, actor = actors.get(id), was = actor.view && { x: actor.x, y: actor.y, pose: actor.pose, view: actor.view };
  Object.assign(actor, now, { target_x: x, target_y: y });
  tellOthers(id, { type: "walk", id, t: byOurs(page, t), ...changed(was, now) }); // whoever came since has the rest from their first news
  return { ok: true };
}
/** When it was by the clock here. The news that came fastest says how far that is from the page's; a clock wanders, so what it says counts a little less each second. */
function byOurs(page, t) {
  const now = performance.now();
  if (!Number.isFinite(t)) return Math.round(now);
  const apart = now - t, was = page.clock && page.clock.apart + (now - page.clock.at) / 1000;
  page.clock = { at: now, apart: page.clock && Math.abs(apart - was) < 2000 ? Math.min(apart, was) : apart };
  return Math.round(t + page.clock.apart);
}
/** Of `now` only what is not as it `was`. Without a `was`, all of it. */
function changed(was, now) {
  if (!was) return now;
  const view = Object.fromEntries(Object.entries(now.view).filter(([k, v]) => was.view[k] !== v));
  return { ...Object.fromEntries(["x", "y", "pose"].filter((k) => was[k] !== now[k]).map((k) => [k, now[k]])), ...(Object.keys(view).length && { view }) };
}
/** The same on a line that stays open: the first word is all of it, the next ones only what changed. False: say all of it again. */
export function walkLine(human, client_id) {
  let last = null;
  return (text) => {
    let word;
    try { word = JSON.parse(text); } catch { return false; }
    if (!word || typeof word !== "object") return false;
    const now = word.away ? { away: true } : last && !last.away ? { ...last, t: undefined, ...word, view: { ...last.view, ...word.view } } : word;
    last = walkAs(human, { ...now, client_id }).ok ? now : null;
    return last !== null;
  };
}
function tellOthers(id, evt) {
  const line = `data: ${JSON.stringify(evt)}\n\n`;
  for (const send of matrixSseClients) if (send.viewer !== id) try { send(line); } catch { pageCloses(send); }
}

const ACTOR_CRUISE_SPEED_PX_PER_SEC = 220;

export const ROOM_ANCHORS = {
  void: { x: 0, y: 0, room: "void", label: "#commons (The Garden)" },
  commons: { x: 0, y: 0, room: "void", label: "#commons (The Garden)" },
  garden: { x: 0, y: 0, room: "void", label: "#commons (The Garden)" },
  "world-sim": { x: 260, y: -140, room: "world-sim", label: "#world-sim" },
  "arca-os": { x: -280, y: -120, room: "arca-os", label: "#arca-os" },
  "metal-river": { x: 240, y: 180, room: "metal-river", label: "#metal-river" },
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
  return { ...actor };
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
  if (patch.role !== undefined) existing.role = patch.role;
  if (patch.harness !== undefined) existing.harness = patch.harness;
  if (patch.endpoint !== undefined) existing.endpoint = patch.endpoint;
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
  if (patch.leads !== undefined) existing.leads = Boolean(patch.leads);
  if (patch.ephemeral_mcp !== undefined) existing.ephemeral_mcp = Boolean(patch.ephemeral_mcp);
  if (patch.paired !== undefined) existing.paired = Boolean(patch.paired);
  if (patch.automagik_sub) { existing.automagik_sub = patch.automagik_sub; existing.paired = true; }
  if (typeof patch.x === "number") { existing.target_x = patch.x; if (patch.teleport) existing.x = patch.x; }
  if (typeof patch.y === "number") { existing.target_y = patch.y; if (patch.teleport) existing.y = patch.y; }
  integrateActorPose(existing, now);
  if (patch.pose) existing.pose = patch.pose;
  if (patch.status) existing.status = patch.status;
  if (patch.say) { existing.speech = String(patch.say).slice(0, 180); existing.speech_at = now; }
  if (patch.room) existing.room = patch.room;
  actors.set(id, existing);
  const enriched = { ...existing };
  broadcastMatrixEvent({ type: "actor", actor: enriched });
  return enriched;
}

export function listActors() {
  syncPairedIdentitiesIntoActors();
  const now = Date.now();
  return Array.from(actors.values()).map((a) => {
    integrateActorPose(a, now);
    return { ...a };
  });
}

export function reloadBeingsFromDisk() {
  seedDefaultActors();
  const list = listActors();
  for (const a of list) broadcastMatrixEvent({ type: "actor", actor: a });
  return { ok: true, count: list.length, actors: list };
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
      messages: [],
      active_conversation: null,
    };
  }
}

const threadStore = loadThreadsStore();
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
    ...(msg.away ? { away: msg.away } : {}), // called with @, and not here since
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
  return `[Void · room:${safeRoom} · thread:${safeThread} · id:${safeId} · from:${safeFrom}]: ${safeText} | Reply ONCE to this thread with reply_to=${safeId} via MCP void_chat(action="send", room="${safeRoom}", thread="${safeThread}", reply_to="${safeId}", sender_id="${safeAgent}", text="...") or HTTP POST http://127.0.0.1:${MATRIX_PORT}/api/matrix/say with JSON keys {room, thread, sender_id, reply_to, text}.`;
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
  const {id, name, email, username, picture, role, joinedAt, may} = human;
  return {id:canonicalActorId(id), name, email, username, picture, role, joinedAt, authenticated:true, ...(role === "visitor" && {may})};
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

/** Overseers (overseers.mjs) have their own way in. Nobody else speaks under their names, whatever they call themselves. */
let isOverseer = () => false;
export function setOverseers(test) { isOverseer = test; }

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
  aside = null, // true: words of a copilot for its own person, which nobody said to the room
  not_typed_to = null, // an agent that hears of it in another way, so nothing is typed into its terminal
  overseer = false, // only overseers.mjs says so, for the one whose pass it checked
  visitor = false, // somebody from another space: everybody reads their words, and they reach no agent
} = {}) {
  const clean = String(text || "").trim();
  if (!clean) return { ok: false, status: 400, error: "empty message" };

  const fromId = canonicalActorId(sender_id);
  if (!overseer && isOverseer(fromId)) return { ok: false, status: 403, error: "name_of_an_overseer" };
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
  const mentionMatches = visitor ? [] : [...clean.matchAll(/@([a-zA-Z0-9_-]+)/g)].map((m) => canonicalActorId(m[1]));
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

  // Nothing is typed into an overseer's terminal: a dialog there would take the words for its answer. They wait (overseers.mjs).
  for (const a of pingTargets.splice(0)) if (!isOverseer(a.id) && a.id !== not_typed_to) pingTargets.push(a);

  if (!assisted) {
    fromActor.speech = clean.slice(0, 140);
    fromActor.speech_at = Date.now();
  }
  if (fromActor.kind === "agent") {
    fromActor.pose = "waving";
    fromActor.status = `replied · ${fromActor.hc_id || "live"}`;
  }

  const people = [...actors.values()].filter((a) => a.kind === "human").map(({ id, name }) => ({ id, names: [id, name] }));
  const away = finalThread.startsWith("room:") ? callsIn(clean, people).flatMap((c) => c.who.map((w) => w.id)).filter((id, i, all) => id !== fromId && !isHere(id) && all.indexOf(id) === i) : [];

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
    ...(aside === null ? {} : { aside }),
    ...(visitor && { visitor: true }),
    ...(away.length && { away }),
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
        broadcastMatrixEvent({ type: "actor", actor: { ...agent } });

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

/** How far words got that Void does not send itself. */
export function setDelivery(id, delivery) {
  const msg = threadStore.messages.find((m) => m.id === id);
  if (!msg) return;
  msg.delivery = delivery;
  saveThreadsStore();
  emitDeliveryEvent(msg);
}

export function clearActiveConversation() {
  threadStore.active_conversation = null;
  broadcastMatrixEvent({ type: "unfocus", active_conversation: null });
  return { ok: true };
}

/* -------------------- SSE Matrix Event Bus + Live <50ms HMR -------------------- */

const matrixSseClients = new Set();
const matrixEventListeners = new Set();
const uiClients = new Map();
const pendingUiCmds = new Map();

export const UI_OPS = [
  "read_ui_state",
  "toggle_25d",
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

  // What stands in the field for an overseer counts as the owner's own words once it is sent, so no agent puts any there.
  const whose = [params?.actor_id, ...String(params?.thread ?? "").split(":")].filter(Boolean).map(canonicalActorId);
  if (op === "set_draft" && (!whose.length || whose.some((id) => isOverseer(id)))) {
    return Promise.resolve({ ok: false, status: 403, kind: "screen_action", error: "say_who, and not an overseer: only the owner writes to one" });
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

export function subscribeMatrixEvents(fn) {
  matrixEventListeners.add(fn);
  return () => matrixEventListeners.delete(fn);
}

/** Whether anybody has Void open. */
export const isWatched = () => matrixSseClients.size > 0;
/** Whether somebody of this Void does: a visitor's page is not asked what it drew, nor believed. */
export const isAtHome = () => [...matrixSseClients].some((send) => !isVisitor(send.human));
/** Which pages those are, by the name each gave itself. */
export const homePages = () => [...matrixSseClients].filter((send) => !isVisitor(send.human)).map((send) => send.client);

/** `others` is what pages of people who do not manage this Void get instead of `evt`, as each may have it; null: nothing. */
export function broadcastMatrixEvent(evt, others = evt) {
  for (const fn of matrixEventListeners) {
    try { fn(evt); } catch {}
  }
  const payload = `data: ${JSON.stringify(evt)}\n\n`;
  for (const send of matrixSseClients) {
    const theirs = viewFor(send.human, send.viewer, evt, others);
    if (!theirs) continue;
    try { send(theirs === evt ? payload : `data: ${JSON.stringify(theirs)}\n\n`); } catch { matrixSseClients.delete(send); }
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
      sendFn.human = human;
      sendFn.client = clientId;
      sendFn.viewer = human && canonicalActorId(human.id);
      human?.disconnect?.signal.addEventListener("abort", () => {
        clearInterval(hb);
        pageCloses(sendFn);
        if (uiClients.get(clientId)?.sendFn === sendFn) uiClients.delete(clientId);
        try { sendFn('data: {"type":"signed_out"}\n\n'); controller.close(); } catch {}
      }, {once:true, signal:req.signal});
      if (sendFn.viewer) pageOpens(sendFn, clientId);
      matrixSseClients.add(sendFn);
      // An agent looks at and moves the owner's page, never another person's.
      if (!human || isOwner(human)) uiClients.set(clientId, {
        client_id: clientId,
        sendFn,
        connected_at: Date.now(),
        last_ack_at: Date.now(),
        last_ui_state: null,
      });
      const init = {
        type: "init",
        client_id: clientId,
        viewer: matrixViewer(human),
        actors: listActors(),
        ...listRoomsSummary(),
        messages: threadStore.messages.slice(-50),
      };
      sendFn(`data: ${JSON.stringify(viewFor(human, sendFn.viewer, init))}\n\n`);
      if (lastActivity && manages(human)) sendFn(`data: ${JSON.stringify(lastActivity)}\n\n`);
      if (!activityTimer && process.env.ARCA_VOID_DISABLE_WATCH !== "1") {
        activityTimer = setInterval(pollActivity, 3000);
        activityTimer.unref();
        pollActivity();
      }
      hb = setInterval(() => {
        try { sendFn("event: beat\ndata: 1\n\n"); /* a page hears it, and so knows a dead line from a quiet one */ } catch { clearInterval(hb); }
      }, 15000);
    },
    cancel() {
      if (hb) clearInterval(hb);
      if (sendFn) pageCloses(sendFn);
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

/** The running terminals in `hc ls` rows, as [{ id, label }] and nothing else about them. */
export function runningHcTerminals(data, but = []) {
  const rows = data?.terminals ?? data;
  const out = [];
  for (const t of Array.isArray(rows) ? rows : []) {
    const id = String(t?.address || t?.id || "");
    // An id is handed to `hc attach`, so it must never read as an option.
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._\/-]*$/.test(id) || (t.state && t.state !== "live") || [t.address, t.id, t.name].some((n) => but.includes(n))) continue;
    const label = [t.label, t.labels?.purpose, t.name, t.agent].find((v) => typeof v === "string" && v.trim());
    out.push({ id, label: label ? label.replace(/\s+/g, " ").trim() : id, folder: path.basename(String(t.cwd || "")) });
  }
  // Several can be called "bash": then the folder each is in tells them apart.
  const many = (label) => out.filter((t) => t.label === label).length > 1;
  return out.map(({ id, label, folder }) => ({ id, label: folder && many(label) ? `${label} · ${folder}` : label }));
}

/** For Void's own reading, never for a page: each running terminal's address, name, place and whether it is at work. `waits(address)`: what is known of a listening there (at-work.mjs). */
export function hcTerminalStates(data, waits = () => null) {
  const rows = data?.terminals ?? data;
  return (Array.isArray(rows) ? rows : []).filter((t) => !t?.state || t.state === "live").map((t) => {
    const id = String(t?.address || t?.id || "");
    const title = [t?.name, t?.labels?.purpose, t?.label, t?.where].find((v) => typeof v === "string" && v.trim()) || id;
    const said = t?.status?.state ?? t?.status, work = workOf(t, waits(id)), stands = work && work !== "working" ? work : ["blocked", "error"].includes(said) ? said : null;
    // While it says "working" after its turn, or does not say whether it is in one, `status_ms` is when it began to work.
    const since = !work || work === "working" || said !== "working" ? t.status_ms : work === "unsaid" ? null : t.over_ms;
    return { id, title, state: work === "working" ? work : said === "done" || work === "listens" || work === "background" ? "done" : "idle", ...(stands && { stands }), ...(since && { since }), where: String(t?.where || ""), project: path.basename(String(t?.cwd || "")) };
  }).filter((t) => t.id);
}

/** As readRunningHcTerminals, with those states. */
export function readHcTerminalStates(waits) {
  return new Promise((resolve) => {
    execFile("hc", ["ls", "--json"], { env: HC_ENV, timeout: 2500, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      try { resolve(err ? null : hcTerminalStates(JSON.parse(stdout), waits)); } catch { resolve(null); }
    });
  });
}

/** What `hc` knows: which computers answer, and each live terminal's own status. Null when it says nothing. */
export function readHcNow() {
  return new Promise((resolve) => {
    execFile("hc", ["ls", "--json"], { env: HC_ENV, timeout: 2500, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      try {
        const { machines = [], terminals } = err ? {} : JSON.parse(stdout);
        resolve(terminals ? { machines: Object.fromEntries(machines.map((m) => [m.name, m.state])), terminals: Object.fromEntries(terminals.filter((t) => !t.state || t.state === "live").map((t) => [t.address, t.status ?? "idle"])) } : null);
      } catch { resolve(null); }
    });
  });
}

/** The same, asked of `hc` now, without those called one of `but`. Null when `hc` does not answer, which is not the same as nothing running. */
export function readRunningHcTerminals(but = []) {
  return new Promise((resolve) => {
    execFile("hc", ["ls", "--json"], { env: HC_ENV, timeout: 2500 }, (err, stdout) => {
      try { resolve(err ? null : runningHcTerminals(JSON.parse(stdout), but)); } catch { resolve(null); }
    });
  });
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
  const enriched = { ...existing };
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
      // Signing out ends the view of the terminal, never the program in it.
      const { signedOut } = ws.data;
      if (signedOut?.aborted) ws.close();
      else signedOut?.addEventListener("abort", () => ws.close(), { once: true });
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

