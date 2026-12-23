/**
 * A copilot running as an ordinary interactive program in its own `hc` terminal.
 *
 * hc owns the process, so it outlives the bridge, and a person can attach to it and type.
 * Void is one more client:
 *   - messages go in with `hc send`
 *   - the program's own log of its session, which Void follows, says what it does
 *   - `hc events` reports the state: working, blocked, idle, closed
 * What differs between the programs is in copilot-programs.mjs.
 */

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { COPILOT_PROGRAMS } from "./copilot-programs.mjs";

const HOOK_SCRIPT = path.join(import.meta.dirname, "copilot-hook.sh");
const STATUS_SCRIPT = path.join(import.meta.dirname, "copilot-status.sh");
const HOOK_EVENTS = [
  "SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure",
  "MessageDisplay", "Stop", "StopFailure",
];
const MAX_LOG_BYTES = 8 * 1024 * 1024;
const BOOT_WAIT_MS = 20_000;
const FIND_LOG_MS = 500;

const quote = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;

export function hookSettings(logPath, script = HOOK_SCRIPT, bun = process.execPath, events = HOOK_EVENTS) {
  const command = [script, logPath, bun].map(quote).join(" ");
  return { hooks: Object.fromEntries(events.map((e) => [e, [{ hooks: [{ type: "command", command, timeout: 10 }] }]])) };
}

/** Void's status line keeps the numbers the ship shows. The person's own status line still prints below it. */
export function statusSettings(statusPath, script = STATUS_SCRIPT, home = process.env.HOME || os.homedir()) {
  let own = null;
  try { own = JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "settings.json"), "utf8")).statusLine; } catch {}
  const command = [script, statusPath, own?.command].filter(Boolean).map(quote).join(" ");
  return { statusLine: { ...own, type: "command", command } };
}

// hc explains a failure as {"error":{"message","hint"}}.
function explain(text) {
  try {
    const { message, hint } = JSON.parse(text).error;
    return hint ? `${message} (${hint})` : message;
  } catch {
    return text;
  }
}

function hc(args, { env, timeout = 5000 } = {}) {
  return new Promise((resolve) => {
    execFile("hc", args, { env, timeout, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: stdout || "", error: err ? explain((stderr || stdout || err.message).trim()) : null });
    });
  });
}

/**
 * cfg: { copilotId, termName, cwd, spaceSlug, mcpPath, mcpUrl, briefPath, settingsPath, logPath, logOffset, env }
 * `statusPath`, for Claude Code only, is where its status line leaves the numbers of the session.
 * A caller that runs something else passes its own `program` (same shape as COPILOT_PROGRAMS), `purpose` label
 * and extra `settings`; with `single`, a program that is gone is never started again.
 * Callbacks: onRecord(record), onSession(id), onStatus(state, { snapshot }), onOpen({ hc_id }), onGone().
 */
