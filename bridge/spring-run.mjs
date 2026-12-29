/**
 * Inside a spring's own process (springs.mjs): takes its code, and calls it once for each name that somebody looks at. Everything goes over
 * stdin and stdout, one JSON message on a line. What the code prints goes to stderr, where Void keeps the last lines for who wrote it.
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const out = process.stdout.write.bind(process.stdout), say = (m) => out(`${JSON.stringify(m)}\n`);
for (const how of ["log", "info", "debug", "warn", "error"]) console[how] = (...args) => { process.stderr.write(`${args.map((a) => (typeof a === "string" ? a : Bun.inspect(a))).join(" ")}\n`); };
const OFTEN = 100; // ms between two words on one name; the newest is never lost
const SAME = 5000; // the same value again within so many ms of a longer lease says nothing new

const open = new Map(); // n -> { close(), hears: k -> f }
let make = null, secrets = {}, count = 0;

/** Words for a person when it threw a text; else what went wrong, for who wrote the spring. */
const wrong = (n, e) => say(typeof e === "string" ? { n, lost: e } : { n, lost: "It could not be read", trouble: String(e?.stack ?? e).slice(0, 2000) });

function begin(n, ask) {
  const ends = [], hears = new Map();
  let lease, over = false, next = null, timer = null, last = null;
  const send = () => {
    timer = null;
    if (!next || over) return;
    const { at, ...what } = next, text = JSON.stringify(what), t = performance.now();
    if (last?.text !== text || t - last.t >= Math.min(SAME, (Number.isFinite(what.for) ? what.for : Infinity) / 4)) { say(next); last = { text, t }; }
    next = null;
    timer = setTimeout(send, OFTEN);
  };
  const bad = (e) => { last = next = null; wrong(n, e); };
  const put = (m) => { if (over) return; next = m; if (!timer) send(); };
  const guard = (run) => (...args) => { if (over) return; try { const p = run(...args); p?.catch?.((e) => { if (!over) bad(e); }); return p; } catch (e) { bad(e); } };
  const it = {
    ask, secrets,
    /** `for`: ms it may count as true; Infinity: for good, and nothing else means that. `at`: when it was read, in ms, if that is not now. */
    tell: (value, { for: ms = lease, at } = {}) => put({ n, value: value === undefined ? null : value, ...(ms !== undefined && { for: ms === Infinity ? "good" : ms }), ...(at !== undefined && { at: Number(new Date(at)) }) }),
    lost: (why) => { if (!over) { next = null; if (typeof why === "string") put({ n, lost: why }); else bad(why); } },
    /** For what nobody tells: `read` now, and again each `ms`, never two at once. While it fails it is asked less and less. */
    every(ms, read) {
      let fails = 0, wait = null, ended = false;
      ms = Math.max(200, Number(ms) || 60_000);
      lease ??= ms * 2 + 10_000;
      const round = async () => {
        try { await read(); fails = 0; } catch (e) { fails++; if (!over && !ended) bad(e); }
        if (!over && !ended) wait = setTimeout(round, ms * 2 ** Math.min(fails, 4));
      };
      void round();
      const end = () => { ended = true; clearTimeout(wait); };
      ends.push(end);
      return end;
    },
    /** Another name of the river. `hear(value, { at })` comes with each word on it; while it is not known, neither is this. */
    live(name, hear) { const k = ++count, heard = guard(hear); hears.set(k, (...now) => { last = null; heard(...now); }); // its lease hangs on that one's
      say({ n, k, live: String(name) }); return () => { if (hears.delete(k)) say({ n, k, live: null }); }; },
  };
  open.set(n, { hears, close() { over = true; clearTimeout(timer); for (const end of ends) try { end(); } catch (e) { console.error(e); } } });
  const done = (end) => { if (typeof end === "function") { if (over) end(); else ends.push(end); } };
  try { const r = make(it); if (r?.then) r.then(done, (e) => { if (!over) bad(e); }); else done(r); } catch (e) { bad(e); }
}

async function hear(m) {
  if (m.ping) return say({ pong: m.ping });
  if (m.code !== undefined) {
    secrets = Object.freeze(m.secrets ?? {});
    const file = path.join(m.dir, `${m.id}.ts`);
    try {
      fs.writeFileSync(file, m.code);
      make = (await import(file)).default;
      if (typeof make !== "function") throw new Error("A spring needs `export default function ({ ask, tell, lost, every, live, secrets })`.");
      say({ ready: true });
    } catch (e) { say({ bad: String(e?.errors?.map((x) => x.message).join("; ") || e?.message || e).slice(0, 2000) }); }
    return;
  }
  if (m.open !== undefined) { if (typeof make === "function") begin(m.open, m.ask); return; } // what is wrong with it was said
  const one = open.get(m.close ?? m.n);
  if (m.close !== undefined) { open.delete(m.close); one?.close(); } else if (m.k) one?.hears.get(m.k)?.(m.value, { at: m.at });
}
// A slip somewhere in its own time ends the whole program, and Void starts it anew.
for (const how of ["uncaughtException", "unhandledRejection"]) process.on(how, (e) => { console.error(e); process.exit(1); });

// The way out, if it has one: programs know a proxy by its address, and the socket of the door (spring-door.mjs) has none.
if (process.env.VOID_DOOR) await new Promise((done) => net.createServer((c) => {
  const out = net.connect(process.env.VOID_DOOR);
  for (const [a, b] of [[c, out], [out, c]]) { a.on("error", () => b.destroy()); a.on("close", () => b.destroySoon?.() ?? b.end()); a.pipe(b); }
}).listen(Number(new URL(process.env.HTTPS_PROXY).port), "127.0.0.1", done));

let rest = "", turn = Promise.resolve();
process.stdin.setEncoding("utf8");
process.stdin.on("data", (text) => {
  const lines = (rest + text).split("\n");
  rest = lines.pop();
  for (const line of lines) if (line) turn = turn.then(() => hear(JSON.parse(line)));
});
process.stdin.on("end", () => process.exit(0));
