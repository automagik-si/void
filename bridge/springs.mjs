/**
 * Springs: small programs that bring data into the river (river.mjs, docs/RIVER.md). One is a thing of kind `spring`, which only the owner or
 * their copilot can write, or a file in springs/, which is the same and comes with Void; a thing with that id takes the file's place.
 *
 * Each has a process of its own (spring-run.mjs) while somebody looks at a name of it, held by bwrap and a systemd scope (spring-box.mjs).
 * Without these two none runs.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { NOBODY } from "../web/app/src/lease.ts";
import { canHold, held, HOME, RUN_DIR, SHIPPED, sweep } from "./spring-box.mjs";

const LINE = 1024 * 1024, SAID = 4000, STEADY = 60_000, LONGEST = 300_000;
const MUCH = 8 * 1024 * 1024, EACH = 200, WHILE = 10_000; // so much it may say in so many ms, and each line counts as so much more: to read that costs Void about 1% of a processor
const CODE = 64 * 1024, ID = /^[a-z][a-z0-9-]{0,40}$/;

/** The kind, as the world knows it. */
export const SPRING = {
  label: "Spring", private: true,
  schema: { type: "object", required: ["code"], properties: {
    title: { type: "string", maxLength: 80 }, says: { type: "string", maxLength: 400 }, examples: { type: "array", maxItems: 8, items: { type: "string", maxLength: 300 } },
    code: { type: "string", maxLength: CODE },
    uses: { type: "array", maxItems: 8, items: { type: "string", maxLength: 80 } }, sees: { type: "array", maxItems: 16, items: { type: "string", maxLength: 300 } }, secrets: { type: "array", maxItems: 8, items: { type: "string", maxLength: 80 } },
    net: {}, // true: the open internet; a list of "host:port": only these, also on this computer; the world's schemas have no word for "one of two", so held() looks at it
    for: { enum: ["managers", "everybody"] }, off: { type: "boolean" },
  } },
};

