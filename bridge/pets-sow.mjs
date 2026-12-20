/**
 * Unified @automagik/pets Catalog + 24h System of Work & Receipt-Gated Runtime Closure
 *
 * - Reuses the Bot team's canonical modules directly (apps/bots-dsh/src/client/{characters,inks,pet-poses}.js)
 *   with zero copied art.
 * - Enforces the Void 24h System of Work contract:
 *   - 24h TTL ring anchored to original session `started_at` (never resets on reopen; missing => unknown).
 *   - Never kills blindly by clock; missing proof transitions to `blocked` (reason + owner).
 *   - Private Daily Report persisted by BRT date, deduplicated by (task_id, generation, outcome_id).
 *   - Meeseeks "poof!" fires ONLY AFTER report persistence + confirmed runtime closure,
 *     preserving Being card & pet identity while retiring only the closed runtime.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const HOME = process.env.HOME || "/tmp";
const DEFAULT_OWNER = process.env.VOID_OWNER_ID || "owner";
export const PET_ENGINE_DIR = process.env.VOID_PET_ENGINE_DIR || path.join(HOME, ".automagik/bots/client");
export const AUTOMAGIK_PETS_DIR = path.join(HOME, ".automagik/bots/pets");
export const CODEX_PETS_DIR = path.join(HOME, ".codex/pets");

export const SOW_PHASES = [
  "resolver",
  "reservar",
  "preparar",
  "iniciar/retomar",
  "comprovar prontidão",
  "executar/observar",
  "reconciliar",
  "encerrar",
];

export const SOW_RECEIPTS = ["pending", "ready", "resumed", "blocked", "closed"];
export const SOW_DECISIONS = ["aceite", "cancelamento", "abandono"];

const SPECIAL_PETS = [
  { id: "owl-mentor", label: "Old Owl · Mentor", kind: "vector-owl", color: "#D9B45A", description: "Wise antique-gold library owl fostering Alex" },
  { id: "alex", label: "Alex · Library Owl", kind: "sprite", color: "#33D6A8", description: "Alex's original shapeshifting library owl" },
  { id: "antigravity", label: "Antigravity", kind: "sprite", color: "#6AD2F8", description: "World Researcher sprite" },
  { id: "claude", label: "Claude", kind: "sprite", color: "#E08B67", description: "Claude sprite" },
  { id: "codex", label: "Codex", kind: "sprite", color: "#9CC5A1", description: "Codex sprite" },
  { id: "human", label: "Human Orb", kind: "human", color: "#33D6A8", description: "Classic botanical human emblem" },
];

let cachedCatalog = null;

export async function getUnifiedPetCatalog() {
  if (!cachedCatalog) {
    let characters = [];
    let inks = {};
    let gradients = {};
    try {
      const charsMod = await import(path.join(PET_ENGINE_DIR, "characters.js"));
      const inksMod = await import(path.join(PET_ENGINE_DIR, "inks.js"));
      characters = Object.keys(charsMod.CHARACTERS || {});
      inks = inksMod.INKS || {};
      gradients = inksMod.GRADIENTS || {};
    } catch (err) {
      console.error("[void-pets] failed to load automagik pet modules:", err?.message || err);
    }
    cachedCatalog = {
      schema: "automagik.pets.catalog.v1",
      source: PET_ENGINE_DIR,
      characters,
      inks,
      gradients,
      specials: SPECIAL_PETS,
    };
  }

  // Also list any custom baked folders on disk dynamically
  const baked = [];
  for (const [source, root] of [["automagik", AUTOMAGIK_PETS_DIR], ["codex", CODEX_PETS_DIR]]) {
    try {
      if (!fs.existsSync(root)) continue;
      for (const name of fs.readdirSync(root)) {
        if (name.startsWith(".")) continue;
        const pj = path.join(root, name, "pet.json");
        if (fs.existsSync(pj)) {
          try {
            const meta = JSON.parse(fs.readFileSync(pj, "utf8"));
            baked.push({ id: meta.id || name, displayName: meta.displayName || name, source });
          } catch {}
        }
      }
    } catch {}
  }

  return { ...cachedCatalog, baked };
}

export function resolvePetAssetFile(reqSubpath, fallbackDir) {
  // Sanitize path segments strictly (no traversal)
  const clean = String(reqSubpath || "").replace(/^\/+/, "");
  if (!clean || clean.includes("..") || clean.includes("\\")) return null;
  const parts = clean.split("/").filter(Boolean);
  if (parts.length === 1) {
    const f = path.join(fallbackDir, parts[0]);
    if (fs.existsSync(f)) return f;
  }
  // Support /pets/baked/<petId>/<file>
  if (parts.length >= 2 && parts[0] === "baked") {
    const petId = parts[1];
    const rel = parts.slice(2).join("/") || "spritesheet.webp";
    for (const root of [AUTOMAGIK_PETS_DIR, CODEX_PETS_DIR]) {
      const candidate = path.resolve(root, petId, rel);
      if (candidate.startsWith(path.resolve(root) + path.sep) && fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

export function brtDateString(ts = Date.now()) {
  // America/Sao_Paulo is UTC-3 year-round (no DST since 2019)
  const d = new Date(ts - 3 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

export function computeTtlSnapshot(actor, nowMs = Date.now()) {
  const ttlHours = Number(actor?.ttl_hours) > 0 ? Number(actor.ttl_hours) : 24;
  const ttlMs = ttlHours * 3600 * 1000;
  if (!actor?.started_at) {
    return {
      known: false,
      ttl_hours: ttlHours,
      started_at: null,
      expires_at: null,
      remaining_ms: null,
      fraction: null,
      expired: false,
      state: "unknown",
    };
  }
  const startMs = Date.parse(actor.started_at);
  if (!Number.isFinite(startMs)) {
    return {
      known: false,
      ttl_hours: ttlHours,
      started_at: null,
      expires_at: null,
      remaining_ms: null,
      fraction: null,
      expired: false,
      state: "unknown",
    };
  }
  const expiresMs = startMs + ttlMs;
  const remainingMs = Math.max(0, expiresMs - nowMs);
  const fraction = Math.max(0, Math.min(1, remainingMs / ttlMs));
  const expired = remainingMs <= 0;
  const isClosed = actor.receipt === "closed" || actor.phase === "encerrar";
  let state = "healthy";
  if (isClosed) state = "closed";
  else if (actor.receipt === "blocked" || expired) state = "blocked";
  else if (remainingMs < 2 * 3600 * 1000) state = "urgent";
  else if (remainingMs < 6 * 3600 * 1000) state = "caution";

  return {
    known: true,
    ttl_hours: ttlHours,
    started_at: new Date(startMs).toISOString(),
    expires_at: new Date(expiresMs).toISOString(),
    remaining_ms: remainingMs,
    fraction: Number(fraction.toFixed(4)),
    expired,
    state,
  };
}

export function loadHumanPrefs(stateDir, actorId = DEFAULT_OWNER) {
  const file = path.join(stateDir, `prefs-${actorId}.json`);
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {}
  return {};
}

export function persistActorCustomization({ beingsDir, stateDir, actor, patch }) {
  const nextPet = typeof patch.pet === "string" && patch.pet.trim() ? patch.pet.trim().slice(0, 64) : null;
  const nextColor = typeof patch.color === "string" && /^#[0-9a-fA-F]{6}$/.test(patch.color.trim()) ? patch.color.trim() : null;
  const nextPurpose = typeof patch.purpose === "string" ? patch.purpose.trim().replace(/\s+/g, " ").slice(0, 140) : null;
  const nextName = typeof patch.name === "string" && patch.name.trim() ? patch.name.trim().slice(0, 60) : null;

  if (actor.kind === "human") {
    const file = path.join(stateDir, `prefs-${actor.id}.json`);
    const cur = loadHumanPrefs(stateDir, actor.id);
    if (nextPet) cur.pet = nextPet;
    if (nextColor) cur.color = nextColor;
    if (nextPurpose !== null) cur.purpose = nextPurpose;
    if (nextName) cur.name = nextName;
    cur.updated_at = new Date().toISOString();
    fs.writeFileSync(file, JSON.stringify(cur, null, 2) + "\n");
    return { pet: cur.pet, color: cur.color, purpose: cur.purpose, name: cur.name };
  }

  // Persist to Being folder (~/.agents/beings/<id>/{card,runtime}.json) if present
  const folder = actor.card_folder || path.join(beingsDir, actor.id);
  const cardPath = path.join(folder, "card.json");
  if (fs.existsSync(cardPath)) {
    try {
      const card = JSON.parse(fs.readFileSync(cardPath, "utf8"));
      if (nextPet) card.pet = nextPet;
      if (nextColor) card.color = nextColor;
      if (nextPurpose !== null) card.purpose = nextPurpose;
      if (nextName) card.name = nextName;
      fs.writeFileSync(cardPath, JSON.stringify(card, null, 2) + "\n");
    } catch {}
  }
  const rtPath = path.join(folder, "runtime.json");
  if (nextPurpose !== null && fs.existsSync(rtPath)) {
    try {
      const rt = JSON.parse(fs.readFileSync(rtPath, "utf8"));
      rt.purpose = nextPurpose;
      rt.updated_at = new Date().toISOString();
      fs.writeFileSync(rtPath, JSON.stringify(rt, null, 2) + "\n");
    } catch {}
  }
  return {
    ...(nextPet ? { pet: nextPet } : {}),
    ...(nextColor ? { color: nextColor } : {}),
    ...(nextPurpose !== null ? { purpose: nextPurpose } : {}),
    ...(nextName ? { name: nextName } : {}),
  };
}

function sanitizeEvidence(raw) {
  return String(raw || "")
    .replace(/(?:sk-[a-zA-Z0-9_-]{12,}|ghp_[a-zA-Z0-9]{16,}|Bearer\s+[A-Za-z0-9._-]{16,})/gi, "[REDACTED]")
    .trim()
    .slice(0, 1200);
}

export function listDailyReports({ stateDir, dateBrt = brtDateString() }) {
  const dir = path.join(stateDir, "daily-reports");
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateBrt || "")) ? String(dateBrt) : brtDateString();
  const file = path.join(dir, `${safeDate}.jsonl`);
  if (!fs.existsSync(file)) return { date_brt: safeDate, reports: [] };
  const reports = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { reports.push(JSON.parse(line)); } catch {}
  }
  return { date_brt: safeDate, reports };
}

/**
 * Receipt-Gated Runtime Closure (Void 24h System of Work contract).
 * - Never kills blindly by clock; missing proof marks `blocked` with reason + owner.
 * - Persists private Daily report by BRT date, deduplicated by (task_id, generation, outcome_id).
 * - Preserves Being card & pet; retires ONLY the closed ephemeral runtime (no real `hc kill`).
 */
