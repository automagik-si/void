/**
 * What `hc` knows of every terminal, on this computer and on the paired ones: one stream that begins with all of them and then
 * tells each change (`hc events`). Nothing here asks `hc` in a loop. It says something every 15 seconds; silent for longer, it is started anew.
 */
import { execFile, spawn } from "node:child_process";
import readline from "node:readline";
import { shellsAfter } from "./at-work.mjs";

const SILENT_MS = 40_000, AGAIN_MS = 30_000;
const KEPT = ["address", "name", "labels", "title", "turn", "status", "status_ms", "cols", "parent", "notify", "records", "cwd"];
const pick = (t) => Object.fromEntries(KEPT.map((k) => [k, t[k] ?? null]));

/**
 * `onChange(terminal, before, how)`: how it is now, null when it is gone, with `how.reason` if `hc` said that it ended; `before` is null for a new one. `onAll(terminals)`: the list was
 * told whole, at the start and after a gap. `onBeat()`: `hc` is still there. `onAway()`: it is not, so nothing is known now.
 */
export function createHcLive({ env = process.env, start = () => spawn("hc", ["events", "--json"], { env, stdio: ["ignore", "pipe", "ignore"] }), onChange = () => {}, onAll = () => {}, onBeat = () => {}, onAway = () => {}, silentMs = SILENT_MS, againMs = 1000 } = {}) {
  let all = new Map(), here = false, child = null, silence = null, again = null, wait = againMs, closed = false;

  const isLive = (t) => !t.state || t.state === "live";
  function whole(terminals) {
    const before = all;
    all = new Map(terminals.filter(isLive).map((t) => [t.address, pick(t)]));
    here = true;
    onAll([...all.values()]);
    for (const [address, t] of before) if (!all.has(address)) onChange(null, t);
    for (const [address, t] of all) onChange(t, before.get(address) ?? null);
  }
  function change({ terminal: address, type, data }) {
    if (!address) return;
    const before = all.get(address) ?? null;
    if (["finished", "removed", "lost"].includes(type)) { all.delete(address); if (before) onChange(null, before, { reason: type === "finished" ? data?.reason ?? null : type }); return; }
    const told = { created: data, restarted: { ...data, state: null }, status: data, title: data, labels: data, size: data, turn: { turn: data?.turn } }[type];
    if (!told || (!before && !["created", "restarted"].includes(type))) return;
    const now = { ...(before ?? pick({ address })), ...Object.fromEntries(KEPT.filter((k) => told[k] !== undefined && k !== "address").map((k) => [k, told[k]])) };
    // Since when its turn is over while it still says "working". Of one that said so before Void listened, nobody knows.
    now.over_ms = !shellsAfter(now) ? null : before && shellsAfter(before) ? before.over_ms : Date.now();
    all.set(address, now);
    onChange(now, before);
  }
  function hear(line) {
    clearTimeout(silence);
    silence = setTimeout(() => child?.kill("SIGKILL"), silentMs);
    silence.unref?.();
    let e;
    try { e = JSON.parse(line); } catch { return; }
    wait = againMs;
    if (e.terminals) whole(e.terminals);
    else if (e.method === "missed") whole(e.params?.terminals ?? []);
    else if (e.method === "heartbeat") onBeat();
    else if (e.method === "event") change(e.params ?? {});
  }
  function run() {
    if (closed) return;
    let ended = false;
    const mine = (child = start());
    const over = () => {
      if (ended) return;
      ended = true;
      clearTimeout(silence);
      if (closed || child !== mine) return;
      child = null;
      if (here) { here = false; onAway(); }
      again = setTimeout(run, wait);
      again.unref?.();
      wait = Math.min(wait * 2, AGAIN_MS);
    };
    mine.on("error", over);
    mine.on("close", over);
    readline.createInterface({ input: mine.stdout }).on("line", (line) => { if (child === mine) hear(line); });
  }
  run();
  return {
    /** Null while `hc` does not answer: that is not the same as nothing running. */
    get: (address) => (here ? all.get(address) ?? null : null),
    all: () => (here ? [...all.values()] : null),
    close() { closed = true; clearTimeout(silence); clearTimeout(again); child?.kill(); child = null; },
  };
}

const hc = (args, env, timeout = 5000) => new Promise((done) => execFile("hc", args, { env, timeout, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }, (err, out) => { try { done(err ? null : JSON.parse(out)); } catch { done(null); } }));

/** Puts a file beside a terminal, on that terminal's own computer. `hc` types nothing: the words name it. Gives { ok, path, at }, or { ok: false, kind } in the words of `hc`. */
export const putBeside = (address, file, env = process.env) => new Promise((done) => execFile("hc", ["put", address, file, "--json"], { env, timeout: 300_000, encoding: "utf8" }, (err, out, said) => {
  try {
    if (!err) return done({ ok: true, path: JSON.parse(out).path, at: address });
    const { kind, message } = JSON.parse(said || out).error;
    done({ ok: false, kind: /at most .* per put/.test(message) ? "too_large" : kind });
  } catch { done({ ok: false, kind: "failed" }); }
}));

/** What stands on a terminal's screen now, or null. */
export const screenOf = async (address, env = process.env) => (await hc(["read", address, "--json"], env))?.text ?? null;

/**
 * Presses one key at once, when `may(screen)` says yes twice in a row. `hc keys` would not do: it holds a key back while somebody types,
 * and lets go of it later, when another question may stand there. Returns whether it was pressed.
 */
export async function pressIn(address, key, may, { env = process.env, isIt = () => true } = {}) {
  const info = await hc(["get", address, "--json"], env);
  if (!info || info.address !== address || !isIt(info)) return false;
  let painted, asked = false;
  const there = new Promise((r) => { painted = r; });
  // As large as it is, so that it is not drawn anew.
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
      const text = await screenOf(address, env);
      if (text === null || !may(text)) return false;
    }
    view.terminal.write(key);
    await new Promise((r) => setTimeout(r, address.includes("/") ? 400 : 60)); // hc passes it on before it is ended
    return true;
  } finally {
    view.kill();
  }
}
