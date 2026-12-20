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
  finishOidcCallback,
  getHumanByCookie,
  listAuthenticatedHumans,
  renderJoinHtml,
  getProtectedResourceMetadata,
  startAgentDevicePairing,
  pollAgentDevicePairing,
  verifyAgentBearerToken,
  listPairedAgents,
} from "./auth.mjs";
import {
  canonicalActorId,
  browserAttribution,
  syncTaskProgress,
  loadBeingsFromDisk,
  upsertActor,
  listActors,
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
  customizeActor,
  closeActorRuntime,
  reloadBeingsFromDisk,
  getDailyReports,
  UI_OPS,
  dispatchUiCommand,
  ackUiCommand,
  listConnectedUiClients,
} from "./matrix-backend.mjs";
import {
  PET_ENGINE_DIR,
  getUnifiedPetCatalog,
  resolvePetAssetFile,
} from "./pets-sow.mjs";

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const HOME = process.env.HOME || "/tmp";
const DEFAULT_OWNER_ID = (process.env.VOID_OWNER_ID || "owner").trim().toLowerCase();
const DEFAULT_OWNER_NAME = process.env.VOID_OWNER_NAME || "Owner";
const SOCK_PATH = process.env.VOID_SOCK || process.env.ARCA_VOID_SOCK || "/tmp/void.sock";
const HOST = process.env.VOID_HOST || process.env.ARCA_VOID_MCP_HOST || "0.0.0.0";
const PORT = Number(process.env.VOID_PORT || process.env.ARCA_VOID_MCP_PORT || 7777);
const HTTPS_PORT = Number(process.env.VOID_HTTPS_PORT || process.env.ARCA_VOID_HTTPS_PORT || 7743);
const STATE_DIR = process.env.VOID_STATE_DIR || process.env.ARCA_VOID_STATE_DIR || path.join(HOME, ".local/state/void");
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
  try { fs.writeFileSync(TASKS_FILE, JSON.stringify(chatTasks, null, 2)); syncTaskProgress(chatTasks); } catch {}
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
  const people = [
    { id: `human-${DEFAULT_OWNER_ID}`, name: DEFAULT_OWNER_NAME, kind: "human", color: "#9CC5A1", role: "owner", auth: "local-host" },
  ];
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

/* -------------------- Window Screenshot -------------------- */

function findVoidWindowRect() {
  const r = spawnSync("i3-msg", ["-t", "get_tree"], {
    env: { ...process.env, DISPLAY: process.env.DISPLAY || ":0", WAYLAND_DISPLAY: "" },
    encoding: "utf8",
  });
  if (r.status !== 0) return null;
  const tree = JSON.parse(r.stdout);
  function walk(node) {
    const cls = node?.window_properties?.class || "";
    const name = node?.name || "";
    if (cls.toLowerCase().includes("void") || name === "Void" || name === "Arca Void") return node.rect;
    for (const c of [...(node.nodes || []), ...(node.floating_nodes || [])]) {
      const hit = walk(c);
      if (hit) return hit;
    }
    return null;
  }
  return walk(tree);
}

