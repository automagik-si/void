/**
 * The report and the charts, drawn by the real engine, to look at while their faces are written: `bun plugins/charts/preview.mjs`,
 * after `bun run build` in web/app. A change of a face shows at once. It says its address. `?thing=` is `report` (usual),
 * `all-charts` or one chart, `?set=` one of the names in SETS, `?w=1000` the width, `?z=0.5` how near, `?night`, `?days=30`,
 * `?other=Harbour` a project that stands as "Other", `?today=` one of the names in TODAY: what there is to change, `?as=admin` what an admin sees. REAL=<file> gives a list of real points: { id, kind, at, data }.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createThings } from "../../bridge/things.mjs";
import { createWorld } from "../../web/app/checks/world.mjs";
import { propose } from "../history/choose.mjs";
import past from "../history/plugin.mjs";
import plugin from "./plugin.mjs";

const HERE = import.meta.dir, APP = path.join(HERE, "../../web/app");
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
/** What the days of these runs come to, by made-up projects, as plugins/history/work.mjs would write them, and some proof. */
const PROJECTS = ["Harbour", "Library", "Garden", "Letters", "Orchard", "Bakery", "Workshop"];
function around(points) {
  const days = new Map(), next = dice(11), key = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const lasts = [...new Map(points.map((p) => [p.id, p])).values()], named = new Map(lasts.map(({ id, data }) => [id, data.who === "copilot" ? "Orchestration" : (JOBS.indexOf(data.title) + 1) % 8 ? PROJECTS[Math.floor(JOBS.indexOf(data.title) ** 1.5) % 7] ?? "Harbour" : "Other"]));
  for (const { id, data } of lasts) {
    const start = Date.parse(data.started_at), name = named.get(id), length = data.active_ms;
    for (let t = start; t < start + length; t += MIN) {
      const day = key(t), d = days.get(day) ?? days.set(day, { day, busy: new Set(), its: new Map() }).get(day), minute = new Date(t).getHours() * 60 + new Date(t).getMinutes(), tone = PROJECTS.indexOf(name);
      const p = d.its.get(name) ?? d.its.set(name, { name, ...(tone >= 0 && { tone }), active_ms: 0, cost_usd: 0, runs: 0, slots: Array(48).fill(0), ...(name === "Harbour" && { landed: 2 + Math.floor(next() * 14) }) }).get(name);
      d.busy.add(minute); p.slots[Math.floor(minute / 30)]++; p.active_ms += MIN; p.cost_usd += (data.cost_usd * MIN) / length;
      if (t === start) p.runs++;
    }
  }
  // What the tools did in them: every project has its share of two models of Claude's, and two have another tool beside it.
  const usedOf = (p) => [["Claude Code", "claude-opus-5-6", 0.7], ["Claude Code", "claude-sonnet-5-6", 0.3], ...(p.name === "Garden" ? [["Codex", "gpt-6.3-astra", 0.4]] : p.name === "Letters" ? [["Own models", "a-local-model", 0]] : [])]
    .map(([tool, model, part]) => ({ tool, project: p.name, model, cost_usd: Math.round(p.cost_usd * part * 100) / 100, written: Math.round(p.active_ms * (part || 0.6) / 90), ...(!part && { unknown: true }) }));
  const kindsOf = (all) => [["talk", "claude-opus-5-6", 0.4, 0.3], ["builder", "claude-opus-5-6", 0.35, 0.25], ["builder", "claude-sonnet-5-6", 0.12, 0.25], ["reviewer", "claude-sonnet-5-6", 0.13, 0.2]].map(([kind, model, cost, time]) => ({ kind, model, cost_usd: all.reduce((n, p) => n + p.cost_usd, 0) * cost, active_ms: all.reduce((n, p) => n + p.active_ms, 0) * time }));
  const work = [...days.values()].map(({ day, busy, its }) => ({ id: `work-${day}`, kind: "work", at: Math.min(Date.now(), new Date(`${day}T23:59:59`).getTime()), data: { day, clock_ms: busy.size * MIN, projects: [...its.values()].map((p) => ({ ...p, cost_usd: Math.round(p.cost_usd * 100) / 100 })), used: [...its.values()].flatMap(usedOf), kinds: kindsOf([...its.values()]) } }));
  const cards = PROJECTS.slice(0, 2).flatMap((project, n) => [[-40 * DAY, 2], [-3 * HOUR, 9 - n * 5]].map(([back, ready]) => ({ id: `card-${n}`, kind: "task", at: Date.now() + back, data: { title: project, project, results: Array.from({ length: 12 }, (_, i) => ({ text: "It works", state: i < ready ? "checked" : "open" })) } })));
  return [...points.map((p) => ({ ...p, data: { ...p.data, project: named.get(p.id) } })), ...work, ...cards].sort((a, b) => a.at - b.at);
}
const now = Date.now();
/** What there is to change: one or two that are offered, one that goes on, how one ended, a good day, and nothing known yet. */
const NUMBERS = { large: { title: "Spent in very long conversations", unit: "share", note: "Very long: 200,000 tokens or more.", now: 0.47, before: 0.31, of: 24 }, landed: { title: "Cost of a landed change", unit: "money", why: "early", now: 212, of: 9, ready_at: now + 5 * DAY }, lead: { title: "From the wish to the landed change", unit: "time", why: "link" }, checks: { title: "Share of that time spent in checks", unit: "share", why: "link" }, rounds: { title: "Rounds until a change was right", unit: "count", why: "rounds" } };
const [offer, second] = propose({ large: { now: 0.47, before: 0.31 }, landed: { now: 212, before: 150 }, tiny: 0.3 }, [], now).sort((a, b) => a.lever.localeCompare(b.lever));
const TODAY = {
  one: { changes: [offer] }, two: { changes: [offer, second], numbers: { landed: { why: undefined, ready_at: undefined, before: 150 } } },
  on: { changes: [{ ...offer, state: "on", on_at: now - DAY, ends_at: now + 2 * DAY }] },
  kept: { changes: [{ ...offer, state: "kept", after: 0.22, ended_at: now - HOUR }], numbers: { large: { now: 0.22 } } },
  back: { changes: [{ ...offer, state: "back", after: 0.33, ended_at: now - HOUR }] }, good: { changes: [], numbers: { large: { now: 0.28 } } },
  early: { changes: [], numbers: { large: { why: "early", before: undefined, ready_at: now + 2 * DAY } } },
};
const plans = [{ title: "Big plan", tool: "Claude Code", price_usd: 46, worth_usd: 1210, times: 26.3, at_least: false, count: 1, month_usd: 199, paid_usd: 46, got_usd: 503, earned: 10.9 }, { title: "Other plan", tool: "Codex", price_usd: 46, worth_usd: 324, times: 7, at_least: true, used_pct: 80, unused_usd: 130, open_usd: 60, accounts: 2, paid_usd: 92, got_usd: 12, earned: 0.1 }, { title: "Small plan", tool: "Antigravity", price_usd: 5, got_usd: 44 }, { title: "Third tool", tool: "Third tool", got_usd: 3 }];
const todays = (name) => { const { changes, numbers = {} } = TODAY[name] ?? TODAY.one; return [
  ...Object.entries(NUMBERS).map(([id, n]) => ({ id: `number-${id}`, kind: "number", data: JSON.parse(JSON.stringify({ ...n, ...numbers[id] })) })), ...changes.map((data) => ({ id: `change-${data.lever}`, kind: "change", data })),
  ...plans.map((data, i) => ({ id: `plan-${i}`, kind: "plan", data })), { id: "reading", kind: "reading", data: { title: "The other AI tools", state: "read", at: now - 3 * HOUR, claude_at: now - 4 * MIN } },
]; };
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
  /** The same month, where the last jobs had a third too much written down at first. */
  right: () => {
    const all = SETS.month(), last = [...new Set(all.map((p) => p.id))].filter((id) => id !== "run-live").slice(-6);
    return all.flatMap((p) => (last.includes(p.id) && p.data.ended_at ? [{ ...p, data: { ...p.data, cost_usd: p.data.cost_usd * 1.33, active_ms: p.data.active_ms * 1.33 } }, p] : [p]));
  },
};
if (!SETS.real) delete SETS.real;
const usual = SETS.real ? "real" : "month";

