/**
 * The queue of work in a real Chrome: it glides, opens, lets go, and poofs. The real page, canvas, things and card rule,
 * with a made-up crew. `bun web/app/checks/queue.mjs`, after `bun run build` here. SHOTS=<folder> keeps pictures.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCanvas } from "../../../bridge/canvas.mjs";
import { createPluginHost } from "../../../bridge/plugins.mjs";
import { createProofs } from "../../../bridge/proofs.mjs";
import { createThings } from "../../../bridge/things.mjs";
import { CHROME, openChrome } from "./chrome.mjs";
import { createWorld } from "./world.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const web = path.resolve(import.meta.dir, "../.."), root = path.dirname(web), dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-queue-"));
if (!fs.existsSync(path.join(web, "matrix/dist/chat.js"))) { console.log("run bun run build in web/app first"); process.exit(1); }

const human = { id: "ada", role: "owner", name: "Ada" }, claude = { id: "claude", name: "Claude", role: "builder", color: "#E08462" }, listeners = new Set(), measured = [];
const push = (e) => { for (const tell of listeners) tell(e); };
const canvas = createCanvas({ stateDir: dir, onEvent: push, author: () => claude, onBack: () => void host.refresh() });
const gone = new Set(), proofs = createProofs({ dir: path.join(dir, "proofs"), fetch: async (url) => new Response("", { status: gone.has(url) ? 404 : 200 }) });
let asks = false; // whether a write waits to hear that it was drawn, as with a copilot: only the last part does
const open_ = new Set(), whereabouts = []; // the pages, by the name each gave itself, and what they said of where they are
const things = createThings({ proofs, kernelUrl: "http://world", fetch: createWorld(), onEvent: push, canvas, onAnswer: async () => ({ ok: true }), drawn: () => asks, pages: () => [...open_].slice(-1) });
const host = await createPluginHost({ pluginsDir: path.join(root, "plugins"), stateDir: dir });
await host.bring({ things, crew: { list: async () => [], copilot: async () => null, past: async function* () {} }, watched: () => true });
let agents = []; // who the page is told of
const types = { html: "text/html", js: "text/javascript", css: "text/css", woff2: "font/woff2" };
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, async fetch(req) {
  const url = new URL(req.url), at = url.pathname, json = (o) => Response.json(o);
  if (at === "/api/canvas/measure") measured.push(await req.clone().json());
  if (at === "/api/things/said") { const body = await req.clone().json(); if ("away" in body) whereabouts.push(body); }
  const answer = (await canvas.handleHttp(req, url, { human })) || (await things.handleHttp(req, url, { human }));
  if (answer) return answer;
  if (at === "/matrix") return new Response(Bun.file(path.join(web, "matrix/index.html")), { headers: { "Content-Type": "text/html" } });
  if (at === "/api/matrix/events") {
    let tell;
    open_.add(url.searchParams.get("client_id"));
    return new Response(new ReadableStream({
      start(c) { tell = (e) => { try { c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`)); } catch { listeners.delete(tell); } }; listeners.add(tell); tell({ type: "init", client_id: "c1", viewer: { id: "ada", name: "Ada", authenticated: true }, actors: [], rooms: [], messages: [] }); },
      cancel() { listeners.delete(tell); },
    }), { headers: { "Content-Type": "text/event-stream" } });
  }
  if (at === "/api/crew") return json({ ok: true, agents });
  if (at === "/api/matrix/world") return json({ ok: true, viewer: { id: "ada", name: "Ada", authenticated: true }, actors: [], rooms: [{ id: "void", title: "#void" }], threads: [], messages: [] });
  if (at === "/api/copilot") return json({ ok: true, paired: { ...claude, status: "connected", conversation_id: "c1", messages: [] }, activity: null, options: [claude] });
  if (at === "/api/purposes") return json({ ok: true, purposes: [] });
  if (at.startsWith("/api/")) return Response.json({ ok: false }, { status: 404 });
  const file = at.startsWith("/matrix/") ? path.join(web, at) : at.startsWith("/ds/") ? path.join(web, "matrix", at) : at.startsWith("/vendor/xterm/") ? path.join(root, "bridge/node_modules/@xterm", at.slice(14)) : null;
  return file?.startsWith(root) && fs.existsSync(file) ? new Response(Bun.file(file), { headers: { "Content-Type": types[file.split(".").pop()] ?? "application/octet-stream" } }) : new Response("no", { status: 404 });
} });

let failed = 0;
// The page's drawn space stays away: made without a graphics card it eats the frames this is about.
const chrome = await openChrome({ width: 1196, height: 1100, args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"], remove: [dir] });
const shot = async (name) => { if (process.env.SHOTS) await chrome.shot(path.join(process.env.SHOTS, `${name}.png`)); };
const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const later = (ms) => new Promise((go) => setTimeout(go, ms));
const until = async (get, ok = Boolean, ms = 8000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await later(80); } };
const js = (code) => chrome.run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));

const put = async (id, data, more) => { await things.tool("thing_put", { id, kind: "task", data: { title: id, ...data }, ...more }, "copilot"); await host.refresh(); };
const prove = async (id, label, what) => { const out = await things.tool("proof", { id, label, ...what }, "copilot"); if (!out.ok) throw new Error(out.message); await host.refresh(); };
const results = (checked, all) => Array.from({ length: all }, (_, i) => ({ text: `Part ${i + 1} is there`, state: i < checked ? "checked" : "open" }));
const card = (id) => `.va[aria-label="${id}"]`;
const middle = (selector) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && [r.left + r.width / 2, r.top + r.height / 2]; })()`);
const press = async (selector) => chrome.click(...(await until(() => middle(selector))));
/** What stands on the canvas, by its place there. */
const LOOK = `[...document.querySelectorAll(".va:not(.va-poof)")].map((e) => { const m = new DOMMatrix(e.style.transform); return { id: e.getAttribute("aria-label"), form: e.dataset.form ?? null, x: m.e, y: m.f, w: e.offsetWidth, h: e.offsetHeight }; })`;
const look = () => js(LOOK);
const line = async () => (await look()).filter((c) => c.form).sort((a, b) => a.x - b.x || a.y - b.y);
const names = async () => (await line()).map((c) => c.id).join(" ");
const onOther = (all) => all.flatMap((a, i) => all.slice(i + 1).filter((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).map((b) => `${a.id} on ${b.id}`));
/** Everything that is drawn, frame by frame, until nothing moved for half a second. */
async function film(ms = 6000) {
  await chrome.run(`window.shots = null; (() => { const shots = [], began = performance.now(); let last = "", still = began; requestAnimationFrame(function next() { const now = performance.now(), all = ${LOOK}, said = JSON.stringify(all); if (said !== last) { last = said; still = now; } shots.push({ at: now - began, all }); if (now - began > ${ms} || (now - began > 1200 && now - still > 500)) window.shots = shots; else requestAnimationFrame(next); }); })()`);
  return () => until(() => js("window.shots"), Boolean, ms + 4000);
}
const paths = (shots) => Object.groupBy(shots.flatMap(({ at, all }) => all.map((c) => ({ at, ...c }))), (c) => c.id);
const still = () => until(async () => { const a = await js(`[VoidField.camera(), ${LOOK}]`); await later(350); return !(await js(`document.querySelector("canvas.va-poof") || [...document.querySelectorAll(".va")].some((e) => VoidField.sliding(e.dataset.id))`)) && JSON.stringify(a) === JSON.stringify(await js(`[VoidField.camera(), ${LOOK}]`)); });

await chrome.send("Page.addScriptToEvaluateOnNewDocument", { source: 'const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...a) { return /webgl/.test(kind) ? null : get.call(this, kind, ...a); };' });

try {
  canvas.apply(['{"op":"add","path":"/root","value":"t"}', '{"op":"add","path":"/title","value":"Shopping"}', '{"op":"add","path":"/place","value":{"x":-560,"y":420,"w":420}}', '{"op":"add","path":"/elements/t","value":{"type":"Text","props":{"text":"Milk, bread, two lamps"},"children":[]}}'].join("\n"), claude);
  for (const [id, done, all] of [["photos", 2, 3], ["train", 1, 3], ["bills", 1, 4], ["shop", 0, 4], ["garden", 0, 5]]) await put(id, { state: "now", results: results(done, all) });
  await chrome.go(`${server.url}matrix`);
  await until(async () => (await line()).length === 5, Boolean, 30_000);
  await later(3000); // the page opens, and shows where things are
  await still();

  // ---- It stands ----
  await check("the nearest to done stands in front, whole, and those behind get shorter", (await names()) === "photos train bills shop garden" && (await line()).map((c) => c.form).join() === "whole,short,short,line,line", await line());
  await check("nothing stands on anything", !onOther(await look()).length, onOther(await look()));
  await shot("queue");

  // ---- It glides, once ----
  const note = (await look()).find((c) => c.id === "Shopping");
  let filming = await film();
  await put("garden", { important: true });
  let shots = await filming(), by = paths(shots);
  await check("an important one comes nearer", (await names()) === "photos garden train bills shop", await names());
  const jumps = Object.entries(by).flatMap(([id, all]) => all.slice(1).filter((c, i) => c.at - all[i].at < 60 && Math.hypot(c.x - all[i].x, c.y - all[i].y) > 90).map((c) => [id, Math.round(c.at)]));
  await check("nobody jumps", !jumps.length && by.garden.some((c) => c.y < by.garden[0].y - 20 && c.y > by.garden.at(-1).y + 20), jumps);
  const turned = Object.entries(by).filter(([, all]) => { const ways = all.slice(1).map((c, i) => Math.sign(Math.round((c.y - all[i].y) * 10))).filter(Boolean); return ways.some((w) => w !== ways[0]); }).map(([id]) => id);
  await check("each goes one way, and stops", !turned.length, turned);
  const started = ["garden", "train", "bills", "shop"].map((id) => by[id].find((c) => c.y !== by[id][0].y)?.at), ended = ["garden", "train", "bills", "shop"].map((id) => by[id].find((c) => c.y === by[id].at(-1).y)?.at);
  await check("all of them together", Math.max(...started) - Math.min(...started) < 120 && Math.max(...ended) - Math.min(...ended) < 200, { started, ended });
  await check("and then lies still, apart, with the rest where it was", !onOther(await look()).length && JSON.stringify((await look()).find((c) => c.id === "Shopping")) === JSON.stringify(note), onOther(await look()));
  filming = await film(1500);
  await host.refresh();
  by = paths(await filming());
  await check("nothing moves when nothing changed", Object.values(by).every((all) => new Set(all.map((c) => `${c.x} ${c.y} ${c.h}`)).size === 1));

  // ---- It opens ----
  measured.length = 0;
  await press(`${card("train")} .vt-why`);
  await until(async () => (await line()).find((c) => c.id === "train")?.form === "opened");
  await still();
  await check("a press opens one whole, and the others make room", (await js(`document.querySelector('${card("train")} .vt-card').innerText`)).includes("Part 3 is there") && !onOther(await look()).length, await look());
  await check("only on this page", !measured.some((m) => m.h > 250 && canvas.list().find((c) => c.id === m.id)?.queue > 0), measured);
  await shot("opened");
  await js(`[...document.querySelectorAll('${card("train")} .vt-end button')].find((b) => b.innerText === "Show less").click()`);
  await until(async () => (await line()).find((c) => c.id === "train")?.form === "short");
  await still();
  await js(`document.querySelector('${card("bills")} h2 button').focus()`);
  await chrome.key("Enter", "Enter", "\r");
  await check("a key opens it too", (await until(async () => (await line()).find((c) => c.id === "bills")?.form, (f) => f === "opened")) === "opened");
  await js(`[...document.querySelectorAll('${card("bills")} .vt-end button')].find((b) => b.innerText === "Show less").click()`);
  await still();

  // ---- Dragged away, and back ----
  const drag = async (id, dx, dy) => {
    const [x, y] = await middle(`${card(id)} h2`);
    await chrome.mouse("mouseMoved", x, y);
    await chrome.mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 8; i++) await chrome.mouse("mouseMoved", x + (dx * i) / 8, y + (dy * i) / 8, { button: "left", buttons: 1 });
    await chrome.mouse("mouseReleased", x + dx, y + dy, { button: "left", clickCount: 1 });
  };
  const home = (await line()).find((c) => c.id === "train");
  await drag("train", 14, 10);
  await later(400);
  await still();
  const again = (await line()).find((c) => c.id === "train");
  await check("put down among the others it goes back to its place", again?.x === home.x && again?.y === home.y, [home, again]);
  await drag("shop", -80, 330);
  await until(async () => (await line()).length === 4);
  await still();
  await check("dragged away it leaves the queue and stays, whole", (await names()) === "photos garden train bills" && (await look()).find((c) => c.id === "shop")?.form === null && !onOther(await look()).length, await look());
  await shot("taken-out");
  await js(`[...document.querySelectorAll('${card("shop")} .vt-end button')].find((b) => b.innerText === "Back to the queue").click()`);
  await until(async () => (await line()).length === 5);
  await still();
  await check("and one press brings it back", (await names()) === "photos garden train bills shop", await names());

  // ---- The report, the question, and back into the void ----
  await put("photos", { results: results(3, 3), report: "All the photos are in one place, by day." });
  const without = await until(() => js(`document.querySelector('${card("photos")}').innerText`), (t) => /No proof yet/.test(t));
  await check("done without a proof it is not presented as finished", /No proof yet/.test(without) && !/happy/.test(without) && !(await js(`Boolean(document.querySelector('${card("photos")} .vt-report'))`)), without);
  // The picture is this page, the video is drawn and recorded in it.
  const picture = path.join(dir, "seen.png"), video = path.join(dir, "seen.webm");
  await chrome.shot(picture);
  await chrome.run(`(() => { const c = Object.assign(document.createElement("canvas"), { width: 320, height: 200 }), g = c.getContext("2d"), r = new MediaRecorder(c.captureStream(20), { mimeType: "video/webm" }), parts = []; let n = 0; const t = setInterval(() => { g.fillStyle = "#cfe8dd"; g.fillRect(0, 0, 320, 200); g.fillStyle = "#1c7a55"; g.fillRect((n += 6) % 320, 80, 40, 40); }, 50); r.ondataavailable = (e) => parts.push(e.data); r.onstop = async () => { clearInterval(t); const f = new FileReader(); f.onload = () => { window.film = f.result.split(",")[1]; }; f.readAsDataURL(new Blob(parts)); }; r.start(); setTimeout(() => r.stop(), 1500); })()`);
  fs.writeFileSync(video, Buffer.from(await until(() => js("window.film"), Boolean, 15_000), "base64"));
  await prove("photos", "The new album", { file: picture });
  await put("train", { results: results(3, 3), report: "The 9:12 has your seat." });
  await prove("train", "How the seat is chosen", { file: video });
  await prove("train", "The ticket", { url: "https://made.example/ticket" });
  await prove("train", "The old page", { url: "https://made.example/old" });
  gone.add("https://made.example/old");
  await until(names, (n) => n.startsWith("photos train"));
  await still();
  await check("finished, it stands in front with its report", (await js(`document.querySelector('${card("photos")} .vt-report')?.innerText ?? ""`)).includes("All the photos are in one place, by day.") && (await names()).startsWith("photos train"), await names());
  await check("and asks one thing", /Are you happy with it\?\s+Yes\s+Not yet$/.test((await js(`document.querySelector('${card("photos")} .vt-report').innerText`)).trim()), await js(`document.querySelector('${card("photos")} .vt-report').innerText`));
  const pictured = `(() => { const i = document.querySelector('${card("photos")} .vt-shots img'); return Boolean(i?.complete && i.naturalWidth); })()`;
  await check("the proof is the first thing under the title", (await until(() => js(pictured))) && /photos\s+The new album\s+All the photos/.test(await js(`document.querySelector('${card("photos")} .vt-report').innerText`)), await js(`document.querySelector('${card("photos")} .vt-report').innerText`));
  await shot("report");
  await press(`${card("photos")} .vt-shots button`);
  const big = await until(() => js(`document.querySelector("dialog.vt-big[open] img")?.getBoundingClientRect().width ?? 0`));
  await check("pressed, the picture stands large over the canvas", big > 2 * (await js(`document.querySelector('${card("photos")} .vt-shots img').getBoundingClientRect().width`)), big);
  await later(300);
  await shot("proof-large");
  await chrome.key("Escape", "Escape");
  await check("and Escape closes it, and nothing else", (await until(() => js(`!document.querySelector("dialog[open]")`))) && (await names()).startsWith("photos train"), await names());
  // Every frame: how far what is left of the card reaches from the point, who else moved, and where the ground leans to.
  await chrome.run(`window.gone = []; window.leans = []; window.reach = []; window.drawn = 0;
    addEventListener("void-poof", (e) => gone.push(e.detail.card));
    const lean = VoidField.lean; VoidField.lean = (to) => { leans.push(to); lean(to); };
    (function tick() { const c = document.querySelector("canvas.va-poof"); if (c?.width) { const small = document.createElement("canvas"); small.width = 60; small.height = 60; const g = small.getContext("2d"); g.drawImage(c, 0, 0, 60, 60); const d = g.getImageData(0, 0, 60, 60).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; reach.push({ n, others: JSON.stringify(${LOOK}.filter((x) => x.id !== "photos")) }); } requestAnimationFrame(tick); })()`);
  await press(`${card("photos")} .vt-got`);
  await until(() => js("reach.length > 3"));
  await shot("poof");
  await press(`${card("bills")} .vt-why`); // meanwhile somebody goes on
  await check("a press on another card is taken while it goes", (await until(async () => (await line()).find((c) => c.id === "bills")?.form, (f) => f === "opened" || f === "whole", 700)) === "opened", await line());
  await until(() => js("reach.length > 3 && !document.querySelector('.va-poof')"));
  const reach = await js("reach.map((r) => r.n)"), top = Math.max(...reach);
  await check("it is drawn in, more and more, until nothing is left", top > 1200 && reach.at(-1) <= 4 && reach.findLastIndex((n) => n > top / 2) < reach.findIndex((n) => n < top / 8), reach);
  await until(() => js("leans.at(-1) === null"));
  const ground = await js("leans.map((l) => l?.k ?? 0)");
  await check("the ground leans in and comes back to rest", Math.max(...ground) > 0.8 && ground.at(-1) === 0 && (await js("gone")).join() === "photos", ground);
  const others = await js("reach.map((r) => JSON.parse(r.others).map((c) => [c.id, c.x]).join())");
  await check("and the others wait until the hole is shut", new Set(others).size === 1, [...new Set(others)]);
  await js(`[...document.querySelectorAll('${card("bills")} .vt-end button')].find((b) => b.innerText === "Show less").click()`);
  await still();
  await check("the rest closed up", (await names()) === "train garden bills shop" && !onOther(await look()).length, await look());
  await check("the answer is written down", things.get("photos").data.verdicts?.length === 1 && things.get("photos").data.verdicts[0].happy === true, things.get("photos").data);

  // ---- A video plays by itself without sound; a page is one button, and a dead one is not there ----
  const played = await until(() => js(`(() => { const v = document.querySelector('${card("train")} .vt-shots video'); return v && [v.muted, v.paused, v.currentTime > 0]; })()`), (v) => v?.[2]);
  await check("the video plays, and is silent", played?.join() === "true,false,true", played);
  const tries = await until(() => js(`[...document.querySelectorAll('${card("train")} .vt-try')].map((p) => [p.innerText.replace(/\\s+/g, " "), p.querySelector("a").href, p.querySelector("a").rel])`), (t) => t?.length);
  await check("a page that answers is one button, and the dead one is hidden", JSON.stringify(tries) === '[["The ticket Try it","https://made.example/ticket","noopener noreferrer"]]', tries);
  await shot("proofs");

  // ---- Not yet ----
  await js(`[...document.querySelectorAll('${card("train")} .vt-happy button')].find((b) => b.innerText === "Not yet").click()`);
  await until(() => js(`document.activeElement.matches(".vt-happy textarea")`));
  await chrome.type("The seat is by the door");
  await shot("not-yet");
  await chrome.key("Enter", "Enter", "\r");
  await until(() => things.get("train").data.verdicts);
  await still();
  await check("not yet: it is open again, with what is missing", things.get("train").data.state === "now" && (await js(`document.querySelector('${card("train")}').innerText`)).includes("The seat is by the door") && (await names()) === "train garden bills shop", await names());
  await prove("train", "The new ticket", { url: "https://made.example/ticket" });
  await put("train", { results: [...results(3, 3), { text: "What was missing is there", state: "checked" }], report: "Your seat is at the window.", state: "done", done_at: new Date().toISOString() });
  await still();
  await press(`${card("train")} .vt-got`);
  await until(async () => (await line()).length === 3);
  await still();

  // ---- What was finished can be read again ----
  await check("one quiet line counts them", (await js(`document.querySelector(".vt-past")?.innerText`)) === "2 finished", await js(`document.querySelector(".vt-past")?.innerText ?? null`));
  await press(".vt-past");
  const list = await until(() => js(`document.querySelector("dialog[open] .vt-reports")?.innerText ?? null`));
  await check("and opens their reports, the newest first", /train[^]*Your seat is at the window\.[^]*photos[^]*in one place, by day/.test(list ?? "") , list);
  await shot("past");
  await chrome.run(`document.querySelector("dialog[open]").close()`);

  // ---- Who wants no movement ----
  await chrome.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  filming = await film(1500);
  await put("shop", { results: results(4, 5) });
  by = paths(await filming());
  await check("with less motion the cards are simply there", new Set(by.shop.map((c) => `${c.x} ${c.y}`)).size <= 2 && (await names()) === "shop garden bills", [await names(), new Set(by.shop.map((c) => `${c.x} ${c.y}`)).size]);
  await prove("shop", "The list", { url: "https://made.example/list" });
  await put("shop", { results: results(5, 5) });
  await still();
  await press(`${card("shop")} .vt-got`);
  await until(() => js(`gone.length === 3`));
  await check("no pull then", !(await js(`document.querySelector("canvas.va-poof")`)));
  await later(500);
  await check("and one that goes only fades", (await js(`document.querySelectorAll(".va-poof, .va-poof canvas").length`)) === 0 && (await names()) === "garden bills", await names());

  // ---- Who works on them goes along, and home when the card goes ----
  await chrome.send("Emulation.setEmulatedMedia", { features: [] });
  await put("lamp", { state: "now", results: results(2, 5) });
  await put("rug", { state: "now", results: results(0, 5) });
  await put("garden", { important: false, results: results(4, 5) });
  await put("bills", { results: results(3, 5) });
  const now = new Date().toISOString();
  agents = ["garden", "bills", "lamp", "rug"].map((id, i) => ({ id: `at-${id}`, title: `At ${id}`, state: "working", started_at: now, last_at: now, ended_at: null, steps: [], recent: [{ n: 1, kind: "run", at: now }], color: ["#35AEEF", "#E0A030", "#8A63D2", "#1E8E7E"][i] }));
  for (const { id, title } of agents) await put(id.slice(3), { agent: title, problem: "The way through it is dark at night, and nobody finds the door at its end" });
  push({ type: "crew" });
  await until(async () => (await names()) === "garden bills lamp rug" && js(`document.querySelectorAll(".fl-ship.out:not(.flies)").length === 4`));
  await still();
  /** Each ship and its card on the screen: the middle of the ship, and of its card the left, the top and the height. */
  const PAIRS = `[...document.querySelectorAll(".fl-ship")].map((n) => { const id = /^At (\\w+)/.exec(n.getAttribute("aria-label"))[1], s = n.getBoundingClientRect(), c = document.querySelector('.va[aria-label="' + id + '"]:not(.va-poof) .vt-card')?.getBoundingClientRect(); return { id, out: n.classList.contains("out"), x: s.x + s.width / 2, y: s.y + s.height / 2, r: s.width / 2, card: c && { x: c.x, y: c.y, h: c.height } }; })`;
  const beside = ({ x, y, r, card: c }) => x + r <= c.x + 1 && x - r > c.x - 70 && y > c.y && y < c.y + c.h;
  const follow = async (move, ms = 2600) => {
    await chrome.run(`window.pairs = null; (() => { const all = [], began = performance.now(); (function next() { const at = performance.now() - began; all.push({ at, now: ${PAIRS} }); if (at < ${ms}) requestAnimationFrame(next); else window.pairs = all; })(); })()`);
    await move();
    const all = await until(() => js("window.pairs"), Boolean, ms + 6000);
    return Object.groupBy(all.flatMap(({ at, now }) => now.map((s) => ({ at, ...s }))), (s) => s.id);
  };
  /** The farthest in 16 ms: a busy machine draws fewer frames, and that is no leap. */
  const leaps = (all) => Math.max(...all.slice(1).map((s, i) => (s.at - all[i].at < 60 ? Math.hypot(s.x - all[i].x, s.y - all[i].y) * 16 / Math.max(16, s.at - all[i].at) : 0)));
  const first = (all, moved) => all.find((s) => moved(s, all[0]))?.at ?? Infinity;
  const shipMoved = (s, was) => Math.hypot(s.x - was.x, s.y - was.y) > 4, cardMoved = (s, was) => !s.card || Math.abs(s.card.y - was.card.y) + Math.abs(s.card.x - was.card.x) + Math.abs(s.card.h - was.card.h) > 0.5;
  const covered = () => js(`(() => { const over = [...document.querySelectorAll(".fl-ship.out, .fl-ship.out .fl-mark")].map((n) => n.getBoundingClientRect()).filter((r) => r.width), hit = new Set(), walk = document.createTreeWalker(document.querySelector(".va").parentElement, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode()); ) { if (!n.data.trim() || !n.parentElement.closest(".va-body")) continue; const range = document.createRange(); range.selectNodeContents(n); for (const t of range.getClientRects()) if (over.some((s) => s.left < t.right && t.left < s.right && s.top < t.bottom && t.top < s.bottom)) hit.add(n.data); }
    return [...hit]; })()`);
  const pairsNow = await js(PAIRS);
  await check("at a short card a ship stands at its left", ["bills", "lamp", "rug"].every((id) => pairsNow.find((s) => s.id === id && beside(s))), pairsNow);
  await check("and covers no words", !(await covered()).length, await covered());
  await shot("ships");
  let rides = await follow(() => put("rug", { important: true }));
  await check("it goes along with its card, from the first frame to the last", ["rug", "bills", "lamp"].every((id) => rides[id].every(beside) && cardMoved(rides[id].at(-1), rides[id][0])), Object.fromEntries(Object.entries(rides).map(([id, all]) => [id, all.find((s) => !beside(s))])));
  rides = await follow(() => put("lamp", { state: "you" }));
  const lamp = rides.lamp.at(-1), garden = rides.garden.at(-1);
  await check("with a card that comes to the front it flies over it, and down beside one that goes back", (await names()).startsWith("lamp garden") && lamp.y < lamp.card.y + 40 && lamp.x > lamp.card.x + 100 && beside(garden), [lamp, garden]);
  await check("without a leap, and not before the card", ["lamp", "garden"].every((id) => leaps(rides[id]) < 120 && first(rides[id], shipMoved) >= first(rides[id], cardMoved)), [leaps(rides.lamp), leaps(rides.garden), ...["lamp", "garden"].map((id) => [first(rides[id], shipMoved), first(rides[id], cardMoved)])]);
  await check("still no words are covered", !(await covered()).length, await covered());
  await shot("ships-front");
  const rest = await follow(async () => {}, 900);
  await check("nobody moves while nothing happens", ["garden", "rug", "bills"].every((id) => !rest[id].some((s) => Math.hypot(s.x - rest[id][0].x, s.y - rest[id][0].y) > 0.1)));
  await prove("lamp", "The lamp", { url: "https://made.example/lamp" });
  await put("lamp", { results: results(5, 5), state: "done", report: "It gives light." });
  await still();
  await chrome.run(`addEventListener("void-poof", () => { window.wentAt = performance.now(); }, { once: true }); window.leftAt = 0; (function look() { if (document.querySelector('.fl-ship[aria-label^="At lamp"].flies')) leftAt = performance.now(); else requestAnimationFrame(look); })()`);
  rides = await follow(() => js(`document.querySelector('${card("lamp")} .vt-got').click()`), 5000);
  const left = await js("[window.leftAt - window.wentAt, window.leftAt]");
  await check("when its card goes into the void it leaves at once", left[1] > 0 && left[0] < 200, left);
  const berth = await js(`(() => { const r = document.querySelector('.fl-berth[aria-label^="At lamp"]')?.getBoundingClientRect(); return r && [r.x + r.width / 2, r.y + r.height / 2]; })()`), last = rides.lamp.at(-1);
  await check("and flies home, though it is still at work", berth && !last.out && Math.hypot(last.x - berth[0], last.y - berth[1]) < 3 && leaps(rides.lamp) < 120, [berth, last, leaps(rides.lamp)]);
  const heir = (await names()).split(" ")[0];
  await check("the ship of the next card waits until that card moves", first(rides[heir], shipMoved) >= first(rides[heir], cardMoved) && rides[heir].at(-1).x > rides[heir].at(-1).card.x + 100, [first(rides[heir], shipMoved), first(rides[heir], cardMoved)]);
  await shot("ships-home");

  // ---- A press on a ship opens its agent's tab on the chat, as one on its card does ----
  const chat = () => js(`(() => { const box = document.querySelector("#copilot-strip"); return { open: box.querySelector("[role=tab][aria-selected=true]")?.title ?? null, small: box.classList.contains("small"), who: box.style.getPropertyValue("--who"), panel: Boolean(document.querySelector("dialog.cr-peek[open]")) }; })()`);
  const makeSmall = async () => { const [x, y] = await js(`(() => { for (let y = innerHeight - 20; y > 0; y -= 20) for (let x = 20; x < innerWidth; x += 20) { const on = document.elementFromPoint(x, y); if (VoidField.field.contains(on) && !on.closest(".va, button")) return [x, y]; } })()`); await chrome.click(x, y); await chrome.key("Escape"); return until(async () => (await chat()).small); };
  const pressShip = async (id, what = ".fl-ship.out") => {
    const at = await middle(`${what}[aria-label^="At ${id}"]`);
    if (!(await js(`Boolean(document.elementFromPoint(${at})?.closest('[aria-label^="At ${id}"]'))`))) return { hidden: at };
    await chrome.click(...at);
    await later(500);
    const now = await chat();
    await chrome.run(`document.querySelector("dialog.cr-peek[open]")?.close()`);
    return now;
  };
  const opens = (now, id) => now.open === `At ${id}` && !now.small && !now.panel && now.who === agents.find((a) => a.title === now.open).color;
  const line3 = await line(), [atWhole, ...atShort] = line3.map((c) => c.id);
  const bring = async (id) => { await js(`VoidField.show({ card: document.querySelector('${card(id)}').dataset.id })`); await still(); };
  await bring(atWhole);
  await makeSmall();
  let opened = await pressShip(atWhole);
  await check("a press on the ship of a whole card opens its agent's tab, in its colour, and makes a small chat large", opens(opened, atWhole), opened);
  await shot("ship-pressed");
  await chrome.run(`window.folds = 0; new MutationObserver(() => { if (document.querySelector("#copilot-strip").classList.contains("small")) folds++; }).observe(document.querySelector("#copilot-strip"), { attributeFilter: ["class"] })`);
  opened = await pressShip(atShort[0]);
  await check("one on the ship of a short card, too, and the open chat does not close in between", opens(opened, atShort[0]) && (await js("folds")) === 0, [opened, await js("folds ?? 0")]);
  await makeSmall();
  const z = await js("VoidField.camera().z");
  await chrome.mouse("mouseWheel", ...(await middle(`${card(atWhole)} h2`)), { deltaX: 0, deltaY: Math.log(z / 0.3) / 0.0015 });
  await still();
  for (const id of line3.map((c) => c.id)) {
    opened = await pressShip(id);
    await check(`from far away the light at "${id}" opens its agent`, opens(opened, id) && (await js("VoidField.camera().z")) < 0.4, opened);
  }
  await shot("ship-pressed-far");
  await makeSmall();
  opened = await pressShip("lamp", ".fl-berth");
  await check("one that has no card opens its tab from its place by the dock", opens(opened, "lamp"), opened);
  await makeSmall();
  opened = await pressShip(atShort[0], ".fl-berth");
  await still();
  const [sx, sy] = await middle(card(atShort[0]));
  await check("and with a card that place still leads to the card", opened.small && !opened.panel && opened.open === "At lamp" && sx > 0 && sx < 1196 && sy > 0 && sy < 1100, [opened, sx, sy]);
  await chrome.run(`window.looked = []; addEventListener("void-look", (e) => looked.push(e.detail.agent)); window.member = VoidChatState; window.VoidChatState = { ...member, guest: true }`);
  await pressShip(atShort[0]);
  await check("a guest gets what they had", (await js("looked")).join() === `at-${atShort[0]}`, await js("looked"));
  await chrome.run(`window.VoidChatState = member; VoidUnit.home()`);
  await still();

  // ---- The words say only what is known ----
  const ids = ["garden", "bills", "rug", "gate"], shown = [{ text: "It opens", state: "shown" }];
  agents = ids.map((id) => ({ id: `at-${id}`, title: `At ${id}`, state: "done", started_at: now, last_at: now, ended_at: now }));
  for (const id of ids) await put(id, { agent: `At ${id}`, important: false, state: "now", results: shown });
  push({ type: "crew" });
  const said = () => js(`[...document.querySelectorAll(".va[data-form] .vt-card")].map((c) => ({ form: c.closest(".va").dataset.form, word: (c.querySelector(".vt-top b") ?? c.querySelector(".vt-why"))?.innerText, text: c.innerText }))`);
  const all4 = (word) => (v) => v?.length === 4 && v.map((c) => c.form).sort().join() === "line,short,short,whole" && v.every((c) => c.word === (c.form === "whole" ? word[0] : word[1]));
  let words = await until(said, all4(["Agent finished", "Not checked yet"]));
  await check("an agent that ended with work nobody ticked: whole, short and one line say only that", all4(["Agent finished", "Not checked yet"])(words), words);
  const whole = words?.find((c) => c.form === "whole")?.text ?? "";
  await check("and so does its result, and no card says that somebody is checking", whole.includes("Ready, not checked yet") && !words.some((c) => /checking|being checked/i.test(c.text)), words);
  await check("the big one says it once, beside how its agent stands", /^Agent finished\s+Not checked yet\s/.test(whole), whole);
  await shot("not-checked");
  for (const id of ids) await put(id, { agent: `At ${id}`, state: "you", results: shown });
  words = await until(said, all4(["Waiting for you", "Waiting for you"]));
  await check("one that waits for the person says so, whole, short and as one line", all4(["Waiting for you", "Waiting for you"])(words), words);

  // ---- A place for each project ----
  await put("bread", { project: "Bakery", state: "you", results: results(1, 3) });
  await put("song", { project: "Choir", state: "now", results: results(1, 3) });
  await put("oven", { project: "Bakery", state: "now", results: results(0, 3) });
  const signs = () => js(`[...document.querySelectorAll(".vq")].map((n) => { const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }; return { name: n.dataset.project, words: n.querySelector("p").innerText, sign: box(n.querySelector(".vq-name")), ships: box(n.querySelector(".vq-ship")), letters: parseFloat(getComputedStyle(n.querySelector("h2")).fontSize) * VoidField.camera().z }; })`);
  await until(signs, (all) => all?.length === 3);
  await until(() => js("!VoidField.busy()")); // the ship has shown the new cards
  await still();
  await check("only a card that needs the person stands whole", (await look()).filter((c) => ["bread", "oven", "song"].includes(c.id)).map((c) => `${c.id} ${c.form}`).sort().join() === "bread whole,oven short,song short", await look());
  await js(`[...document.querySelectorAll("button")].find((b) => b.innerText === "Show all").click()`);
  await still();
  const seen = (b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= 1196 && b.y + b.h <= 1100;
  let all = await until(signs, (now) => now?.every((p) => seen(p.sign)));
  await still();
  all = await signs();
  await check("Show all shows every project, with a name that can be read", all.every((p) => seen(p.sign) && p.letters >= 13) && all.map((p) => `${p.name}: ${p.words}`).join() === "Other: 4 need you,Bakery: 1 needs you, 1 at work,Choir: 1 at work", all);
  await shot("places");
  const apart = (a, b) => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h;
  const boxes = await js(`[...document.querySelectorAll(".va")].map((e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })`);
  await check("nothing covers a name, nor the home of its ships", all.every((p) => p.ships.w > 0 && boxes.every((b) => apart(b, p.sign) && apart(b, p.ships))), [all, boxes]);
  await press('.vq[data-project="Bakery"] .vq-name');
  await until(() => js("VoidField.camera()"), (c) => c?.z > 0.5 && !c.flying);
  await still();
  const bakery = (await signs()).find((p) => p.name === "Bakery");
  await check("a press on a name goes there: its place fills the view", (await js("VoidField.camera().z")) > 0.5 && seen(bakery.sign) && seen(bakery.ships) && !seen((await signs()).find((p) => p.name === "Other").sign) && !seen((await signs()).find((p) => p.name === "Choir").ships), await signs());
  await shot("place");
  const was = await look(), [nx, ny] = await middle('.vq[data-project="Bakery"] .vq-name');
  await chrome.mouse("mouseMoved", nx, ny);
  await chrome.mouse("mousePressed", nx, ny, { button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 6; i++) await chrome.mouse("mouseMoved", nx, ny + 40 * i, { button: "left", buttons: 1 });
  const z2 = await js("VoidField.camera().z");
  await chrome.mouse("mouseReleased", nx, ny + 240, { button: "left", clickCount: 1 });
  await until(async () => (await look()).find((c) => c.id === "bread").y !== was.find((c) => c.id === "bread").y);
  await still();
  const moved = await look(), by2 = (id) => Math.round(moved.find((c) => c.id === id).y - was.find((c) => c.id === id).y);
  await check("dragged by its name a project goes with its cards, the others stay, and the view does too", Math.abs(by2("bread") - 240 / z2) < 3 && by2("oven") === by2("bread") && by2("song") === 0 && by2("bills") === 0 && (await js("VoidField.camera().z")) === z2, [by2("bread"), by2("oven"), by2("song"), z2]);
  for (const id of ["bread", "oven"]) await things.tool("canvas_remove", { id: canvas.showing(id).id }, "copilot") ?? canvas.tool("canvas_remove", { id: canvas.showing(id).id });
  await check("a project without cards leaves", (await until(signs, (left) => left.length === 2)).map((p) => p.name).join() === "Other,Choir", await signs());
  // ---- Who writes a face need not wait for a card that does not show it ----
  await still();
  asks = true;
  const write = async (id) => { const from = performance.now(); const out = await things.tool("thing_put", { id, face: "export default function Face() { return <p>Seen.</p>; }" }, "copilot"); return { drawn: out.drawn, note: out.note, ms: Math.round(performance.now() - from) }; };
  const cards = await line(), front = cards.find((c) => c.form === "whole"), behind = cards.findLast((c) => c.form !== "whole");
  const drew = await write(front.id), hidden = await write(behind.id);
  await check("a face on the card in front is drawn, and its writer hears so", drew.drawn === true, [front, drew]);
  await check("one behind another says that it shows something else, at once", hidden.drawn === false && /shows something else/.test(hidden.note) && hidden.ms < 4000, [behind, hidden]);
  asks = false;
  await chrome.run(`Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange", { bubbles: true }))`);
  const gone_ = await until(() => whereabouts.find((w) => w.away && open_.has(w.page)));
  await check("a page that goes to the background says so, by its name", Boolean(gone_), whereabouts);
  await chrome.run(`delete document.hidden; document.dispatchEvent(new Event("visibilitychange", { bubbles: true }))`);
  await check("and says when it is back", Boolean(await until(() => whereabouts.at(-1)?.away === false)), whereabouts);

  const errors = chrome.errors.filter((e) => !/WebGL|jsdelivr/.test(e));
  await check("the page had no errors", !errors.length, errors);
} finally {
  await chrome.close();
  server.stop(true);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