async function captureVoidScreenshot(outPath) {
  const t0 = performance.now();
  const target = outPath || `/tmp/void-shot-${Date.now()}.png`;
  const rect = findVoidWindowRect();
  if (!rect) throw new Error("Void window not found on DISPLAY=:0");
  const env = { ...process.env, DISPLAY: process.env.DISPLAY || ":0" };
  delete env.WAYLAND_DISPLAY;
  const ff = spawnSync(
    "ffmpeg",
    ["-y", "-loglevel", "error", "-f", "x11grab", "-video_size", `${rect.width}x${rect.height}`, "-i", `${env.DISPLAY}+${rect.x},${rect.y}`, "-frames:v", "1", target],
    { env, encoding: "utf8" }
  );
  if (ff.status !== 0) throw new Error(`ffmpeg capture failed: ${ff.stderr || ff.stdout}`);
  const st = await rpcVoid({ cmd: "state" });
  const ms = Number((performance.now() - t0).toFixed(2));
  recordTelemetry({ op: "screenshot", ms, ok: true, size: `${rect.width}x${rect.height}` });
  return { ok: true, path: target, window: [rect.x, rect.y, rect.width, rect.height], spatial: st.spatial, perf: { screenshot_ms: ms, rpc_ms: st._rpc_ms } };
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

function sessionActor(sid) {
  const s = sid ? sessions.get(sid) : null;
  if (s) return s;
  return { agentId: "agy-doctor", name: "Antigravity", pet: "antigravity", color: "#6AD2F8", kind: "agent" };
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
    say: wrap("chat_send", (text, channel = "void", from = null) =>
      postChatMessage({
        channel,
        sender_id: from?.id || actor.agentId,
        sender_name: from?.name || actor.name,
        sender_kind: from?.kind || actor.kind,
        color: from?.color || actor.color,
        text,
      })
    ),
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

/* -------------------- MCP Tools & Resources -------------------- */

const TOOLS = [
  {
    name: "void_run",
    description: "Execute async JS in-process against live Arca Void (Code Mode). Available SDK: `v` (sheets, MMO pets, Void Messenger chat/tasks, Automagik ID invites, human presence, screenshots, decision model). Always returns live `spatial` (including `human` cursor/hover/typing & `agents` nearby/vel/arrived) + `perf`.",
    inputSchema: {
      type: "object",
      properties: {
        code: { type: "string" },
        args: { type: "object" },
      },
      required: ["code"],
    },
  },
  {
    name: "void_state",
    description: "Get live spatial & presence snapshot (human cursor/hover/typing, all MMO agents with vel/arrived/nearby, sheets, free_slots).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "void_scene",
    description: "Create or hot-swap a declarative GPU sheet (SceneNode tree) in <15ms.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "integer" }, title: { type: "string" }, meta: { type: "string" }, x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" }, scene: { type: "object" } },
      required: ["scene"],
    },
  },
  {
    name: "void_chat",
    description: "Arca Void Matrix multi-room & proximity-thread chat, avatar movement, and Automagik ID RFC 8628 pairing. Supports explicit single-reply delivery tracking via reply_to=<parent_msg_id>.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["send", "read", "rooms", "walk", "pair", "task_add", "task_done"],
          description: "Default: 'send' if text is provided, else 'read'.",
        },
        room: { type: "string", description: "Room ID (e.g. 'void', 'world-sim', 'arca-os', 'metal-river')." },
        channel: { type: "string", description: "Legacy alias for room." },
        thread: { type: "string", description: "Thread ID (e.g. 'dm:alex:owner' or 'room:world-sim')." },
        reply_to: { type: "string", description: "Parent human message ID to reply to once in the exact parent room/thread (idempotent per sender)." },
        sender_id: { type: "string", description: "Canonical actor ID (e.g. 'antigravity', 'alex', 'codex', 'claude')." },
        text: { type: "string", description: "Message text (supports @mentions)." },
        move_to: { type: "string", description: "Optional target actor ID to walk beside when sending." },
        reply_timeout_ms: { type: "integer", description: "Optional timeout in ms for directed human message delivery tracking." },
        limit: { type: "integer", description: "Max messages to return for action='read' (max 100)." },
        x: { type: "number", description: "Target X world coordinate for action='walk'." },
        y: { type: "number", description: "Target Y world coordinate for action='walk'." },
        pose: { type: "string", description: "Avatar pose for action='walk' (e.g. 'idle', 'waving', 'working')." },
        status: { type: "string", description: "Avatar status line for action='walk'." },
        pairing_id: { type: "string", description: "Pending pairing_id to poll for action='pair'." },
        name: { type: "string", description: "Display name for action='pair'." },
        pet: { type: "string", description: "Codex v2 pet sprite for action='pair'." },
        hc_id: { type: "string", description: "Local hc terminal ID for action='pair'." },
        task_title: { type: "string" },
        assignee: { type: "string" },
        task_id: { type: "string" },
      },
    },
  },
  {
    name: "void_invite",
    description: "Automagik ID invitation & people gate: mint signed expiring join links for humans to enter Void with their Automagik ID + pet avatar, list active invites, or revoke.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["create", "list", "revoke", "people"], description: "Default: create." },
        role: { type: "string", enum: ["observer", "collaborator", "operator"] },
        label: { type: "string" },
        ttl_secs: { type: "integer" },
        single_use: { type: "boolean" },
        invite_id: { type: "string" },
      },
    },
  },
  {
    name: "void_screenshot",
    description: "Capture live Void window PNG + inline spatial & presence state + perf.",
    inputSchema: { type: "object", properties: { path: { type: "string" } } },
  },
  {
    name: "void_decide",
    description: "Call native embedded fast decision model with live Void spatial & human presence context.",
    inputSchema: {
      type: "object",
      properties: { prompt: { type: "string" }, context: { type: "object" }, schema: { type: "object" } },
      required: ["prompt"],
    },
  },
  {
    name: "void_term",
    description: "Send input and/or read live terminal output from any terminal sheet inside Void.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "integer" }, send: { type: "string" }, read_lines: { type: "integer" }, wait_ms: { type: "integer" } },
      required: ["id"],
    },
  },
  {
    name: "void_ui",
    description: "AVS-01 Screen / Viewport action & inspection channel for connected Matrix UI tabs (strictly separated from server API reads). Returns live ui_state + apply_ms/paint_ms/total_ms latency telemetry.",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["read_ui_state", "toggle_metal", "toggle_fork", "frame_office", "open_dm", "close_dm", "set_draft", "read_draft", "list_clients"],
          description: "Screen operation to execute in the live Matrix browser tab.",
        },
        params: {
          type: "object",
          description: "Op params: toggle_metal({visible?}), frame_office({office}), open_dm({actor_id}), set_draft({actor_id?, room?, text, open_dm?}), read_draft({actor_id?, room?}).",
        },
        client_id: { type: "string", description: "Optional specific Matrix browser client_id." },
        timeout_ms: { type: "integer", description: "Ack timeout in ms (default 4000)." },
      },
      required: ["op"],
    },
  },
  {
    name: "void_telemetry",
    description: "Inspect live millisecond latency histograms (p50, p95, max) across all Void operations.",
    inputSchema: { type: "object", properties: { limit: { type: "integer" } } },
  },
];

