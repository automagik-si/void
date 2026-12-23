/**
 * The charts, drawn by the real engine, to look at while their face is written: `bun plugins/charts/preview.mjs`, after
 * `bun run build` in web/app. A change of charts.tsx shows at once. It says its address. `?set=` is one of the names in
 * SETS, `?w=1000` the width, `?z=0.5` how near, `?night`, `?days=30`. REAL=<file> gives a list of real runs' points.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createThings } from "../../bridge/things.mjs";
import { createWorld } from "../../web/app/checks/world.mjs";
import past from "../history/plugin.mjs";
import plugin from "./plugin.mjs";

const HERE = import.meta.dir, APP = path.join(HERE, "../../web/app"), FACE = path.join(HERE, "charts.tsx");
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, iso = (t) => new Date(t).toISOString();

// ---- Made-up work ----
/** The same numbers each time, so that a check can count on them. */
const dice = (seed) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
/** One run with a point at its start and one every five minutes, as Void writes them; an old one has only its two ends. */
function run(id, { title, who = "agent", start, length, cost, over = true, state = "done", old = false, task }) {
  const own = { title, who, ...(task && { task }), started_at: iso(start) }, points = [{ id, at: start, data: { ...own, state: "working", cost_usd: 0, active_ms: 0 } }];
  if (!old) for (let t = 5 * MIN; t < length; t += 5 * MIN) points.push({ id, at: start + t, data: { ...own, state: "working", cost_usd: (cost * t) / length, active_ms: t } });
  points.push({ id, at: start + length, data: { ...own, state: over ? state : "working", ...(over && { ended_at: iso(start + length) }), cost_usd: cost, active_ms: length } });
  return points;
}
const JOBS = ["Read the old letters", "Fix the sign-in", "Draw the new front page", "Try the backup on an empty machine", "Answer the open questions", "Sort the photos by year", "Check every link", "Write the yearly report", "Uma busca que entende perguntas", "Make the search faster", "Tidy the settings page", "Listen to the recordings", "Compare three suppliers", "Move the calendar", "Test the payments page with strange amounts"];
function month(days, now = Date.now(), seed = 7) {
  const next = dice(seed), out = [], first = new Date(now).setHours(0, 0, 0, 0) - (days - 1) * DAY;
  for (let d = 0; d < days; d++) {
    const day = first + d * DAY, weekend = [0, 6].includes(new Date(day).getDay()), busy = weekend ? next() * 5 : 6 + next() * 16;
    for (let n = 0; n < busy; n++) {
      const start = day + (8 + next() * 13) * HOUR, length = (4 + next() ** 3 * 150) * MIN, title = JOBS[Math.floor(next() * JOBS.length)];
      if (start + length < now) out.push(...run(`run-m${d}-${n}`, { title, start, length, cost: (length / HOUR) * (3 + next() * 9), state: next() < 0.06 ? "failed" : "done", old: d < days / 2 }));
    }
    if (!weekend || next() < 0.4) { const start = day + 8.5 * HOUR, length = (5 + next() * 8) * HOUR; if (start + length < now) out.push(...run(`run-c${d}`, { title: "Talk with the copilot", who: "copilot", start, length, cost: 12 + next() * 30 })); }
  }
  return out;
}
const now = Date.now();
const going = (minutes = 42) => run("run-live", { title: "Fix the sign-in", start: Date.now() - minutes * MIN, length: minutes * MIN, cost: minutes * 0.12, over: false });
const SETS = {
  real: process.env.REAL ? () => JSON.parse(fs.readFileSync(process.env.REAL, "utf8")) : null,
  empty: () => [],
  day: () => [...month(1, now), ...run("run-one", { title: "Read the old letters", start: now - 3 * HOUR, length: 50 * MIN, cost: 4.2 }), ...run("run-two", { title: "Check every link", start: now - 2 * HOUR, length: 20 * MIN, cost: 1.3 }), ...going()],
  month: () => [...month(30, now), ...going()],
  /** The same month, where the end of the last jobs was written down late, and then again and again from their beginning. */
  again: () => {
    const all = SETS.month(), last = [...new Set(all.map((p) => p.id))].filter((id) => id !== "run-live").slice(-6), its = last.map((id) => all.filter((p) => p.id === id));
    return [...all.filter((p) => !last.includes(p.id)), ...its.map((one) => one[0]), ...Array.from({ length: 300 }, (_, n) => its.flatMap((one) => [one[0], one.at(-1)].map((p) => ({ ...p, at: now - (300 - n) * 1000 })))).flat()];
  },
};
if (!SETS.real) delete SETS.real;
const usual = SETS.real ? "real" : "month";