const word = process.env.WORD || randomBytes(12).toString("hex"), base = `/${word}`;
const built = await Bun.build({ entrypoints: [path.join(HERE, "preview-page.ts")], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
if (!built.success) throw new AggregateError(built.logs);
const script = (await built.outputs[0].text()).replaceAll("/api/things", `${base}/api/things`).replaceAll("/matrix/dist/face.html", `${base}/face.html`);

const rooms = new Map(); // set -> its own small world
async function room(name, days, other, today) {
  const listeners = new Set(), world = createWorld();
  const things = createThings({ kernelUrl: "http://world", fetch: world, onEvent: (e) => listeners.forEach((f) => f(e)) });
  const face = async () => { for (const [kind, k] of Object.entries(plugin.kinds)) { const out = await things.define({ kind, ...k, face: fs.readFileSync(path.join(HERE, k.face), "utf8") }); if (!out.ok) console.error(out.message); } };
  await face();
  for (const [kind, { face: _, ...k }] of Object.entries(past.kinds)) await things.define({ kind, ...k });
  await things.define({ kind: "task", label: "Task", schema: {} });
  const all = SETS[name]();
  for (const { id, at, data, kind = "run" } of name === "real" ? all : around(all)) await world("http://world/objects", { body: JSON.stringify({ id, kind, data: { ...data, as_of: at } }) });
  if (name !== "real" && all.length) for (const t of todays(today)) await things.put(t);
  if (today === "off") await things.change("reading", { state: "off", at: null });
  // A press counts here, but nobody hears it.
  const press = (its) => async (name, args, thing) => { const { say, ...data } = (await its.act({ name, args, thing, now: Date.now(), owner: true })) ?? {}; if (say) console.log(`would ask: ${say}`); return things.change(thing.id, data); };
  for (const kind of Object.keys(plugin.kinds)) things.onAct(kind, press(plugin));
  things.onAct("change", press(past));
  things.onAct("reading", (name, _, thing) => things.change(thing.id, name === "stop" ? { state: "off", at: null } : { state: "reading" }));
  // As the plugin counts it again a moment later, with the price that was typed.
  things.onAct("plan", async (name, args, thing) => { const out = await press(past)(name, args, thing), { data } = things.get(thing.id), paid = (data.month_usd === undefined ? data.price_usd : (data.month_usd * 12) / 52) * (data.count ?? data.accounts); return out.ok ? things.change(thing.id, paid > 0 ? { paid_usd: paid, earned: Math.round((data.got_usd / paid) * 10) / 10 } : { paid_usd: null, earned: null }) : out; });
  for (const t of plugin.things) await things.put({ ...t, data: { ...t.data, ...(days && t.kind !== "chart" && { days }), ...(other && t.kind === "report" && { as_other: [other] }) } });
  return { things, listeners, face, still: name !== "day" };
}
const get = (from) => { const set = from.get("set"), name = Object.hasOwn(SETS, set) ? set : usual, days = Number(from.get("days")) || 0, other = from.get("other"), today = from.get("today"), key = `${name} ${days} ${other} ${today}`; if (!rooms.has(key)) rooms.set(key, room(name, days, other, today)); return rooms.get(key); };
fs.watch(HERE, (_, file) => { if (file?.endsWith(".tsx")) for (const r of rooms.values()) void r.then((x) => x.face()).catch(() => {}); });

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
      const q = url.searchParams, night = q.has("night"), z = Number(q.get("z")) || 1, w = Number(q.get("w")), made = (q.get("set") ?? usual) !== "real";
      const to = (more) => { const n = new URLSearchParams(q); for (const [k, v] of Object.entries(more)) if (v === null) n.delete(k); else n.set(k, v); return `?${n}`; };
      return new Response(`<!doctype html><html data-theme="${night ? "night" : "day"}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Charts</title><style>
        :root { --space-ink: #f9f2ff; --space-muted: #b7afc7; --vc-panel: #1c1929; --vc-line: #ffffff24 } :root[data-theme=day] { --space-ink: #372d49; --space-muted: #6d647d; --vc-panel: #fffefc; --vc-line: #372d4920 }
        body { margin: 0; min-height: 100vh; background: radial-gradient(ellipse at 90% 72%,#292039,transparent 60%), radial-gradient(ellipse at 7% 22%,#15253b,transparent 60%), #100f1c }
        [data-theme=day] body { background: radial-gradient(ellipse at 6% 65%,#d7f6fc88,transparent 52%), radial-gradient(ellipse at 100% 31%,#ffdfef6b,transparent 50%), radial-gradient(ellipse at 50% 104%,#eee5ffb8,transparent 56%), #fffefc }
        #canvas { zoom: ${z} } #charts { width: ${w ? `${w}px` : "min(1000px, 100%)"}; margin: 0 auto 80px } .vt { display: block; width: 100%; border: 0 }
        nav { display: flex; flex-wrap: wrap; gap: 6px 20px; justify-content: center; align-items: center; font: 15px "DM Sans", system-ui, sans-serif; color: var(--space-muted); padding: 18px } nav a { color: var(--space-ink) }
        </style><body><nav>${made ? "<b>These numbers are made up, to try the look.</b>" : "These are the real numbers so far. A press here asks nobody."}
        ${SETS.real ? `<a href="${to(made ? { set: null } : { set: "month" })}">${made ? "Show the real numbers" : "Show a made-up full month"}</a>` : ""}<a href="${to({ night: night ? null : "1" })}">${night ? "Day" : "Night"}</a><a href="${to({ z: z === 1 ? "0.5" : null })}">${z === 1 ? "From further away" : "Nearer"}</a></nav>
        <div id="canvas"><div id="charts" data-thing="${q.get("thing") ?? "report"}"></div></div><script type="module" src="${base}/page.js"></script>`, { headers: { "Content-Type": "text/html" } });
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
    return (await r.things.handleHttp(req, inner, { human: { role: from.get("as") === "admin" ? "admin" : "owner", id: "owner" } })) ?? new Response("no", { status: 404 });
  },
});
console.log(`http://127.0.0.1:${server.port}${base}/`);