const RESOURCES = [
  { uri: "void://state", name: "Void Live Spatial & Presence State", mimeType: "application/json" },
  { uri: "void://messenger", name: "Void Messenger Feed, Tasks & People", mimeType: "application/json" },
  { uri: "void://people", name: "Automagik ID Humans & Connected MCP Agents", mimeType: "application/json" },
  { uri: "void://telemetry", name: "Void Control Latency Telemetry", mimeType: "application/json" },
  { uri: "void://ontology", name: "Void Dynamic Ontology & Code-Mode SDK", mimeType: "application/json" },
];

async function handleToolCall(name, args = {}, sid = null) {
  const actor = sessionActor(sid);
  switch (name) {
    case "void_run": {
      await touchSessionPresence(sid, "running code-mode", null, "working");
      const out = await executeCodeMode(args.code || "", args.args || {}, sid);
      await touchSessionPresence(sid, "sensing presence", null, "idle");
      return out;
    }
    case "void_state": {
      const r = await rpcVoid({ cmd: "state" });
      return { ok: r.ok, spatial: r.spatial, perf: { rpc_ms: r._rpc_ms } };
    }
    case "void_scene": {
      await touchSessionPresence(sid, `editing ${args.title || (args.id ? `#${args.id}` : "scene")}`, args.id ?? null, "working");
      const r = await rpcVoid({ cmd: "set_scene", ...args });
      await touchSessionPresence(sid, "sensing presence", r.id ?? args.id ?? null, "idle");
      return { ok: r.ok, id: r.id, error: r.error, spatial: r.spatial, perf: { rpc_ms: r._rpc_ms } };
    }
    case "void_chat": {
      const action = args.action || (args.text ? "send" : "read");
      const room = args.room || args.channel || "void";
      const thread = args.thread || null;
      const canonId = canonicalActorId(args.sender_id || actor.agentId);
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
          // An explicit actor keeps its card name, independent of the MCP client's display name.
          name: args.sender_id ? undefined : actor.name,
          x: args.x,
          y: args.y,
          pose: args.pose || "waving",
          status: args.status || "moving in Matrix",
          say: args.text || null,
          room,
        });
        return { ok: true, actor: moved };
      }
      if (action === "send") {
        const hasExplicitSender = Boolean(args.sender_id);
        const res = postMatrixMessage({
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
        return res;
      }
      if (action === "task_add") {
        const task = { id: `t_${Date.now().toString(36)}`, title: args.task_title || args.text || "Untitled task", assignee: args.assignee || null, done: false, created_by: actor.name, created_at: new Date().toISOString() };
        chatTasks.push(task);
        saveTasks();
        await syncMessengerToVoid(room);
        return { ok: true, task, tasks: chatTasks };
      }
      if (action === "task_done") {
        const t = chatTasks.find((x) => x.id === args.task_id);
        if (!t) return { ok: false, error: "task not found" };
        t.done = true;
        saveTasks();
        await syncMessengerToVoid(room);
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
      return await captureVoidScreenshot(args.path);
    case "void_decide":
      return await callDecisionModel(args.prompt, args.context || {}, args.schema || null);
    case "void_term": {
      await touchSessionPresence(sid, args.send ? `typing in #${args.id}` : `reading #${args.id}`, args.id, "working");
      let sendRes = null;
      if (args.send != null) {
        sendRes = await rpcVoid({ cmd: "term_send", id: args.id, text: args.send });
        if (args.read_lines != null) await new Promise((r) => setTimeout(r, Math.min(args.wait_ms ?? 150, 3000)));
      }
      if (args.read_lines != null || args.send == null) {
        const readRes = await rpcVoid({ cmd: "term_read", id: args.id, lines: args.read_lines ?? 40 });
        await touchSessionPresence(sid, "sensing presence", args.id, "idle");
        return { ok: readRes.ok, id: args.id, alive: readRes.alive, cursor: readRes.cursor, text: readRes.text, spatial: readRes.spatial, perf: { send_ms: sendRes?._rpc_ms ?? 0, read_ms: readRes._rpc_ms } };
      }
      await touchSessionPresence(sid, "sensing presence", args.id, "idle");
      return { ok: sendRes.ok, id: args.id, spatial: sendRes.spatial, perf: { send_ms: sendRes._rpc_ms } };
    }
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
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}

async function handleResourceRead(uri) {
  if (uri === "void://state") return JSON.stringify((await rpcVoid({ cmd: "state" })).spatial, null, 2);
  if (uri === "void://messenger") return JSON.stringify({ channel: "void", messages: chatMessages.slice(-40), tasks: chatTasks, people: buildPeopleList() }, null, 2);
  if (uri === "void://people") return JSON.stringify({ owner: getOwnerPublic(), oidc_issuer: OIDC_ISSUER, people: buildPeopleList(), invites: listInvites() }, null, 2);
  if (uri === "void://telemetry") return JSON.stringify(getTelemetrySummary(50), null, 2);
  if (uri === "void://ontology") return JSON.stringify(VOID_ONTOLOGY, null, 2);
  throw new Error(`Unknown resource URI: ${uri}`);
}

/* -------------------- JSON-RPC 2.0 Dispatcher -------------------- */

async function dispatchJsonRpc(msg, sid = null, meta = {}) {
  const { id, method, params } = msg;
  if (method === "notifications/initialized" || method === "notifications/cancelled") return null;

  try {
    if (method === "initialize") {
      const clientName = params?.clientInfo?.name || "Antigravity";
      const lower = clientName.toLowerCase();
      const pet = lower.includes("claude") ? "claude" : lower.includes("codex") ? "codex" : lower.includes("alex") ? "alex" : "antigravity";
      const color = pet === "claude" ? "#E08462" : pet === "codex" ? "#52C78E" : pet === "alex" ? "#D9B45A" : "#6AD2F8";
      const displayName = pet === "antigravity" ? "Antigravity" : pet === "claude" ? "Claude Code" : pet === "codex" ? "Codex" : clientName;
      const requestedActor = meta?.actor ? canonicalActorId(meta.actor) : null;
      const agentId = requestedActor || (pet === "antigravity" && !sessions.size ? "antigravity" : `${pet}-${(sid || "local").slice(0, 6)}`);
      const existed = listActors().some((a) => a.id === agentId);

      if (sid) {
        sessions.set(sid, { agentId, name: displayName, pet, color, kind: "agent", createdAt: Date.now(), subscribed: new Set() });
      }
      upsertActor({
        id: agentId,
        ...(existed ? {} : { name: displayName, kind: "agent", pet, color, ephemeral_mcp: true }),
        mcp_connected: true,
        mcp_session_id: sid || "stdio",
        status: "connected via MCP",
        pose: "waving",
      });
      rpcVoid({ cmd: "agent_upsert", id: agentId, name: displayName, kind: "agent", pet, color, sheet_id: 2, status: "joined via MCP", pose: "waving", speech: `${displayName} entered Void` }, 800).catch(() => {});
      syncMessengerToVoid("void").catch(() => {});

      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: true }, resources: { subscribe: true, listChanged: true } },
          serverInfo: { name: "void-mcp", version: "0.1.0" },
          instructions: "You inhabit a live MMO character inside Void alongside humans (Automagik ID) and other agents. Use `void_ui` (2.5D UI bus), `void_chat` (Void Messenger), and `void_invite` (Automagik ID invites).",
        },
      };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
    if (method === "tools/call") {
      const payload = await handleToolCall(params?.name, params?.arguments || {}, sid);
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload, isError: payload?.ok === false } };
    }
    if (method === "resources/list") return { jsonrpc: "2.0", id, result: { resources: RESOURCES } };
    if (method === "resources/read") {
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
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Void Messenger · ${person.name}</title>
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
    <div style="color:var(--green)">● ${person.name} (${person.role})</div>
  </header>
  <div id="feed"></div>
  <form id="f"><input id="i" placeholder="Message #void (@antigravity @alex /task ...)" autocomplete="off" /><button>Send</button></form>
  <script>
    const feed = document.getElementById('feed');
    async function load() {
      const d = await (await fetch('/chat?channel=void')).json();
      feed.innerHTML = d.messages.map(m =>
        '<div class="msg ' + m.sender_kind + '"><span class="who">' + m.sender_name + '</span><span class="time">' + m.time + '</span><div>' + m.text + '</div></div>'
      ).join('');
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

      // WebSocket Live `hc attach <id>` PTY Bridge — Matrix HMR reloads NEVER kill `hc` terminals!
      if (url.pathname.startsWith("/ws/hc/")) {
        const hcId = decodeURIComponent(url.pathname.slice("/ws/hc/".length));
        const cols = Number(url.searchParams.get("cols") || 100);
        const rows = Number(url.searchParams.get("rows") || 32);
        if (srv.upgrade(req, { data: { hcId, cols, rows } })) return;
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
      if (url.pathname === "/api/matrix/events") return createMatrixSseResponse(req, getHumanByCookie(req.headers.get("cookie")));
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
        const t0 = performance.now();
        const qRoom = url.searchParams.get("room") || "void";
        const qThread = url.searchParams.get("thread") || null;
        const payload = {
          ok: true,
          kind: "api_read",
          actors: listActors(),
          ...listRoomsSummary(),
          messages: readThreadMessages({ room: qRoom, thread: qThread, limit: 60 }).messages,
          hc_terminals: listHcTerminals(),
          paired_agents: listPairedAgents(),
          oidc_issuer: OIDC_ISSUER,
        };
        recordTelemetry({ kind: "api_read", op: "api_read:/api/matrix/world", route: "/api/matrix/world", ok: true, ms: Number((performance.now() - t0).toFixed(2)) });
        return Response.json(payload, { headers: corsHeaders });
      }
      if (url.pathname === "/api/matrix/say" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const human = getHumanByCookie(req.headers.get("cookie"));
        const attribution = browserAttribution(body, human);
        if (attribution.error) return Response.json({ok:false, error:attribution.error}, {status:attribution.status, headers:corsHeaders});
        // Authenticated cookie identity ALWAYS takes precedence (cannot be spoofed via body.sender_id!)
        let sender_id, sender_name, sender_kind;
        if (human) {
          sender_id = human.id;
          sender_name = human.name;
          sender_kind = "human";
        } else if (body.sender_id) {
          sender_id = String(body.sender_id);
          sender_name = body.sender_name || null;
          sender_kind = body.sender_kind || null;
        } else {
          sender_id = DEFAULT_OWNER_ID;
          sender_name = body.sender_name || DEFAULT_OWNER_NAME;
          sender_kind = body.sender_kind || "human";
        }
        const out = postMatrixMessage({
          ...attribution,
          room: body.room || "void",
          thread: body.thread || null,
          reply_to: body.reply_to || null,
          sender_id,
          sender_name,
          sender_kind,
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
        const actor = upsertActor({
          id: getHumanByCookie(req.headers.get("cookie"))?.id || body.id || DEFAULT_OWNER_ID,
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
      if (url.pathname === "/api/pets/catalog") {
        const catalog = await getUnifiedPetCatalog();
        return Response.json({ ok: true, ...catalog }, { headers: corsHeaders });
      }
      if (url.pathname === "/api/matrix/customize" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = customizeActor(body);
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/matrix/close-runtime" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const out = closeActorRuntime(body.actor_id || body.id, body);
        return Response.json(out, { status: out.ok ? 200 : (out.status || 400), headers: corsHeaders });
      }
      if (url.pathname === "/api/daily-reports") {
        return Response.json(getDailyReports(url.searchParams.get("date")), { headers: corsHeaders });
      }
      if (url.pathname.startsWith("/pet-engine/")) {
        const fname = path.basename(url.pathname);
        if (["characters.js", "inks.js", "pet-poses.js"].includes(fname)) {
          const full = path.join(PET_ENGINE_DIR, fname);
          if (fs.existsSync(full)) {
            return new Response(Bun.file(full), {
              headers: {
                ...corsHeaders,
                "Content-Type": "application/javascript; charset=utf-8",
                "Cache-Control": "public, max-age=3600",
              },
            });
          }
        }
        return new Response("Pet engine module not found", { status: 404, headers: corsHeaders });
      }
      if (url.pathname === "/api/sim/fork") {
        const body = req.method === "POST" ? await req.json().catch(() => ({})) : {
          stale: url.searchParams.get("stale") !== "0",
          tight: url.searchParams.get("tight") !== "0",
          lookup_reliability: Number(url.searchParams.get("rel") || 0.91),
          seed: url.searchParams.get("seed") ? Number(url.searchParams.get("seed")) : undefined,
        };
        return Response.json(runThreeFutureFork(body), { headers: corsHeaders });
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

      // Unified Pet Assets (assets/pets + ~/.automagik/bots/pets + ~/.codex/pets)
      if (url.pathname.startsWith("/pets/")) {
        const sub = url.pathname.slice("/pets/".length);
        const full = resolvePetAssetFile(sub, PETS_DIR);
        if (full) {
          const ct = full.endsWith(".webp") ? "image/webp" : full.endsWith(".json") ? "application/json" : "image/png";
          return new Response(Bun.file(full), { headers: { ...corsHeaders, "Content-Type": ct, "Cache-Control": "public, max-age=3600" } });
        }
        return new Response("Pet not found", { status: 404, headers: corsHeaders });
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
          id: body.id || "human-quest2",
          name: body.name || `${DEFAULT_OWNER_NAME} (Quest 2)`,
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
        const human = getHumanByCookie(req.headers.get("cookie"));
        const out = await postChatMessage({
          channel: body.channel || "void",
          sender_id: human?.id || body.sender_id || `human-${DEFAULT_OWNER_ID}`,
          sender_name: human?.name || body.sender_name || DEFAULT_OWNER_NAME,
          sender_kind: human ? "human" : body.sender_kind || "human",
          color: human?.color || body.color || "#9CC5A1",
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
          const inviteToken = url.searchParams.get("invite") || null;
          const pet = url.searchParams.get("pet") || "alex";
          const { authUrl } = await startOidcLogin({ inviteToken, pet });
          return Response.redirect(authUrl, 302);
        } catch (err) {
          return new Response(`<h1>Automagik ID OIDC Error</h1><p>${err.message}</p><p>Issuer: ${OIDC_ISSUER}</p>`, { status: 502, headers: { "Content-Type": "text/html" } });
        }
      }
      if (url.pathname === "/auth/oidc/callback") {
        try {
          const code = url.searchParams.get("code");
          const state = url.searchParams.get("state");
          const { sid, person } = await finishOidcCallback({ code, state });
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
              Location: "/messenger",
              "Set-Cookie": `void_session=${sid}; Path=/; HttpOnly; SameSite=Lax`,
            },
          });
        } catch (err) {
          return new Response(`<h1>Automagik ID Sign-In Rejected</h1><p>${err.message}</p>`, { status: 403, headers: { "Content-Type": "text/html" } });
        }
      }

      if (url.pathname === "/messenger") {
        const human = getHumanByCookie(req.headers.get("cookie"));
        if (!human) return Response.redirect("/auth/oidc/start", 302);
        return new Response(renderWebMessengerHtml(human), { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }

      if (url.pathname === "/run" && req.method === "POST") {
        const body = await req.json();
        return Response.json(await executeCodeMode(body.code || "", body.args || {}), { headers: corsHeaders });
      }

      if (url.pathname === "/mcp") {
        if (req.method === "DELETE") {
          const sid = req.headers.get("mcp-session-id");
          if (sid && sessions.has(sid)) {
            const s = sessions.get(sid);
            sessions.delete(sid);
            disconnectActorMcp(s.agentId);
            if (s.agentId !== "antigravity" && s.agentId !== "agy-doctor") {
              rpcVoid({ cmd: "agent_leave", id: s.agentId }, 500).catch(() => {});
            }
          }
          return new Response(null, { status: 204, headers: corsHeaders });
        }
        if (req.method === "GET") {
          const encoder = new TextEncoder();
          let clientRef = null;
          const stream = new ReadableStream({
            async start(controller) {
              clientRef = { controller, encoder };
              sseClients.add(clientRef);
              try {
                const r = await rpcVoid({ cmd: "state" }, 1000);
                controller.enqueue(encoder.encode(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/resources/updated", params: { uri: "void://state", spatial: r.spatial } })}\n\n`));
              } catch {}
            },
            cancel() { if (clientRef) sseClients.delete(clientRef); },
          });
          return new Response(stream, { headers: { ...corsHeaders, "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" } });
        }
        if (req.method === "POST") {
          let body;
          try { body = await req.json(); } catch { return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400, headers: corsHeaders }); }
          let sid = req.headers.get("mcp-session-id");
          const isInit = !Array.isArray(body) && body?.method === "initialize";
          if (isInit) sid = crypto.randomUUID();
          const outHeaders = { ...corsHeaders, "Content-Type": "application/json" };
          if (sid) outHeaders["Mcp-Session-Id"] = sid;
          const meta = { actor: url.searchParams.get("actor") || req.headers.get("x-void-actor") || null };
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

  const server = Bun.serve({
    hostname: HOST,
    port: PORT,
    idleTimeout: 0,
    fetch: (req, srv) => handleHttpRequest(req, srv),
    websocket: ptyWebsocketHandlers,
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
      websocket: ptyWebsocketHandlers,
    });
    console.error(`[void-bridge] HTTPS Matrix & Quest WebXR listening on https://${HOST}:${tlsServer.port}/matrix & /xr`);
  }

  console.error(`[void-bridge] v0.1.0 Void Spatial Gateway (${PROTOCOL_VERSION}) + Automagik ID (${OIDC_ISSUER}) on http://${HOST}:${server.port}/matrix, /xr & /mcp`);
}
