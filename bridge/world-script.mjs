/**
 * "Free the Model" — Sandboxed Reactive World Scripting Engine (`void_script`) + Replayable Traces
 *
 * Lets any agent or human script creative, reactive spatial behaviors inside Void
 * (wingman follow, patrol scouts, CI alerts, artifact beacons, counterfactual forks)
 * while logging every script execution + world delta as a structured JSONL trace
 * for World Simulator & JEPA analysis.
 *
 * Scripts run in QuickJS, a separate JavaScript engine compiled to WebAssembly. No object of
 * this process ever enters it: the one bridge is `__call(op, json)`, which carries text both ways.
 * (`node:vm` shares objects with the host, so one `x.constructor(...)` reaches the whole machine.)
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import quickjs from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";

const MAX_ACTIVE_SCRIPTS = 8;
const MAX_TTL_MS = 120_000;
const MIN_TICK_MS = 350;
const EXEC_TIMEOUT_MS = 80;
const MAX_OPS_PER_TICK = 24;
const MAX_MEMORY_BYTES = 16 * 1024 * 1024;
const MAX_STACK_BYTES = 256 * 1024;
const MAX_ARGS_CHARS = 64_000;

const QuickJS = await newQuickJSWASMModuleFromVariant(quickjs);

// Runs inside the sandbox before the script: builds `world` on top of `__call`.
const PRELUDE = `(() => {
  const call = __call, { parse, stringify } = JSON;
  delete globalThis.__call;
  const op = (name) => (...args) => {
    const out = call(name, stringify(args));
    return out === undefined ? undefined : parse(out);
  };
  let tick = null;
  const world = { me: op("me")() };
  for (const name of ["sense", "fly", "follow", "dock", "talk", "dropArtifact", "fork", "defineType", "upsertObject",
    "node", "setAppearance", "postMessage", "propose", "vote", "linkPeer"]) world[name] = op(name);
  world.on = (event, fn, opts) => {
    if (event !== "tick" || typeof fn !== "function") throw new Error("world.on supports ('tick', fn, { interval_ms })");
    op("on")(opts);
    tick = fn;
  };
  world.log = (...args) => { op("log")(args.map((a) => (typeof a === "string" ? a : String(stringify(a)))).join(" ")); };
  const fixed = (name, value) => Object.defineProperty(globalThis, name, { value });
  fixed("world", Object.freeze(world));
  fixed("__tick", (n) => { tick(n); });
  fixed("__json", (value) => stringify(value));
})()`;

// `macro: false` matters: a macro import would run a file from disk here, outside the sandbox.
function transpileTypeScript(src) {
  if (typeof globalThis.Bun !== "undefined" && typeof globalThis.Bun.Transpiler === "function") {
    const transpiler = new globalThis.Bun.Transpiler({ loader: "ts", macro: false });
    return transpiler.transformSync(src);
  }
  return src;
}

/** One script's own engine. `call(op, args)` answers its requests; what it returns must be plain data. */
function createSandbox(call) {
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(MAX_MEMORY_BYTES);
  runtime.setMaxStackSize(MAX_STACK_BYTES);
  let deadline = 0;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  const ctx = runtime.newContext();

  function unwrap(result) {
    if (!result.error) return result.value;
    const err = result.error.consume((h) => ctx.dump(h));
    const message = String(err?.message ?? err);
    throw new Error(message === "interrupted" ? `Script execution timed out after ${EXEC_TIMEOUT_MS}ms` : message);
  }

  function evaluate(code, filename) {
    deadline = Date.now() + EXEC_TIMEOUT_MS;
    const text = unwrap(ctx.evalCode(code, filename)).consume((h) => (ctx.typeof(h) === "string" ? ctx.getString(h) : undefined));
    const jobs = runtime.executePendingJobs(200); // what comes after an `await`
    if (jobs.error) unwrap(jobs);
    jobs.dispose?.();
    return text;
  }

  const host = ctx.newFunction("__call", (opHandle, argsHandle) => {
    const json = ctx.getString(argsHandle);
    if (json.length > MAX_ARGS_CHARS) throw new Error("arguments too large");
    // JSON has no undefined: a skipped argument arrives as null.
    const args = JSON.parse(json).map((a) => (a === null ? undefined : a));
    const out = JSON.stringify(call(ctx.getString(opHandle), args));
    return out === undefined ? ctx.undefined : ctx.newString(out);
  });
  ctx.setProp(ctx.global, "__call", host);
  host.dispose();
  evaluate(PRELUDE, "prelude.js");

  return {
    evaluate,
    dispose() {
      ctx.dispose();
      runtime.dispose();
    },
  };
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
  const activeScripts = new Map(); // script_id -> { id, author, intent, started_at, expires_at, ticks, timer, sandbox }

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
    entry.sandbox.dispose();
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
    let reactive = false;
    let tickIntervalMs = 600;
    let opsInCurrentTurn = 0;

    function guardOp(opName, detail) {
      opsInCurrentTurn += 1;
      if (opsInCurrentTurn > MAX_OPS_PER_TICK) {
        throw new Error(`op budget exceeded (${MAX_OPS_PER_TICK}/tick)`);
      }
      ops.push({ op: opName, detail: typeof detail === "string" ? detail.slice(0, 200) : detail });
    }

    const world = {
      me: () => author,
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
      on: (opts = {}) => {
        reactive = true;
        tickIntervalMs = Math.max(MIN_TICK_MS, Math.min(10_000, Number(opts.interval_ms) || 600));
        guardOp("on_tick", { interval_ms: tickIntervalMs });
      },
      log: (line) => {
        if (logs.length < 30) logs.push(String(line).slice(0, 2000));
      },
    };

    let sandbox = null;
    let returnValue = null;
    let ok = true;
    let error = null;

    try {
      const jsBody = transpileTypeScript(src);
      sandbox = createSandbox((op, args) => {
        if (!Object.hasOwn(world, op)) throw new Error(`unknown op: ${op}`);
        return world[op](...args);
      });
      const json = sandbox.evaluate(`__json((function(){\n"use strict";\n${jsBody}\n})())`, `${scriptId}.void.ts`);
      if (json !== undefined) returnValue = JSON.parse(json);
    } catch (e) {
      ok = false;
      error = e?.message || String(e);
    }

    reactive &&= ok;
    if (!reactive) {
      sandbox?.dispose();
    } else {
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
        sandbox,
      };
      entry.timer = setInterval(() => {
        opsInCurrentTurn = 0;
        entry.ticks += 1;
        try {
          sandbox.evaluate(`__tick(${entry.ticks})`, "tick.js");
        } catch (err) {
          stopScript(scriptId, `tick_error: ${err?.message || err}`);
        }
      }, tickIntervalMs);
      entry.ttlTimer = setTimeout(() => stopScript(scriptId, "ttl_expired"), clampedTtl);
      entry.timer.unref?.();
      entry.ttlTimer.unref?.();
      activeScripts.set(scriptId, entry);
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