/** `things()`: [{ id, data }] of the kind. `closed`: the ports of Void, which no spring reaches. `start(spring)` gives { child, dir }: how a process is begun; `door`: the program that is the way out. Tests replace both. */
export function createSprings({ river, things = () => [], stateDir, shipped = SHIPPED, closed = [], holds = canHold, door, start = null, pauses = 1000, idle = 60_000, beat = 5000, silence = 10_000 }) {
  const running = new Map(); // id -> its process, and the names it was asked for
  const known = new Map(); // id -> what it was when it was last looked at, as text
  const troubles = new Map(); // id -> { why, at }
  let able = start ? Promise.resolve(true) : null, asked = 0;
  const clean = start ? null : sweep(stateDir).catch((err) => console.error(`[springs] ${err.message}`)); // before the first of its own

  const files = () => { try { return JSON.parse(fs.readFileSync(path.join(shipped, "springs.json"), "utf8")); } catch { return {}; } };
  function get(id) {
    if (!ID.test(id)) return null;
    const own = things().find((t) => t.id === id);
    if (own) return own.data.off ? null : { ...own.data, id, own: true };
    const all = files();
    if (!Object.hasOwn(all, id)) return null;
    try { return { ...all[id], id, own: false, code: fs.readFileSync(path.join(shipped, `${id}.mjs`), "utf8") }; } catch { return null; }
  }
  /** Whether there is one by this name, also one that is off. */
  const has = (id) => things().some((t) => t.id === id) || Object.hasOwn(files(), id);
  /** Only the keys that it names, from a file that only Void reads. */
  function secretsOf({ secrets: wanted = [] }) {
    const out = {};
    let text = "";
    try { text = wanted.length ? fs.readFileSync(path.join(stateDir, "spring-secrets.env"), "utf8") : ""; } catch { /* said below */ }
    for (const name of wanted) {
      const line = text.split("\n").find((l) => l.startsWith(`${name}=`));
      if (!line) throw new Error(`Its key ${name} is not there yet`);
      out[name] = line.slice(name.length + 1).trim();
    }
    return out;
  }
  const hides = (one, text) => Object.values(one.secrets ?? {}).some((s) => s.length > 3 && (text.includes(s) || text.includes(JSON.stringify(s).slice(1, -1))));
  function trouble(one, why) { troubles.set(one.id, { why: hides(one, why) ? "What it said has a key in it, and is not kept." : why.slice(-2000), at: new Date().toISOString() }); }

  const tell = (one, m) => { try { one.child?.stdin.write(`${JSON.stringify(m)}\n`); } catch { /* it ended, which is heard below */ } };
  const all = (one, why) => { for (const x of one.names.values()) x.lost(why); };

  const later = (one, ms) => { one.waits = true; one.again = setTimeout(() => { one.waits = false; void run(one); }, ms); one.again.unref?.(); };
  async function run(one) {
    if (one.starting || one.child || !one.names.size || running.get(one.id) !== one) return;
    one.starting = true;
    try {
      if (!able || (!(await able) && Date.now() - asked > 50_000)) { asked = Date.now(); able = holds(); } // they may come later
      const can = await able;
      await clean;
      if (running.get(one.id) !== one) return;
      if (!can) { all(one, "This computer has not what holds a spring (bwrap and systemd)"); return later(one, 60_000); }
      const spring = get(one.id);
      if (!spring) return all(one, `${NOBODY} “${one.id}”`);
      let begun;
      try {
        one.secrets = secretsOf(spring);
        begun = start ? start(spring) : (({ command, args, dir, at, fds, close }) => { try { return { dir, at, child: spawn(command, args, { stdio: ["pipe", "pipe", "pipe", ...fds], env: { PATH: process.env.PATH, HOME, XDG_RUNTIME_DIR: RUN_DIR, ...(process.env.DBUS_SESSION_BUS_ADDRESS && { DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS }) } }) }; } finally { close(); } })(held(spring, { stateDir, closed, door }));
      } catch (err) { trouble(one, err.message); all(one, err.message); return later(one, 30_000); }
      const { child, dir, at } = begun;
      Object.assign(one, { child, at, began: Date.now(), heard: Date.now(), said: "", ready: false });
      let rest = "", ended = false, why = "What reads it stopped", much = 0, from = Date.now();
      const stop = (words, trouble) => { why = words; one.said = trouble ?? `${one.said.slice(-1000)}\n${words}.`; child.stdout.destroy(); child.stderr.destroy(); child.kill("SIGKILL"); };
      /** One that prints without end would cost Void more than it takes itself. */
      const tooMuch = (n) => { const t = Date.now(); if (t - from > WHILE) { from = t; much = 0; } much += n; if (much > MUCH && !child.killed) stop("What reads it said more than Void takes"); return child.killed; };
      const over = () => {
        if (ended) return;
        ended = true;
        clearInterval(one.beat);
        if (at) fs.rmSync(at, { force: true });
        if (one.child !== child) return;
        one.child = null;
        if (running.get(one.id) !== one) return;
        if (one.said) trouble(one, one.said);
        one.fails = Date.now() - one.began > STEADY ? 0 : one.fails + 1;
        one.why = why;
        river.forgets(one.id);
        for (const [, x] of one.names) for (const release of x.lives.values()) release();
        for (const [, x] of one.names) x.lives.clear();
        all(one, why);
        later(one, Math.min(LONGEST, (pauses * 2 ** one.fails) / 2));
      };
      child.on("error", over); child.on("close", over); child.stdin.on("error", () => {});
      child.stderr.on("data", (d) => { if (!tooMuch(d.length)) one.said = (one.said + d).slice(-SAID); });
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (text) => {
        if (one.child !== child) return;
        const lines = (rest + text).split("\n");
        if (tooMuch(text.length + lines.length * EACH)) return;
        rest = lines.pop();
        if (rest.length > LINE) return stop("What reads it said more at once than Void takes");
        for (const line of lines) { let m; try { m = JSON.parse(line); } catch { continue; } one.heard = Date.now(); hear(one, m, line, stop); }
      });
      one.beat = setInterval(() => { if (Date.now() - one.heard > silence) { one.said += "\nIt did not answer any more, and was ended."; child.kill("SIGKILL"); } else tell(one, { ping: 1 }); }, beat);
      one.beat.unref?.();
      tell(one, { id: one.id, dir, code: spring.code, secrets: one.secrets });
      for (const [n, x] of one.names) tell(one, { open: n, ask: x.ask });
    } finally { one.starting = false; }
  }

  function hear(one, m, line, stop) {
    if (m.ready) { one.ready = true; troubles.delete(one.id); return; }
    if (m.bad) return stop("The program that reads it does not work", String(m.bad)); // what it needs may be there later, so it is begun again as one that fell
    const x = one.names.get(m.n);
    if (!x) return;
    if (hides(one, line)) { trouble(one, "It told a value that has a key in it."); return x.lost("It has a key in it, which nobody is shown"); }
    if (m.trouble) trouble(one, m.trouble);
    if (typeof m.lost === "string") x.lost(m.lost);
    else if (typeof m.live === "string") x.lives.set(m.k, x.live(m.live, (value, s) => tell(one, { n: m.n, k: m.k, value, at: s.at })));
    else if (m.live === null) { x.lives.get(m.k)?.(); x.lives.delete(m.k); }
    else if ("value" in m) x.tell(m.value, { ...("for" in m && { for: m.for === "good" ? Infinity : m.for }), ...("at" in m && { at: m.at }) });
  }
  function end(one) { clearTimeout(one.again); clearTimeout(one.rests); clearInterval(one.beat); running.delete(one.id); river.forgets(one.id); const { child } = one; one.child = null; child?.kill("SIGKILL"); if (child && one.at) fs.rmSync(one.at, { force: true }); }

  let n = 0;
  const source = (id, everybody) => ({
    everybody,
    open(ask, to) {
      let one = running.get(id);
      if (!one) running.set(id, (one = { id, names: new Map(), fails: 0, child: null }));
      clearTimeout(one.rests);
      const mine = ++n;
      one.names.set(mine, { ask, ...to, lives: new Map() });
      if (one.child) tell(one, { open: mine, ask }); else if (!one.waits) void run(one); else if (one.why) to.lost(one.why); // it is begun again in a while
      return () => {
        one.names.delete(mine);
        tell(one, { close: mine });
        if (one.names.size || running.get(id) !== one) return;
        one.rests = setTimeout(() => { if (!one.names.size) end(one); }, idle);
        one.rests.unref?.();
      };
    },
  });
  river.from((first) => { const s = get(first); return s && source(first, s.for === "everybody"); });

  /** Looks what changed since the last time: one that is another now is ended, and its names are asked anew. */
  function sync() {
    const seenNow = new Set();
    for (const { id, data } of things()) {
      seenNow.add(id);
      const text = JSON.stringify([data.code, data.uses, data.sees, data.secrets, data.net, data.for, data.off]);
      if (known.get(id) === text) continue;
      known.set(id, text);
      changed(id);
    }
    for (const id of [...known.keys()]) if (!seenNow.has(id)) { known.delete(id); changed(id); }
  }
  function changed(id) { troubles.delete(id); const one = running.get(id); if (one) end(one); river.again((first) => first === id); }

  return {
    sync, get, has,
    /** What there is, for who looks for a name. */
    list: () => [...new Set([...Object.keys(files()), ...things().map((t) => t.id)])].sort().map((id) => {
      const s = get(id), t = troubles.get(id);
      return s ? { id, title: s.title ?? id, ...(s.says && { says: s.says }), examples: s.examples ?? [], for: s.for ?? "managers", runs: Boolean(running.get(id)?.child), ...(s.net && { net: s.net }), ...(s.own && { own: true }), ...(t && { trouble: t }) } : { id, off: true };
    }),
    trouble: (id) => troubles.get(id) ?? null,
    pids: () => [...running.values()].flatMap((o) => o.child?.pid ?? []),
    close() { for (const one of [...running.values()]) end(one); },
  };
}
