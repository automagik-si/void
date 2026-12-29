/**
 * The board with made-up work, drawn by the real engine, to look at while its face is written:
 * `bun plugins/work-board/preview.mjs`, after `bun run build` in web/app. A change of board.tsx shows at once.
 * It says its address. `?w=1200` gives the width, `?night`, and `?set=` one of the names in SETS.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createThings } from "../../bridge/things.mjs";
import { createWorld } from "../../web/app/checks/world.mjs";

const HERE = import.meta.dir, APP = path.join(HERE, "../../web/app"), FACE = process.env.FACE || path.join(HERE, "board.tsx");
const MIN = 60_000, ago = (min) => new Date(Date.now() - min * MIN).toISOString();
const about = (low, high, over) => ({ low_ms: low * MIN, high_ms: high * MIN, words: over ? "Longer than most" : "", why: "From 31 earlier agents of this kind still at work after as long. Time spent waiting is not counted." });
const steps = (done, ...titles) => titles.map((title, i) => ({ title, state: i < done ? "done" : i === done ? "active" : "todo" }));
const agent = (id, title, more) => ({ id, title, state: "working", model: "claude-sonnet-4-6", started_at: ago(18), ended_at: null, last_at: ago(0), doing: "", tool_calls: 40, steps: [], estimate: null, report: null, preview_url: null, checks: { run: 0, failed: 0, last_failed: false }, ...more });

const terminal = (id, name, state = "working") => ({ id, title: name, state });

const DAY = {
  tasks: [
    { state: "you", project: "Void", title: "Copies for friends", ask: { text: "Should a friend's Void get updates by itself, or only after they say yes?", recommend: "Only after they say yes", options: ["Only after they say yes", "By itself, every night"] }, note: "Both work today. By itself is less to do; asking first never surprises anybody." },
    { state: "now", project: "Void", title: "The work board on the canvas", live: agent("a1", "Face of the board", { model: "claude-opus-5-6", started_at: ago(34), doing: "Looks at the board at 60% zoom", estimate: about(15, 30), steps: steps(3, "Read how things are drawn", "Lay out the six parts", "Try it with sixty tasks", "Compare day and night", "Measure how fast it draws"), checks: { run: 12, failed: 2, last_failed: false } }) },
    { state: "now", project: "Arca", title: "Backups que voltam sozinhos depois de uma queda", live: agent("a2", "Restore drill", { started_at: ago(52), doing: "Restores last night's copy into an empty machine", estimate: about(10, 30, true), steps: steps(4, "a", "b", "c", "d", "e", "f"), checks: { run: 7, failed: 3, last_failed: true } }) },
    { state: "waiting", project: "Arca", title: "Move the mail server", note: "the new address, asked for this morning" },
    { state: "next", project: "Void", title: "Voices in rooms, without an echo" },
    { state: "next", project: "Arca", title: "Show what each machine costs in a month" },
    { state: "next", project: "Site", title: "Nova página inicial, com um vídeo curto do Void em uso" },
    { state: "next", project: "Void", title: "Search across all rooms" },
    ...["Rooms that remember where you were", "Quieter after ten", "Um mapa das conversas da semana", "A phone view that only answers questions", "Print a room as a booklet", "Sounds for arrivals", "Share one card with somebody outside", "Weekly letter of what changed", "Keyboard only, everywhere"].map((title, i) => ({ state: "later", project: ["Void", "Void", "Void", "Void", "Site", "Void", "Void", "Arca", "Void"][i], title })),
    ...[["Void starts by itself after a reboot", "Void", 40], ["A page nobody sees stops drawing", "Void", 95], ["Honest time estimates", "Void", 170], ["Passkeys for the second machine", "Arca", 240]].map(([title, project, min]) => ({ state: "done", project, title, done_at: new Date(Math.max(Date.now() - min * MIN, new Date().setHours(0, 1, 0, 0))).toISOString() })),
  ],
  agents: [agent("f1", "Read the logs of last night", { model: null, started_at: ago(3), doing: "Reads 14 files", estimate: { low_ms: null, high_ms: null, words: "Too early to say", why: "" } })],
};
const names = DAY.tasks.map((t) => t.title);
const ask = (project, urgent, title, text, recommend, options, live) => ({ state: "you", project, title, ask: { text, recommend, options, urgent }, live });
const job = (project, title, note, ...agents) => ({ state: "now", project, title, note, live: agents.length ? { agents } : undefined });
const FULL = {
  agents: DAY.agents,
  tasks: [
    ask("Harbour", true, "New disks", "Can I order the two disks today? The old ones are 91% full.", "Yes, both, the price holds until tomorrow", undefined, { agents: [terminal("h1", "disk-watch")] }),
    ask("Void", true, "Copies for friends", "Should a friend's Void get updates by itself, or only after they say yes?", "Only after they say yes", ["Only after they say yes", "By itself, every night"]),
    ask("Bench", true, "Second round", "Posso rodar a segunda rodada de testes hoje à noite? Custa perto de 40 dólares.", "Sim, com limite de 50", undefined, { agents: [terminal("b1", "bench-runner", "quiet")] }),
    ask("Arca", true, "Passkey", "The new key needs your finger once. When are you at the machine?", undefined),
    ask("Site", false, "Shop name", "Which name should the shop have?", "Quay", ["Quay", "Harbour"]),
    ask("Library", false, "Old notes", "Keep the notes from before 2024, or archive them?", "Archive them"),
    ask("Void", false, "Sounds", "Do you want a sound when somebody arrives?", "No"),
    ask("Orchard", false, "Prices", "Is a yearly price fine for the first ten customers?", "Yes"),
    ask("Arca", false, "Names of machines", "May I rename the machines after rivers?"),
    { ...DAY.tasks[1], live: { agents: [DAY.tasks[1].live, terminal("w2", "board-data")] } },
    { ...DAY.tasks[2], live: { agents: [DAY.tasks[2].live] } },
    job("Harbour", "Move the old photos to the new disk", "340 of 512 GB are copied", terminal("h2", "copy-photos")),
    job("Bench", "First round of the realism test", "Eleven of twenty models are through", terminal("b2", "bench-1"), terminal("b3", "bench-2", "stopped")),
    job("Library", "Um índice de tudo o que já foi decidido", "Lê as conversas de novembro", terminal("l1", "indexer", "quiet")),
    job("Site", "Write the first page", "Second draft"),
    job("Orchard", "Answer the three open letters", "", terminal("o1", "letters")),
    { state: "waiting", project: "Arca", title: "Move the mail server", note: "the new address, asked for this morning" },
    { state: "now", project: "Void", title: "Shorter invitations", note: "Writes the second draft", live: { idle: { word: "Nobody is on it", why: "Its agent finished", when: ago(130) } } },
    { state: "waiting", project: "Site", title: "Take the old address down", note: "Waits for the move", live: { waits: { label: "The server move", until: "is done", met: true } } },
    job("Library", "Read the scanned books", "It ran out of memory at book 31", terminal("l2", "scanner", "failed")),
    ...DAY.tasks.filter((t) => ["next", "later", "done"].includes(t.state)),
  ],
};
const SETS = {
  full: FULL,
  day: DAY,
  empty: { tasks: [], agents: [] },
  rest: { agents: [], tasks: [job("Arca", "Install the new machine", "", { ...terminal("r1", "infra / 1", "done"), terminal: true, as: "Installer" }, { ...terminal("r2", "indexer", "working"), terminal: true }, agent("a9", "Notes of the install", { state: "done", ended_at: ago(5) }))] },
  // As the board mostly is: a handful of tasks on a card about as wide as an upright window.
  small: { agents: DAY.agents, tasks: DAY.tasks.filter((t) => !(t.state === "later" && t.project === "Void" && !/^(Rooms|Quieter)/.test(t.title))) },
  few: { agents: [], tasks: DAY.tasks.slice(0, 2).concat(DAY.tasks[4]) },
  one: { tasks: [DAY.tasks[1]], agents: [] },
  idle: { tasks: DAY.tasks.filter((t) => !["now", "you"].includes(t.state)), agents: [] },
  sixty: {
    agents: DAY.agents,
    tasks: Array.from({ length: 60 }, (_, i) => {
      const state = i < 3 ? "you" : i < 10 ? "now" : i < 14 ? "waiting" : i < 32 ? "next" : i < 50 ? "later" : "done", long = i % 7 === 3 ? " e tudo o que ainda falta decidir antes de mostrar isso para outras pessoas da equipe" : "";
      return { state, project: ["Void", "Arca", "Site", "Livro"][i % 4], title: names[(i * 5) % names.length] + long, note: state === "waiting" ? "an answer from the people who run the network" : undefined,
        ...(state === "you" && { ask: { text: ["Which name should the shop have?", "Posso apagar as cópias antigas, de antes de outubro, para liberar 400 GB no disco?", "Is a yearly price fine for the first ten customers?"][i], recommend: ["Harbour", "Sim, menos a última de cada mês", undefined][i], options: [["Harbour", "Quay"], undefined, ["Yes", "No, monthly"]][i] } }),
        ...(state === "done" && { done_at: new Date().toISOString() }),
        ...(state === "now" && { live: agent(`s${i}`, `Agent ${i}`, { state: i === 9 ? "failed" : i === 8 ? "quiet" : "working", last_at: ago(12), ended_at: i === 9 ? ago(6) : null, doing: "Runs the checks again after the last change", estimate: i % 2 ? about(5, 20) : null, steps: i % 3 ? steps(i % 5, "a", "b", "c", "d", "e") : [], checks: { run: i, failed: 1, last_failed: i === 5 } }) }) };
    }),
  },
};

const word = process.env.WORD || randomBytes(12).toString("hex"), base = `/${word}`;
const built = await Bun.build({ entrypoints: [path.join(HERE, "preview-page.ts")], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
if (!built.success) throw new AggregateError(built.logs);
const script = (await built.outputs[0].text()).replaceAll("/api/things", `${base}/api/things`).replaceAll("/matrix/dist/face.html", `${base}/face.html`);

const rooms = new Map(); // set -> its own small world
async function room(name) {
  const listeners = new Set();
  const things = createThings({ kernelUrl: "http://world", fetch: createWorld(), onEvent: (e) => listeners.forEach((f) => f(e)) });
  const face = () => things.define({ kind: "board", label: "Work board", face: fs.readFileSync(FACE, "utf8") });
  await face();
  await things.define({ kind: "task", label: "Task", actions: [] });
  const { tasks, agents } = structuredClone(SETS[name]);
  for (const [i, { live, ...data }] of tasks.entries()) { await things.put({ id: `t${i}`, kind: "task", data: { order: i, ...data, ...(live && { agent: live.agents?.map((a) => a.id) ?? live.id }) } }); if (live) things.setLive(`t${i}`, live); }
  things.setLive("work", { agents });
  await things.put({ id: "work", kind: "board", data: { title: "Work", shows: ["task"] } });
  return { things, listeners, face, tasks };
}
const get = (name) => { const key = Object.hasOwn(SETS, name) ? name : "full"; if (!rooms.has(key)) rooms.set(key, room(key)); return rooms.get(key); };
fs.watch(HERE, (_, file) => { if (file === "board.tsx") for (const r of rooms.values()) void r.then((x) => x.face()).catch(() => {}); });

// Something happens now and then, as it would: another action, a check that ran.
const DOING = ["Looks at the board at 60% zoom", "Changes how long names break", "Runs the checks", "Reads what the last check said"];
let turn = 0;
setInterval(async () => {
  if (!rooms.has("full")) return;
  const { things, tasks, listeners } = await rooms.get("full"), live = tasks[9].live.agents[0];
  if (!listeners.size) return;
  live.doing = DOING[++turn % DOING.length];
  if (turn % DOING.length === 3) live.checks = { ...live.checks, run: live.checks.run + 1 };
  things.setLive("t9", { agents: [{ ...live, last_at: new Date().toISOString() }, ...tasks[9].live.agents.slice(1)] });
}, 9000);

const server = Bun.serve({
  hostname: "127.0.0.1", port: Number(process.env.PORT) || 0, idleTimeout: 0,
  async fetch(req) {
    const url = new URL(req.url), from = new URL(req.headers.get("referer") || url), r = () => get(from.searchParams.get("set") ?? "full");
    if (url.pathname === `${base}/`) {
      const night = url.searchParams.has("night"), w = Number(url.searchParams.get("w")) || 0;
      return new Response(`<!doctype html><html data-theme="${night ? "night" : "day"}"><meta charset="utf-8"><title>Work board</title><style>
        :root { --space-ink: #f9f2ff; --space-muted: #b7afc7 } :root[data-theme=day] { --space-ink: #372d49; --space-muted: #6d647d }
        body { margin: 0; min-height: 100vh; background: radial-gradient(ellipse at 90% 72%,#292039,transparent 60%), radial-gradient(ellipse at 7% 22%,#15253b,transparent 60%), #100f1c }
        [data-theme=day] body { background: radial-gradient(ellipse at 6% 65%,#d7f6fc88,transparent 52%), radial-gradient(ellipse at 100% 31%,#ffdfef6b,transparent 50%), radial-gradient(ellipse at 50% 104%,#eee5ffb8,transparent 56%), #fffefc }
        #board { ${w ? `width: ${w}px` : "max-width: 1600px; margin: auto"} } .vt { display: block; width: 100%; border: 0 } footer { font: 15px "DM Sans", system-ui, sans-serif; color: var(--space-muted); padding: 30px 28px; text-align: center }
        </style><body><div id="board"></div><footer>This is made-up work, to try the board.</footer><script type="module" src="${base}/page.js"></script>`, { headers: { "Content-Type": "text/html" } });
    }
    if (url.pathname === `${base}/page.js`) return new Response(script, { headers: { "Content-Type": "text/javascript" } });
    if (url.pathname === `${base}/face.html`) return new Response(Bun.file(path.join(APP, "../matrix/dist/face.html")), { headers: { "Content-Security-Policy": "sandbox allow-scripts" } });
    if (url.pathname === `${base}/events`) {
      const { listeners } = await r();
      let tell;
      return new Response(new ReadableStream({ start(c) { tell = (e) => c.enqueue(`data: ${JSON.stringify(e)}\n\n`); listeners.add(tell); tell({ type: "init" }); }, cancel() { listeners.delete(tell); } }), { headers: { "Content-Type": "text/event-stream" } });
    }
    if (!url.pathname.startsWith(`${base}/api/`)) return new Response("no", { status: 404 });
    const inner = new URL(url);
    inner.pathname = url.pathname.slice(base.length);
    // Who looks at it: the owner, or with `as=guest` somebody who does not manage this Void.
    return (await (await r()).things.handleHttp(req, inner, { human: from.searchParams.get("as") === "guest" ? null : { role: "owner", id: "owner" } })) ?? new Response("no", { status: 404 });
  },
});
console.log(`http://127.0.0.1:${server.port}${base}/`);
