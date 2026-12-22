/**
 * "Free the Model" — Sandboxed Reactive World Scripting Engine (`void_script`) + Replayable Traces
 *
 * Lets any agent or human script creative, reactive spatial behaviors inside Void
 * (wingman follow, patrol scouts, CI alerts, artifact beacons, counterfactual forks)
 * inside a strictly bounded `node:vm` sandbox (zero `process`/`fs`/`require`/`fetch` access),
 * while logging every script execution + world delta as a structured JSONL trace
 * for World Simulator & JEPA analysis.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const MAX_ACTIVE_SCRIPTS = 8;
const MAX_TTL_MS = 120_000;
const MIN_TICK_MS = 350;
const EXEC_TIMEOUT_MS = 80;
const MAX_OPS_PER_TICK = 24;

function transpileTypeScript(src) {
  if (typeof globalThis.Bun !== "undefined" && typeof globalThis.Bun.Transpiler === "function") {
    const transpiler = new globalThis.Bun.Transpiler({ loader: "ts" });
    return transpiler.transformSync(src);
  }
  return src;
}

export function createScriptEngine({
  stateDir,
  getWorldState,
  flyActor,
  dockActor,
  talk,
  dropArtifact,
  runFork,
  defineType = () => ({ ok: false, error: "ontology_unavailable" }),
  upsertObject = () => ({ ok: false, error: "kernel_unavailable" }),
  getNodeInfo = () => ({ ok: false, error: "kernel_unavailable" }),
  setAppearance = () => ({ ok: false, error: "kernel_unavailable" }),
  postNodeMessage = () => ({ ok: false, error: "kernel_unavailable" }),
  proposeGovernance = () => ({ ok: false, error: "kernel_unavailable" }),
  voteGovernance = () => ({ ok: false, error: "kernel_unavailable" }),
  linkPeerNode = () => ({ ok: false, error: "kernel_unavailable" }),
}) {
  const tracesFile = path.join(stateDir, "script_traces.jsonl");
  const activeScripts = new Map(); // script_id -> { id, author, intent, started_at, expires_at, ticks, timer, stop }

  function appendTrace(rec) {
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      fs.appendFileSync(tracesFile, JSON.stringify(rec) + "\n");
    } catch {}
  }

  function readTraces(limit = 30) {
    try {
      const lines = fs.readFileSync(tracesFile, "utf8").trim().split("\n").filter(Boolean);
      return lines.slice(-Math.min(100, Math.max(1, limit))).map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  }

  function stopScript(scriptId, reason = "stopped") {
    const entry = activeScripts.get(scriptId);
    if (!entry) return { ok: false, status: 404, error: `script not found: ${scriptId}` };
    clearInterval(entry.timer);
    clearTimeout(entry.ttlTimer);
    activeScripts.delete(scriptId);
    appendTrace({
      schema: "void.script_trace.v1",
      event: "stop",
      script_id: entry.id,
      author: entry.author,
      intent: entry.intent,
      ticks: entry.ticks,
      reason,
      ts: new Date().toISOString(),
    });
    return { ok: true, script_id: entry.id, ticks: entry.ticks, reason };
  }

  function listScripts() {
    return Array.from(activeScripts.values()).map((s) => ({
      script_id: s.id,
      author: s.author,
      intent: s.intent,
      started_at: s.started_at,
      expires_at: s.expires_at,
      ticks: s.ticks,
      interval_ms: s.interval_ms,
    }));
  }

  function runScript({ author = "agent", intent = "", code = "", ttl_ms = 20_000 } = {}) {
    const src = String(code || "").trim();
    if (!src) return { ok: false, status: 400, error: "script code required" };
    if (src.length > 16_000) return { ok: false, status: 400, error: "script exceeds 16KB limit" };

    const t0 = performance.now();
    const scriptId = `scr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
    const codeHash = crypto.createHash("sha256").update(src).digest("hex").slice(0, 12);
    const logs = [];
    const ops = [];
    let tickHandler = null;
    let tickIntervalMs = 600;
    let opsInCurrentTurn = 0;

    function guardOp(opName, detail) {
      opsInCurrentTurn += 1;
      if (opsInCurrentTurn > MAX_OPS_PER_TICK) {
        throw new Error(`op budget exceeded (${MAX_OPS_PER_TICK}/tick)`);
      }
      ops.push({ op: opName, detail });
    }

    const worldSdk = Object.freeze({
      me: author,
      sense: (scope = "world") => {
        guardOp("sense", scope);
        return getWorldState(scope, author);
      },
      fly: (x, y, opts = {}) => {
        guardOp("fly", { x, y });
        return flyActor(author, { x: Number(x) || 0, y: Number(y) || 0, ...opts });
      },
      follow: (targetActor, opts = {}) => {
        guardOp("follow", targetActor);
        const snap = getWorldState("actors", author);
        const target = (snap.actors || []).find((a) => a.id === targetActor);
        if (!target) return { ok: false, error: `unknown actor: ${targetActor}` };
        const dx = Number(opts.dx ?? 128);
        const dy = Number(opts.dy ?? -28);
        return flyActor(author, {
          x: Math.round((target.target_x ?? target.x ?? 0) + dx),
          y: Math.round((target.target_y ?? target.y ?? 0) + dy),
          pose: opts.pose || "working",
          status: opts.status || `following ${target.name || targetActor}`,
        });
      },
      dock: (stationId, opts = {}) => {
        guardOp("dock", stationId);
        return dockActor(author, stationId, opts);
      },
      talk: (text, opts = {}) => {
        guardOp("talk", String(text || "").slice(0, 60));
        return talk(author, String(text || ""), opts);
      },
      dropArtifact: (spec = {}) => {
        guardOp("dropArtifact", spec.title || "");
        return dropArtifact({ ...spec, author });
      },
      fork: (opts = {}) => {
        guardOp("fork", opts.decision || "interrupt_human");
        return runFork({ ...opts, actor_id: author });
      },
      defineType: (spec = {}) => {
        guardOp("defineType", spec.kind || "");
        return defineType({ ...spec, registered_by: author });
      },
      upsertObject: (spec = {}) => {
        guardOp("upsertObject", spec.id || "");
        return upsertObject({ ...spec, owner: spec.owner || author, actor_id: author });
      },
      node: () => {
        guardOp("node", "self");
        return getNodeInfo();
      },
      setAppearance: (patch = {}) => {
        guardOp("setAppearance", patch.lens || patch.theme_name || "tokens");
        return setAppearance({ ...patch, actor_id: patch.actor_id || author });
      },
      postMessage: (spec = {}) => {
        guardOp("postMessage", spec.channel || "general");
        return postNodeMessage({
          channel: spec.channel || "general",
          author_id: author,
          author_name: spec.author_name || author,
          text: String(spec.text || ""),
        });
      },
      propose: (spec = {}) => {
        guardOp("propose", spec.title || "");
        return proposeGovernance({ ...spec, proposer: spec.proposer || author });
      },
      vote: (proposalId, approve = true) => {
        guardOp("vote", { proposalId, approve });
        return voteGovernance({ proposal_id: proposalId, voter: author, approve: Boolean(approve) });
      },
      linkPeer: (spec = {}) => {
        guardOp("linkPeer", spec.peer_id || "");
        return linkPeerNode({ ...spec, actor_id: spec.actor_id || author });
      },
      on: (eventName, fn, opts = {}) => {
        if (eventName !== "tick" || typeof fn !== "function") {
          throw new Error("world.on supports ('tick', fn, { interval_ms })");
        }
        tickHandler = fn;
        tickIntervalMs = Math.max(MIN_TICK_MS, Math.min(10_000, Number(opts.interval_ms) || 600));
        guardOp("on_tick", { interval_ms: tickIntervalMs });
      },
      log: (...args) => {
        if (logs.length < 30) logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
      },
    });

    // Null-prototype isolated sandbox — ZERO access to Node/Bun globals, fs, process, or fetch!
    const sandbox = Object.create(null);
    sandbox.world = worldSdk;
    sandbox.Math = Math;
    sandbox.Date = Date;
    sandbox.JSON = JSON;
    sandbox.Number = Number;
    sandbox.String = String;
    sandbox.Boolean = Boolean;
    sandbox.Array = Array;
    sandbox.Object = Object;
    sandbox.Map = Map;
    sandbox.Set = Set;

    const ctx = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
    });

    let returnValue = null;
    let ok = true;
    let error = null;

    try {
      const jsBody = transpileTypeScript(src);
      const wrapped = `(function(){\n"use strict";\n${jsBody}\n})()`;
      const script = new vm.Script(wrapped, { filename: `${scriptId}.void.ts` });
      returnValue = script.runInContext(ctx, { timeout: EXEC_TIMEOUT_MS });
    } catch (e) {
      ok = false;
      error = e?.message || String(e);
    }

    let reactive = false;
    if (ok && tickHandler) {
      if (activeScripts.size >= MAX_ACTIVE_SCRIPTS) {
        const oldest = activeScripts.keys().next().value;
        if (oldest) stopScript(oldest, "evicted_max_scripts");
      }
      const clampedTtl = Math.max(1000, Math.min(MAX_TTL_MS, Number(ttl_ms) || 20_000));
      const entry = {
        id: scriptId,
        author,
        intent: String(intent || "reactive behavior").slice(0, 140),
        started_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + clampedTtl).toISOString(),
        interval_ms: tickIntervalMs,
        ticks: 0,
        timer: null,
        ttlTimer: null,
      };
      entry.timer = setInterval(() => {
        opsInCurrentTurn = 0;
        entry.ticks += 1;
        try {
          vm.runInContext("__voidTick()", ctx, { timeout: EXEC_TIMEOUT_MS });
        } catch (err) {
          stopScript(scriptId, `tick_error: ${err?.message || err}`);
        }
      }, tickIntervalMs);
      sandbox.__voidTick = () => tickHandler(entry.ticks);
      entry.ttlTimer = setTimeout(() => stopScript(scriptId, "ttl_expired"), clampedTtl);
      entry.timer.unref?.();
      entry.ttlTimer.unref?.();
      activeScripts.set(scriptId, entry);
      reactive = true;
    }

    const duration_ms = Number((performance.now() - t0).toFixed(2));
    const trace = {
      schema: "void.script_trace.v1",
      event: "run",
      script_id: scriptId,
      author,
      intent: String(intent || "").slice(0, 140),
      code_hash: codeHash,
      reactive,
      ops_count: ops.length,
      ops: ops.slice(0, 20),
      duration_ms,
      ok,
      error,
      ts: new Date().toISOString(),
    };
    appendTrace(trace);

    return {
      ok,
      script_id: scriptId,
      reactive,
      result: returnValue ?? null,
      logs,
      ops_count: ops.length,
      duration_ms,
      ...(error ? { error } : {}),
    };
  }

  function stopAll() {
    for (const id of [...activeScripts.keys()]) stopScript(id, "shutdown");
  }

  return { runScript, stopScript, listScripts, readTraces, stopAll };
}
