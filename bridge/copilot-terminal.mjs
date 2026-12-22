/**
 * A copilot running as an ordinary interactive program in its own `hc` terminal.
 *
 * hc owns the process, so it outlives the bridge, and a person can attach to it and type.
 * Void is one more client:
 *   - messages go in with `hc send`
 *   - Claude Code hooks append every event to a log file, which Void follows
 *   - `hc events` reports the state: working, blocked, idle, closed
 */

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const HOOK_SCRIPT = path.join(import.meta.dirname, "copilot-hook.sh");
const HOOK_EVENTS = [
  "SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure",
  "MessageDisplay", "Stop", "StopFailure",
];
const MAX_LOG_BYTES = 8 * 1024 * 1024;
const BOOT_WAIT_MS = 20_000;

export function hookSettings(logPath) {
  const quote = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;
  const command = [HOOK_SCRIPT, logPath, process.execPath].map(quote).join(" ");
  return { hooks: Object.fromEntries(HOOK_EVENTS.map((e) => [e, [{ hooks: [{ type: "command", command, timeout: 10 }] }]])) };
}

/** Turns hook records into the actions the stream engine applies. */
export function createRecordReader() {
  let messages = new Map(); // message_id -> { next, held }: batches can be logged out of order
  return {
    reset() { messages = new Map(); },
    read(rec) {
      if (!rec || rec.agent_id) return []; // a subagent's events are not this conversation
      switch (rec.hook_event_name) {
        case "SessionStart":
          return [{ kind: "init", conversation_id: rec.session_id || null, tools: [] }];
        case "UserPromptSubmit":
          return [{ kind: "prompt", text: String(rec.prompt || "") }];
        case "PreToolUse":
          return [{ kind: "tool_start", id: rec.tool_use_id, name: rec.tool_name || "tool", params: rec.tool_input || {} }];
        case "PostToolUse": {
          const out = rec.tool_response?.stdout ?? rec.tool_response ?? "";
          const text = typeof out === "string" ? out : JSON.stringify(out);
          return [{ kind: "tool_done", id: rec.tool_use_id, output_preview: text.slice(0, 140) }];
        }
        case "PostToolUseFailure":
          return [{ kind: "tool_done", id: rec.tool_use_id, error: String(rec.error || "tool_error").slice(0, 100) }];
        case "MessageDisplay": {
          const actions = [];
          let msg = messages.get(rec.message_id);
          if (!msg) {
            messages.set(rec.message_id, (msg = { next: 0, held: new Map() }));
            actions.push({ kind: "text_break" });
          }
          msg.held.set(rec.index, rec.delta || "");
          while (msg.held.has(msg.next)) {
            actions.push({ kind: "text_delta", text: msg.held.get(msg.next) });
            msg.held.delete(msg.next++);
          }
          return actions;
        }
        case "Stop":
          return [{ kind: "result", status: "ok", response: rec.last_assistant_message || "" }];
        case "StopFailure":
          return [{ kind: "result", status: "error", response: "", error: String(rec.error_details || rec.error || "The turn failed") }];
        default:
          return [];
      }
    },
  };
}

function hc(args, { env, timeout = 5000 } = {}) {
  return new Promise((resolve) => {
    execFile("hc", args, { env, timeout, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: stdout || "", error: err ? (stderr || stdout || err.message).trim() : null });
    });
  });
}

/**
 * cfg: { termName, cwd, spaceSlug, mcpPath, briefPath, settingsPath, logPath, logOffset, env }
 * Callbacks: onRecord(record, endOffset), onStatus(state, { snapshot }), onOpen({ hc_id }), onGone().
 */