export function createCopilotTerminal(cfg, { onRecord, onSession, onStatus, onOpen, onGone }) {
  const { termName: name, settingsPath, env = process.env } = cfg;
  const program = cfg.program || COPILOT_PROGRAMS[cfg.copilotId];
  const purpose = cfg.purpose || "existo para ser o copiloto do Void, acabo quando ele for ejetado";
  let logPath = cfg.logPath || null;
  let offset = cfg.logOffset || 0;
  let partial = Buffer.alloc(0);
  let closed = false;
  let address = null; // of this copilot's terminal; the name can already belong to its successor
  let pid = null;
  let createdMs = 0;
  let watcher = null;
  let finder = null;
  let events = null;
  let boot = null; // { resolve, prompted, status }: the program that was just launched
  let queue = Promise.resolve();

  if (program.hooks) {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.closeSync(fs.openSync(logPath, "a", 0o600));
    // Only the copilot's own subagents have a card, so only they are told what to write on it. Only its questions come to the owner's page (questions.mjs).
    const events = cfg.program ? HOOK_EVENTS : [...HOOK_EVENTS, "SubagentStart", "PermissionRequest"];
    fs.writeFileSync(settingsPath, JSON.stringify({ ...cfg.settings, ...hookSettings(logPath, HOOK_SCRIPT, process.execPath, events), ...(cfg.statusPath ? statusSettings(cfg.statusPath) : {}) }, null, 2), { mode: 0o600 });
  }

  function readLog() {
    if (closed || !logPath) return;
    const file = logPath;
    let fd;
    try { fd = fs.openSync(file, "r"); } catch { return; } // its owner moved or deleted it
    try {
      if (fs.fstatSync(fd).size < offset + partial.length) { offset = 0; partial = Buffer.alloc(0); }
      const chunk = Buffer.alloc(256 * 1024);
      let n;
      while (!closed && file === logPath && (n = fs.readSync(fd, chunk, 0, chunk.length, offset + partial.length)) > 0) {
        partial = Buffer.concat([partial, chunk.subarray(0, n)]);
        let nl;
        while (!closed && (nl = partial.indexOf(10)) !== -1) {
          const line = partial.subarray(0, nl).toString("utf8");
          partial = partial.subarray(nl + 1);
          offset += nl + 1;
          let rec = null;
          try { rec = JSON.parse(line); } catch {}
          if (!rec) continue;
          if (rec.hook_event_name === "SessionStart") ready(true);
          onRecord(rec);
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  function follow() {
    watcher?.close();
    watcher = null;
    const fsWatcher = fs.watch(logPath, readLog);
    const timer = setInterval(readLog, 1000); // in case the file system drops a notification
    timer.unref?.();
    watcher = { close() { fsWatcher.close(); clearInterval(timer); } };
    readLog();
  }

  // The program chooses its own log, and changes it when a person starts another conversation in it.
  function findLog() {
    if (closed || !pid) return;
    const found = program.findLog(pid);
    if (!found || (found.path === logPath && watcher)) return;
    if (found.path !== logPath) {
      readLog();
      const { birthtimeMs, size } = fs.statSync(found.path);
      logPath = found.path;
      // An older conversation was reopened: what it already holds is not news.
      offset = birthtimeMs >= createdMs - 2000 ? 0 : size;
      partial = Buffer.alloc(0);
    }
    onSession(found.sessionId);
    ready(true);
    follow();
  }

  function followProgram(info) {
    pid = info?.pid || null;
    createdMs = info?.created_ms || Date.now();
    if (!program.findLog) return follow();
    clearInterval(finder);
    // These files belong to the program: one can vanish between two steps. The next look sorts it out.
    const look = () => { try { findLog(); } catch {} };
    finder = setInterval(look, FIND_LOG_MS);
    finder.unref?.();
    look();
  }

  function ready(ok) {
    if (!boot) return;
    const { resolve, status } = boot;
    boot = null;
    resolve(ok);
    if (ok && status) onStatus(status, { snapshot: false });
  }

  function gotStatus(state, snapshot) {
    // Programs report a few states while they start. They say nothing about a turn.
    if (boot && !program.hooks) {
      boot.status = state;
      if (!boot.prompted && (state === "idle" || state === "done")) ready(true);
      return;
    }
    onStatus(state, { snapshot });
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
          if (state) gotStatus(state, true);
        } else if (msg.params?.type === "status") {
          const state = msg.params.data?.status?.state;
          if (state) gotStatus(state, false);
        } else if (["finished", "removed", "lost"].includes(msg.params?.type) && !gone) {
          gone = true;
          ended();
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
        // hc can bring a terminal back without what Void started it with: that is not the program.
        if (info?.state === "live" && (!cfg.single || isOurs(info))) watchStatus(info.address);
        else ended();
      }, 2000).unref?.();
    });
  }

  function ended() {
    clearInterval(finder);
    readLog();
    address = null;
    pid = null;
    ready(false);
    onGone();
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

  // Is this the program Void started? After a crash hc brings a terminal back without Void's settings.
  function isOurs(info) {
    if (info?.state !== "live") return false;
    if (program.hooks) return Boolean(info.foreground?.argv?.includes(settingsPath));
    return Boolean(info.status?.app) && (!info.foreground || info.foreground.pid === info.pid);
  }

  // Attaches to the running copilot, or starts it. Returns whether `prompt` was delivered by starting it.
  async function open({ sessionId = null, prompt = null, fresh = false, attachOnly = false } = {}) {
    const info = await inspect();
    if (!fresh && isOurs(info)) {
      if (address !== info.address) {
        address = info.address;
        if (closed) return { ok: false, error: "closed" };
        followProgram(info);
        watchStatus(address);
        onOpen({ hc_id: address });
      }
      return { ok: true, delivered: false };
    }
    if (attachOnly) return { ok: false, error: "not running" };
    if (info) await remove(info.address);
    if (closed) return { ok: false, error: "closed" };

    const first = program.takesPrompt ? prompt : null;
    const run = await hc([
      "run", "--bg", "--json", "--keep", "--rm", "--no-parent", "--outlive-parent", "--no-notify",
      "--name", name, "--cwd", cfg.cwd,
      "--label", `void_space=${cfg.spaceSlug || "ship"}`,
      "--label", `purpose=${purpose}`,
      "--", ...program.argv(cfg, { sessionId, prompt: first }),
    ], { env, timeout: 15_000 });
    if (!run.ok) return { ok: false, error: run.error };
    address = JSON.parse(run.stdout).address;
    if (closed) return { ok: false, error: "closed" };
    const booted = new Promise((resolve) => { boot = { resolve, prompted: Boolean(first), status: null }; });
    watcher?.close();
    watcher = null;
    followProgram(await inspect());
    watchStatus(address);
    onOpen({ hc_id: address });
    // A program can open with a question, such as trusting the folder. Only a person answers it:
    // a message typed now would be taken as the answer.
    const asking = setTimeout(() => { if (!closed) onStatus("blocked", { snapshot: false }); }, BOOT_WAIT_MS);
    const up = await booted;
    clearTimeout(asking);
    return up ? { ok: true, delivered: Boolean(first), started: true } : { ok: false, error: "The terminal was closed" };
  }

  // hc holds a message while a person has an unfinished draft in the terminal, up to a minute.
  async function type(text) {
    for (let tries = 0; ; tries++) {
      const sent = await hc(["send", name, text, "--json"], { env, timeout: 90_000 });
      if (sent.ok || tries >= 20 || !/still starting/.test(sent.error)) return { ok: sent.ok, error: sent.error };
      await new Promise((r) => setTimeout(r, 700));
    }
  }

  async function screen() {
    const r = address ? await hc(["read", address, "--json"], { env }) : null;
    try { return r?.ok ? JSON.parse(r.stdout).text : null; } catch { return null; }
  }

  /**
   * Presses one key at once, when `may(screen)` says yes twice in a row. `hc keys` would not do: it holds a key back while somebody types,
   * and lets go of it later, when another question may stand there. Returns whether it was pressed.
   */
  async function press(key, may) {
    const info = await inspect();
    if (!address || info?.address !== address || !isOurs(info)) return false;
    let painted, asked = false;
    const there = new Promise((r) => { painted = r; });
    const view = Bun.spawn(["hc", "attach", address], {
      env: { ...env, TERM: "xterm-256color" },
      terminal: { cols: info.cols || 200, rows: info.rows || 120, data(tty, bytes) {
        if (asked) return painted(true);
        // hc first asks what kind of terminal this is, and waits half a second when nobody says.
        if (Buffer.from(bytes).includes("\x1b[c")) { asked = true; tty.write("\x1b[?62c"); }
      } },
    });
    try {
      if (!(await Promise.race([there, view.exited.then(() => false), new Promise((r) => setTimeout(r, 3000, false))]))) return false;
      for (let look = 0; look < 2; look++) {
        if (look) await new Promise((r) => setTimeout(r, 150));
        const text = await screen();
        if (closed || text === null || !may(text)) return false;
      }
      view.terminal.write(key);
      await new Promise((r) => setTimeout(r, 60)); // hc passes it on before it is ended
      return true;
    } finally {
      view.kill();
    }
  }

  const enqueue = (job) => {
    const next = queue.then(job).catch((err) => ({ ok: false, error: err?.message || String(err) }));
    queue = next;
    return next;
  };

  return {
    open: (opts) => enqueue(() => open(opts)),
    send: (text, sessionId, fresh = false) => enqueue(async () => {
      const earlier = logPath;
      const r = await open({ sessionId, prompt: text, fresh, attachOnly: cfg.single });
      if (!r.ok || r.delivered) return r;
      // Closed by a person, and unable to resume: tell the new one where the conversation is.
      const lost = r.started && !program.resumes && earlier && !fresh;
      return type(lost ? `You are taking over a conversation whose program was closed. Its log: ${earlier}. Your brief: ${cfg.briefPath}. Read both, then answer this: ${text}` : text);
    }),
    // In the same queue: hc can hold a message for a moment, and a stop that overtakes it stops nothing.
    interrupt: () => enqueue(() => hc(["interrupt", name, "--json"], { env, timeout: 15_000 })),
    // Not in the queue: a message that hc holds back must not keep an answer waiting.
    screen,
    press,
    position: () => ({ path: logPath, offset }),
    // Empties Void's own hook log once it is all handled and has grown large. Never a program's own log.
    trimLog() {
      if (!program.hooks || offset < MAX_LOG_BYTES || partial.length) return;
      const script = 'flock 9; [ "$(stat -c %s "$1")" = "$2" ] && : > "$1"';
      execFile("sh", ["-c", `{ ${script}; } 9>>"$1"`, "sh", logPath, String(offset)], () => {});
    },
    // Stops following. The program keeps running unless `kill` is set.
    close({ kill = false } = {}) {
      closed = true;
      watcher?.close();
      events?.kill();
      clearInterval(finder);
      ready(false);
      // A single program owns its name, so it can be removed even after Void lost its address.
      if (kill) return enqueue(() => remove(address || (cfg.single ? name : null)));
    },
  };
}