const word = process.env.WORD || randomBytes(12).toString("hex"), base = `/${word}`;
const built = await Bun.build({ entrypoints: [path.join(HERE, "preview-page.ts")], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
if (!built.success) throw new AggregateError(built.logs);
const script = (await built.outputs[0].text()).replaceAll("/api/things", `${base}/api/things`).replaceAll("/matrix/dist/face.html", `${base}/face.html`);

const rooms = new Map(); // set -> its own small world
async function room(name, days) {
  const listeners = new Set(), world = createWorld();
  const things = createThings({ kernelUrl: "http://world", fetch: world, onEvent: (e) => listeners.forEach((f) => f(e)) });
  const face = async () => { for (const [kind, k] of Object.entries(plugin.kinds)) { const out = await things.define({ kind, ...k, face: fs.readFileSync(FACE, "utf8") }); if (!out.ok) console.error(out.message); } };
  await face();
  for (const [kind, { face: _, ...k }] of Object.entries(past.kinds)) await things.define({ kind, ...k });
  for (const { id, at, data } of SETS[name]()) await world("http://world/objects", { body: JSON.stringify({ id, kind: "run", data: { ...data, as_of: at } }) });
  for (const kind of Object.keys(plugin.kinds)) things.onAct(kind, (name, args, thing) => things.change(thing.id, plugin.act({ name, args })));
  for (const t of plugin.things) await things.put({ ...t, data: { ...t.data, ...(days && t.kind === "charts" && { days }) } });
  return { things, listeners, face, still: name !== "day" };
}
const get = (from) => { const set = from.get("set"), name = Object.hasOwn(SETS, set) ? set : usual, days = Number(from.get("days")) || 0, key = `${name} ${days}`; if (!rooms.has(key)) rooms.set(key, room(name, days)); return rooms.get(key); };
fs.watch(HERE, (_, file) => { if (file === "charts.tsx") for (const r of rooms.values()) void r.then((x) => x.face()).catch(() => {}); });

// A job at work costs a little more every now and then, as it would.
setInterval(async () => {
  for (const one of rooms.values()) {
    const { things, listeners, still } = await one, run = things.get("run-live");
    if (!run || !listeners.size || still) continue;
    await things.put({ id: run.id, kind: "run", data: { ...run.data, cost_usd: run.data.cost_usd + 0.6, active_ms: Date.now() - Date.parse(run.data.started_at), as_of: Date.now() } });
  }
}, Number(process.env.EVERY) || 15_000).unref();

const server = Bun.serve({
  hostname: "127.0.0.1", port: Number(process.env.PORT) || 0, idleTimeout: 0,
  async fetch(req) {
    const url = new URL(req.url), from = new URL(req.headers.get("referer") || url).searchParams;
    if (url.pathname === `${base}/`) {
      const q = url.searchParams, night = q.has("night"), z = Number(q.get("z")) || 1, w = Number(q.get("w")) || 1000, made = (q.get("set") ?? usual) !== "real";
      const to = (more) => { const n = new URLSearchParams(q); for (const [k, v] of Object.entries(more)) if (v === null) n.delete(k); else n.set(k, v); return `?${n}`; };
      return new Response(`<!doctype html><html data-theme="${night ? "night" : "day"}"><meta charset="utf-8"><title>Charts</title><style>
        :root { --space-ink: #f9f2ff; --space-muted: #b7afc7; --vc-panel: #1c1929; --vc-line: #ffffff24 } :root[data-theme=day] { --space-ink: #372d49; --space-muted: #6d647d; --vc-panel: #fffefc; --vc-line: #372d4920 }
        body { margin: 0; min-height: 100vh; background: radial-gradient(ellipse at 90% 72%,#292039,transparent 60%), radial-gradient(ellipse at 7% 22%,#15253b,transparent 60%), #100f1c }
        [data-theme=day] body { background: radial-gradient(ellipse at 6% 65%,#d7f6fc88,transparent 52%), radial-gradient(ellipse at 100% 31%,#ffdfef6b,transparent 50%), radial-gradient(ellipse at 50% 104%,#eee5ffb8,transparent 56%), #fffefc }
        #canvas { zoom: ${z} } #charts { width: ${w}px; margin: 0 auto 80px } .vt { display: block; width: 100%; border: 0 }
        nav { display: flex; gap: 20px; justify-content: center; align-items: center; font: 15px "DM Sans", system-ui, sans-serif; color: var(--space-muted); padding: 18px } nav a { color: var(--space-ink) }
        </style><body><nav>${made ? "<b>These numbers are made up, to try the look.</b>" : "These are the real numbers so far."}
        ${SETS.real ? `<a href="${to(made ? { set: null } : { set: "month" })}">${made ? "Show the real numbers" : "Show a made-up full month"}</a>` : ""}<a href="${to({ night: night ? null : "1" })}">${night ? "Day" : "Night"}</a><a href="${to({ z: z === 1 ? "0.5" : null })}">${z === 1 ? "From further away" : "Nearer"}</a></nav>
        <div id="canvas"><div id="charts" data-thing="${q.get("thing") ?? "all-charts"}"></div></div><script type="module" src="${base}/page.js"></script>`, { headers: { "Content-Type": "text/html" } });
    }
    if (url.pathname === `${base}/page.js`) return new Response(script, { headers: { "Content-Type": "text/javascript" } });
    if (url.pathname === `${base}/face.html`) return new Response(Bun.file(path.join(APP, "../matrix/dist/face.html")), { headers: { "Content-Security-Policy": "sandbox allow-scripts" } });
    const r = await get(from);
    if (url.pathname === `${base}/events`) {
      let tell;
      return new Response(new ReadableStream({ start(c) { tell = (e) => c.enqueue(`data: ${JSON.stringify(e)}\n\n`); r.listeners.add(tell); tell({ type: "init" }); }, cancel() { r.listeners.delete(tell); } }), { headers: { "Content-Type": "text/event-stream" } });
    }
    if (!url.pathname.startsWith(`${base}/api/`)) return new Response("no", { status: 404 });
    const inner = new URL(url);
    inner.pathname = url.pathname.slice(base.length);
    return (await r.things.handleHttp(req, inner, { human: { role: "owner", id: "owner" } })) ?? new Response("no", { status: 404 });
  },
});
console.log(`http://127.0.0.1:${server.port}${base}/`);
