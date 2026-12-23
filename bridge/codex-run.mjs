/**
 * Runs Codex inside a purpose's walls and copies what it logs to the one file Void follows.
 *
 *   bun codex-run.mjs LOG MARK codex …
 *
 * Codex names its own log (CODEX_HOME/sessions/…/rollout-*.jsonl), and Void cannot look for it from outside.
 * MARK is not used: it is how Void knows its own terminal by its command line.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** `copy()` appends every whole line that is new. A helper agent's log is not this conversation, and is left out. */
export function createCopier(sessions, log) {
  const files = new Map(); // path -> { at, skip }
  const emit = (line) => fs.appendFileSync(log, `${line}\n`, { mode: 0o600 });

  function read(file) {
    const f = files.get(file) || { at: 0, skip: null };
    files.set(file, f);
    if (f.skip) return;
    const fd = fs.openSync(file, "r");
    let news;
    try {
      const { size } = fs.fstatSync(fd);
      if (size <= f.at) return;
      const buf = Buffer.alloc(size - f.at);
      news = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, f.at));
    } finally { fs.closeSync(fd); }
    const end = news.lastIndexOf(10);
    if (end === -1) return;
    for (const line of news.toString("utf8", 0, end).split("\n")) {
      if (f.skip === null) { // the first line says whose log it is
        let meta = {};
        try { meta = JSON.parse(line).payload || {}; } catch {}
        f.skip = Boolean(meta.thread_source === "subagent" || meta.source?.subagent);
        if (f.skip) return;
        // What tells Void that the program is up, as Claude Code's own hook does.
        emit(JSON.stringify({ hook_event_name: "SessionStart", session_id: meta.id || null }));
      }
      if (line) emit(line);
    }
    f.at += end + 1;
  }

  return function copy() {
    let names;
    try { names = fs.readdirSync(sessions, { recursive: true }); } catch { return; } // none yet
    for (const n of names.map(String).filter((n) => /(^|\/)rollout-[^/]*\.jsonl$/.test(n)).sort()) {
      try { read(path.join(sessions, n)); } catch {} // the next look sorts it out
    }
  };
}

if (import.meta.main) {
  const [log, , file, ...args] = process.argv.slice(2);
  const copy = createCopier(path.join(process.env.CODEX_HOME, "sessions"), log);
  process.on("SIGINT", () => {}); // meant for Codex
  const child = spawn(file, args, { stdio: "inherit" });
  for (const signal of ["SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
  setInterval(copy, 100);
  const end = (code) => { copy(); process.exit(code); };
  child.on("error", (err) => { console.error(err.message); end(1); });
  child.on("exit", (code) => end(code ?? 1));
}
