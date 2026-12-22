/**
 * "Free the Model" — Sandboxed Reactive World Scripting Engine (`void_script`) + Replayable Traces
 *
 * Lets any agent or human script creative, reactive spatial behaviors inside Void
 * (wingman follow, patrol scouts, CI alerts, artifact beacons, counterfactual forks)
 * while logging every script execution + world delta as a structured JSONL trace
 * for World Simulator & JEPA analysis.
 *
 * Each script runs in its own process (script-sandbox.mjs), in an engine that knows nothing of the
 * machine. It can only ask for the operations in `world` below, and is killed if it does not answer.
 */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MAX_ACTIVE_SCRIPTS = 8;
const MAX_TTL_MS = 120_000;
const MIN_TICK_MS = 350;
const MAX_OPS_PER_TICK = 24;
const MAX_PROCESSES = 16;
const BOOT_MS = 8000;
const KILL_AFTER_MS = 1500; // the script stops itself after 80 ms, unless it is stuck inside one long operation

/** One script's process. `call(op, args)` answers its requests; what it returns must be plain data. */
function startSandbox(call, onExit) {
  // An empty environment: no keys or tokens to find in there.
  const proc = spawn(process.execPath, [path.join(import.meta.dirname, "script-sandbox.mjs")], {
    cwd: import.meta.dirname, env: {}, stdio: ["pipe", "pipe", "ignore"],
  });
  let pending = null; // the turn being waited for
  let ended = null; // why it is over
  let buf = "";

  function end(reason) {
    ended ??= reason;
    proc.kill("SIGKILL");
    settle({ ok: false, error: ended });
  }
  function settle(outcome) {
    const turn = pending;
    pending = null;
    if (!turn) return;
    clearTimeout(turn.timer);
    turn.resolve(outcome);
  }
  const tell = (msg) => { if (!ended) proc.stdin.write(JSON.stringify(msg) + "\n"); };

  function onLine(line) {
    const msg = JSON.parse(line);
    if (msg.done) return settle(msg.done);
    try {
      tell({ value: call(msg.op, msg.args) });
    } catch (err) {
      tell({ error: String(err?.message || err) });
    }
  }

  proc.stdin.on("error", () => {});
  let gone = false; // a process that never started may report only an error
  const over = (reason) => {
    end(reason);
    if (!gone) onExit();
    gone = true;
  };
  proc.on("error", (err) => over(`sandbox did not start: ${err.message}`));
  proc.on("exit", () => over("sandbox ended"));
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while (!ended && (nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      try { onLine(line); } catch { end("sandbox sent something unreadable"); }
    }
  });

  const wait = (ms, reason) => new Promise((resolve) => {
    if (ended) { resolve({ ok: false, error: ended }); return; }
    pending = { resolve, timer: setTimeout(() => end(reason), ms) };
  });
  const booted = wait(BOOT_MS, "sandbox did not start in time");
  return {
    busy: () => Boolean(pending),
    kill: () => end("stopped"),
    async run(msg) {
      const boot = await booted;
      if (!boot.ok) return boot;
      tell(msg);
      return wait(KILL_AFTER_MS, "Script execution timed out");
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
  let processes = 0; // running now, including scripts that do not repeat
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
    entry.sandbox.kill();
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

  async function runScript({ author = "agent", intent = "", code = "", ttl_ms = 20_000 } = {}) {
    const src = String(code || "").trim();
    if (!src) return { ok: false, status: 400, error: "script code required" };
    if (src.length > 16_000) return { ok: false, status: 400, error: "script exceeds 16KB limit" };
    if (processes >= MAX_PROCESSES) return { ok: false, status: 429, error: "too many scripts are running" };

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

    processes += 1;
    const sandbox = startSandbox((op, args) => {
      if (!Object.hasOwn(world, op)) throw new Error(`unknown op: ${op}`);
      return world[op](...args);
    }, () => { processes -= 1; });
    const { ok, error = null, result: returnValue } = await sandbox.run({ code: src });

    reactive &&= ok;
    if (!reactive) {
      sandbox.kill();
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
      entry.timer = setInterval(async () => {
        if (sandbox.busy()) return;
        opsInCurrentTurn = 0;
        entry.ticks += 1;
        const tick = await sandbox.run({ tick: entry.ticks });
        if (!tick.ok) stopScript(scriptId, `tick_error: ${tick.error}`);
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