export function closeRuntimeWithReceipt({ beingsDir, stateDir, actor, payload = {} }) {
  if (!actor) return { ok: false, status: 404, error: "Actor not found" };
  const decision = String(payload.decision || "").trim().toLowerCase();
  const evidence = sanitizeEvidence(payload.evidence);
  const confirmedClosed = payload.confirmed_closed === true;
  const blockedOwner = String(payload.blocked_owner || actor.owner || DEFAULT_OWNER).trim();

  if (!SOW_DECISIONS.includes(decision)) {
    return {
      ok: false,
      status: 400,
      blocked: true,
      blocked_reason: "Decisão inválida (use aceite, cancelamento ou abandono)",
      blocked_owner: blockedOwner,
    };
  }
  if (!evidence || evidence.length < 6) {
    return {
      ok: false,
      status: 400,
      blocked: true,
      blocked_reason: "Falta evidência sanitizada para comprovar encerramento (sem kill cego por relógio)",
      blocked_owner: blockedOwner,
    };
  }
  if (!confirmedClosed) {
    return {
      ok: false,
      status: 400,
      blocked: true,
      blocked_reason: "Fechamento do runtime não confirmado (poof só dispara após recibo + fechamento comprovado)",
      blocked_owner: blockedOwner,
    };
  }

  const now = Date.now();
  const dateBrt = brtDateString(now);
  const taskId = String(payload.task_id || actor.task_id || `task-${actor.id}`);
  const generation = Number(payload.generation || actor.generation || 1);
  const outcomeId = String(
    payload.outcome_id ||
      `out_${crypto.createHash("sha256").update(`${taskId}:${generation}:${decision}:${evidence}`).digest("hex").slice(0, 12)}`
  );

  const dir = path.join(stateDir, "daily-reports");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${dateBrt}.jsonl`);

  // Deduplicate strictly by (task_id, generation, outcome_id)
  const existing = listDailyReports({ stateDir, dateBrt }).reports;
  const dup = existing.find(
    (r) => r.task_id === taskId && Number(r.generation) === generation && r.outcome_id === outcomeId
  );

  const report = dup || {
    schema: "void.daily.outcome.v1",
    date_brt: dateBrt,
    recorded_at: new Date(now).toISOString(),
    actor_id: actor.id,
    being_preserved: true,
    pet: actor.pet,
    retired_hc_id: actor.hc_id || null,
    task_id: taskId,
    dispatch_id: actor.dispatch_id || null,
    squad_id: actor.squad_id || null,
    generation,
    outcome_id: outcomeId,
    owner: actor.owner || DEFAULT_OWNER,
    purpose: actor.purpose || actor.role || "",
    decision,
    evidence,
    coverage: String(payload.coverage || "verificado").trim().slice(0, 240),
    pending: String(payload.pending || "nenhuma").trim().slice(0, 240),
    pending_owner: String(payload.pending_owner || actor.owner || DEFAULT_OWNER).trim().slice(0, 80),
    next_action: String(payload.next_action || "arquivar na pilha diária").trim().slice(0, 240),
    successor_id: payload.successor_id ? String(payload.successor_id).trim().slice(0, 80) : null,
    worthit_ref: payload.worthit_ref ? String(payload.worthit_ref).trim().slice(0, 120) : null,
    mykes_status: String(payload.mykes_status || "runtime encerrado · sem expiração forçada").trim().slice(0, 140),
    receipt: "closed",
  };

  if (!dup) {
    fs.appendFileSync(file, JSON.stringify(report) + "\n", { mode: 0o600 });
  }

  // Persist runtime closure while preserving card.json & pet! (No real hc kill executed!)
  const folder = actor.card_folder || path.join(beingsDir, actor.id);
  const rtPath = path.join(folder, "runtime.json");
  if (fs.existsSync(rtPath)) {
    try {
      const rt = JSON.parse(fs.readFileSync(rtPath, "utf8"));
      rt.previous_hc_id = rt.hc_id || rt.previous_hc_id || null;
      rt.hc_id = null;
      rt.phase = "encerrar";
      rt.receipt = "closed";
      rt.last_outcome_id = outcomeId;
      rt.closed_at = report.recorded_at;
      rt.status = `closed · ${decision} (${outcomeId})`;
      rt.updated_at = report.recorded_at;
      fs.writeFileSync(rtPath, JSON.stringify(rt, null, 2) + "\n");
    } catch {}
  }

  return {
    ok: true,
    deduplicated: Boolean(dup),
    poof: false,
    report,
  };
}

// Exact scope only. Phase, presence, elapsed time and an open parent are not completion signals.
export function taskProgress(actor, tasks) {
  if (!actor.task_id || !Array.isArray(tasks)) return null;
  const parents = tasks.filter(t => t?.id === actor.task_id);
  if (parents.length !== 1) return null;
  const task = parents[0];
  if (task.generation != null && task.generation !== (actor.generation ?? 1)) return null;
  const ids = task.subtask_ids;
  if (ids == null) return task.done === true ? {done:1,total:1,percent:100} : null;
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.includes(task.id)) return null;
  let done = 0;
  for (const id of ids) {
    const hits = tasks.filter(t => t?.id === id);
    if (typeof id !== "string" || !id || hits.length !== 1 || typeof hits[0].done !== "boolean") return null;
    if (hits[0].done) done++;
  }
  return {done, total:ids.length, percent:Math.floor(100*done/ids.length)};
}

// The receipt stays private. Only a small, verified animation event is public.
export function onTimeReceipt(actor, report, terminal) {
  if (!actor.task_id || actor.task_id !== report.task_id || actor.id !== report.actor_id ||
      actor.generation !== report.generation || report.decision !== "aceite" || report.receipt !== "closed" ||
      !report.outcome_id || !actor.hc_id || actor.hc_id !== report.retired_hc_id ||
      terminal?.address !== actor.hc_id || terminal.state !== "finished") return null;
  const deadline = Date.parse(actor.task_deadline_at);
  const recorded = Date.parse(report.recorded_at);
  const finished = terminal.finished_ms;
  if (!Number.isFinite(finished) || !(finished > 0 && finished <= recorded && recorded <= deadline)) return null;
  if (actor.started_at && !(Date.parse(actor.started_at) <= finished)) return null;
  return {
    actor_id:actor.id, task_id:actor.task_id, generation:actor.generation,
    outcome_id:report.outcome_id, decision:"aceite", finished_ms:finished,
    recorded_ms:recorded, deadline_ms:deadline,
  };
}