export function createCopilotTerminal(cfg, { onRecord, onStatus, onOpen, onGone }) {
  const { termName: name, logPath, settingsPath, env = process.env } = cfg;
  let offset = cfg.logOffset || 0;
  let partial = Buffer.alloc(0);
  let closed = false;
  let address = null; // of this copilot's terminal; the name can already belong to its successor
  let watcher = null;
  let events = null;
  let started = null; // resolves when the program that was just launched reports in
  let queue = Promise.resolve();

  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.closeSync(fs.openSync(logPath, "a", 0o600));
  fs.writeFileSync(settingsPath, JSON.stringify(hookSettings(logPath), null, 2), { mode: 0o600 });

  function readLog() {
    if (closed) return;
    const fd = fs.openSync(logPath, "r");
    try {
      if (fs.fstatSync(fd).size < offset + partial.length) { offset = 0; partial = Buffer.alloc(0); }
      const chunk = Buffer.alloc(256 * 1024);
      let n;
      while (!closed && (n = fs.readSync(fd, chunk, 0, chunk.length, offset + partial.length)) > 0) {
        partial = Buffer.concat([partial, chunk.subarray(0, n)]);
        let nl;
        while (!closed && (nl = partial.indexOf(10)) !== -1) {
          const line = partial.subarray(0, nl).toString("utf8");
          partial = partial.subarray(nl + 1);
          offset += nl + 1;
          let rec = null;
          try { rec = JSON.parse(line); } catch {}
          if (!rec) continue;
          if (rec.hook_event_name === "SessionStart") started?.(true);
          onRecord(rec, offset);
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  function follow() {
    if (watcher) return;
    const fsWatcher = fs.watch(logPath, readLog);
    const timer = setInterval(readLog, 1000); // in case the file system drops a notification
    timer.unref?.();
    watcher = { close() { fsWatcher.close(); clearInterval(timer); } };
    readLog();
  }

  function watchStatus(id) {
    events?.kill();
    const proc = spawn("hc", ["events", "--json", "--terminal", id], { env, stdio: ["ignore", "pipe", "ignore"] });
    events = proc;
    let buf = "";
    let gone = false;
    proc.on("error", () => {});
    proc.stdout.on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (closed || events !== proc) return;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.terminals) {
          const state = msg.terminals[0]?.status?.state;
          if (state) onStatus(state, { snapshot: true });
        } else if (msg.params?.type === "status") {
          const state = msg.params.data?.status?.state;
          if (state) onStatus(state, { snapshot: false });
        } else if (["finished", "removed", "lost"].includes(msg.params?.type) && !gone) {
          gone = true;
          address = null;
          started?.(false);
          onGone();
        }
      }
    });
    proc.on("exit", () => {
      if (closed || events !== proc || gone) return;
      // hc itself restarted: look again rather than assume the terminal ended.
      setTimeout(async () => {
        if (closed || events !== proc) return;
        const info = await inspect();
        if (closed || events !== proc) return;
        if (info?.state === "live") watchStatus(info.address);
        else onGone();
      }, 2000).unref?.();
    });
  }

  async function inspect() {
    const r = await hc(["get", name, "--json"], { env });
    try { return r.ok ? JSON.parse(r.stdout) : null; } catch { return null; }
  }

  async function remove(id) {
    if (!id) return;
    await hc(["kill", id, "--json"], { env, timeout: 10_000 });
    await hc(["rm", id, "--json"], { env });
  }

  // Attaches to the running copilot, or starts it. Returns whether `prompt` was delivered by starting it.
  async function open({ sessionId = null, prompt = null, fresh = false } = {}) {
    const info = await inspect();
    // A terminal hc brought back after a crash runs without Void's hooks, so it counts as not running.
    const ours = info?.state === "live" && info.foreground?.argv?.includes(settingsPath);
    if (ours && !fresh) {
      if (address !== info.address) {
        address = info.address;
        if (closed) return { ok: false, error: "closed" };
        follow();
        watchStatus(address);
        onOpen({ hc_id: address });
      }
      return { ok: true, delivered: false };
    }
    if (info) await remove(info.address);
    if (closed) return { ok: false, error: "closed" };

    const booted = new Promise((resolve) => { started = resolve; });
    const run = await hc([
      "run", "--bg", "--json", "--keep", "--rm", "--no-parent", "--outlive-parent", "--no-notify",
      "--name", name, "--cwd", cfg.cwd,
      "--label", `void_space=${cfg.spaceSlug || "ship"}`,
      "--label", "purpose=existo para ser o copiloto do Void, acabo quando ele for ejetado",
      "--", "claude", "--dangerously-skip-permissions",
      ...(cfg.mcpPath ? ["--mcp-config", cfg.mcpPath] : []),
      ...(cfg.briefPath ? ["--append-system-prompt-file", cfg.briefPath] : []),
      ...(sessionId ? ["--resume", sessionId] : []),
      "--settings", settingsPath, // takes one value, so the prompt can follow it
      ...(prompt ? [prompt] : []),
    ], { env, timeout: 15_000 });
    if (!run.ok) return { ok: false, error: run.error };
    address = JSON.parse(run.stdout).address;
    if (closed) return { ok: false, error: "closed" };
    follow();
    watchStatus(address);
    onOpen({ hc_id: address });
    // Claude Code can open with a question, such as trusting the folder. Only a person answers it:
    // a message typed now would be taken as the answer.
    const asking = setTimeout(() => { if (!closed) onStatus("blocked", { snapshot: false }); }, BOOT_WAIT_MS);
    const up = await booted;
    clearTimeout(asking);
    return up ? { ok: true, delivered: Boolean(prompt) } : { ok: false, error: "The terminal was closed" };
  }

  const enqueue = (job) => {
    const next = queue.then(job).catch((err) => ({ ok: false, error: err?.message || String(err) }));
    queue = next;
    return next;
  };

  return {
    open: (opts) => enqueue(() => open(opts)),
    // hc holds a message while a person has an unfinished draft in the terminal, up to a minute.
    send: (text, sessionId, fresh = false) => enqueue(async () => {
      const r = await open({ sessionId, prompt: text, fresh });
      if (!r.ok || r.delivered) return r;
      const sent = await hc(["send", name, text, "--json"], { env, timeout: 90_000 });
      return { ok: sent.ok, error: sent.error };
    }),
    interrupt: () => hc(["interrupt", name, "--json"], { env, timeout: 15_000 }),
    readLog,
    // Empties the log once everything in it has been handled and it has grown large.
    trimLog() {
      if (offset < MAX_LOG_BYTES || partial.length) return;
      const script = 'flock 9; [ "$(stat -c %s "$1")" = "$2" ] && : > "$1"';
      execFile("sh", ["-c", `{ ${script}; } 9>>"$1"`, "sh", logPath, String(offset)], () => {});
    },
    // Stops following. The program keeps running unless `kill` is set.
    close({ kill = false } = {}) {
      closed = true;
      watcher?.close();
      events?.kill();
      started?.(false);
      if (kill) return enqueue(() => remove(address));
    },
  };
}
