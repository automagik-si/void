/**
 * The small dashboard of a card in a real Chrome: `bun web/app/checks/dash.mjs`. With `show` it serves its page for a
 * person instead, a made-up agent that lives for a minute, and draws it again whenever the code changes.
 */
import fs from "node:fs";
import path from "node:path";
import { CHROME, openChrome } from "./chrome.mjs";

const HERE = import.meta.dir, show = process.argv[2] === "show", listeners = new Set();
async function script() {
  const built = await Bun.build({ entrypoints: [path.join(HERE, "dash-page.tsx")], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
  if (!built.success) throw new AggregateError(built.logs);
  return built.outputs[0].text();
}
const FRAME = `body { margin: 0; padding: 24px; box-sizing: border-box } h1 { margin: 32px 4px 14px; font: 500 15px "DM Sans", system-ui, sans-serif; color: var(--space-muted) } h1:first-child { margin-top: 0 }
  section { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start } article { box-sizing: border-box; padding: 18px 24px 20px; border-radius: 18px; box-shadow: 0 0 0 1px var(--vc-line), var(--lift); color: var(--space-ink); font: 400 15px/1.45 "DM Sans", system-ui, sans-serif }
  article > p { margin: 0 0 6px; font-size: 14px; font-weight: 600; color: var(--space-muted) } article > h2 { margin: 0 0 14px; font-size: 26px; font-weight: 600; line-height: 1.2; letter-spacing: -.015em }
  :root { --vc-line: #3b364f } :root[data-theme="day"] { --vc-line: #e2dce8 }
  @font-face { font-family: "DM Sans"; font-weight: 100 1000; src: url(/font.woff2) format("woff2") }`;
const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>The small dashboard</title><link rel="stylesheet" href="/flight.css"><style>${FRAME}</style><body><div id="all"></div><script type="module" src="/page.js"></script>`;
const both = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>The small dashboard</title><style>body { margin: 0 } iframe { display: block; width: 100%; border: 0 }</style>
  ${["day", "night"].map((t) => `<iframe title="One agent, ${t}" src="/one?theme=${t}&speed=60"></iframe><iframe title="Every state, ${t}" src="/one?theme=${t}&states"></iframe>`).join("")}
  <script>for (const f of document.querySelectorAll("iframe")) f.onload = () => new ResizeObserver(() => { f.style.height = f.contentDocument.documentElement.offsetHeight + "px"; }).observe(f.contentDocument.body);
  new EventSource("/changes").onmessage = () => location.reload();</script>`;
const html = (text) => new Response(text, { headers: { "Content-Type": "text/html" } });
const server = Bun.serve({
  hostname: "127.0.0.1", port: Number(process.env.PORT) || 0, idleTimeout: 0,
  async fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname === "/") return html(both);
    if (pathname === "/one") return html(page);
    if (pathname === "/page.js") return new Response(await script(), { headers: { "Content-Type": "text/javascript" } });
    if (pathname === "/flight.css") return new Response(Bun.file(path.join(HERE, "../../matrix/flight.css")));
    if (pathname === "/font.woff2") return new Response(Bun.file(path.join(HERE, "../node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2")));
    if (pathname === "/changes") {
      let tell;
      return new Response(new ReadableStream({ start(c) { tell = () => c.enqueue("data: 1\n\n"); listeners.add(tell); }, cancel() { listeners.delete(tell); } }), { headers: { "Content-Type": "text/event-stream" } });
    }
    return new Response("no", { status: 404 });
  },
});
if (show) {
  let soon;
  for (const dir of [HERE, path.join(HERE, "../src")]) fs.watch(dir, () => { clearTimeout(soon); soon = setTimeout(() => listeners.forEach((f) => f()), 300); });
  console.log(`Preview: http://127.0.0.1:${server.port}/`);
  await new Promise(() => {});
}
if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }

let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const later = (ms) => new Promise((go) => setTimeout(go, ms));
const until = async (get, ok = Boolean, ms = 8000) => { for (const stop = Date.now() + ms; ;) { const v = await get(); if (ok(v) || Date.now() > stop) return v; await later(50); } };
const chrome = await openChrome({ width: 1200, height: 1000 });
const open = async (more = "") => { await chrome.go("about:blank"); await chrome.go(`http://127.0.0.1:${server.port}/one?bare${more}`); await until(() => chrome.run("typeof put").catch(() => ""), (v) => v === "function"); };
const put = (agents, wide) => chrome.run(`put(${JSON.stringify(agents)}, ${wide})`);
const text = () => chrome.run("document.body.innerText");
/** Of the one dashboard there: its sentence, and each tile as [label, figure, whether something is drawn]. */
const seen = () => chrome.run(`({ now: document.querySelector(".da-now p").innerText, about: document.querySelector(".da-now small").innerText, tiles: [...document.querySelectorAll(".da-tile")].map((t) => [t.querySelector("dt").innerText, t.querySelector("dd").innerText, Boolean(t.querySelector(".da-line"))]), hint: document.querySelectorAll(".da-tile")[1].title })`);
const MIN = 60_000, ago = (min) => new Date(Date.now() - min * MIN).toISOString(), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const WORKING = { state: "working", started_at: ago(31.2), last_at: ago(0), now: "Reading the pages.", now_at: ago(1), cost_usd: 6.84, estimate: { low_ms: 15 * MIN, high_ms: 90 * MIN, words: "15 min to 1.5 h more", why: "From 23 earlier agents" }, numbers: [{ value: "12 of 40", label: "pages read" }, { value: "3", label: "mistakes found" }] };
const LONG = { ...WORKING, started_at: ago(9 * 60 + 59.2), cost_usd: 99999, now: `${"Sorting very many old letters ".repeat(4)}Donaudampfschifffahrt`, estimate: { low_ms: 45 * MIN, high_ms: 150 * MIN, words: "45 min to 2.5 h more", why: "" }, numbers: [{ value: "12,204 of 13,900", label: "letters sorted by their writer" }, { value: "about three quarters", label: "sure" }, { value: "Donaudampfschifffahrtsgesellschaft", label: "Rechtsschutzversicherungsgesellschaften" }] };
const FINISHED = { ...WORKING, state: "done", started_at: ago(30.2), ended_at: ago(2), estimate: null };

// ---- What it says ----
await open();
await put([WORKING]);
let s = await seen();
check("its own words, the three figures, then its own count", s.now === "Reading the pages." && s.about === "Now" && same(s.tiles, [["Time so far", "31 min", false], ["Time left", "15 min – 1.5 h", true], ["Cost so far", "$6.84", false], ["Pages read", "12 of 40", true], ["Mistakes found", "3", false]]), s);
check("why it guesses so is in the tooltip", s.hint.includes("From 23 earlier agents"), s.hint);
const drawn = await chrome.run(`(() => { const [line, gone, band] = [".da-line", ".da-gone", ".da-band"].map((q) => document.querySelector(q).getBoundingClientRect()); return [(gone.right - line.left) / line.width, (band.left - line.left) / line.width, (band.right - line.left) / line.width]; })()`);
check("the band goes from the soonest to the latest end", [31.2 / 121.2, 46.2 / 121.2, 1].every((v, i) => Math.abs(drawn[i] - v) < 0.01), drawn);
const sizes = await chrome.run(`[...[".da-now p", ".da-figure b"].map((q) => parseFloat(getComputedStyle(document.querySelector(q)).fontSize)), Math.max(...[...document.querySelectorAll(".da *")].map((e) => parseFloat(getComputedStyle(e).fontSize)))]`);
check("what it does now is the largest text", sizes[0] > sizes[1] && sizes[0] === sizes[2], sizes);
for (const [what, one] of [["nothing at all", {}], ["only a state", { state: "working" }], ["null everywhere", { state: "working", started_at: null, ended_at: null, last_at: null, now: null, now_at: null, estimate: null, cost_usd: null, numbers: null }], ["only that it ended", { state: "done" }]]) {
  await put([one]);
  s = await seen();
  check(`${what}: it says that it does not know`, s.now && s.tiles.length === 3 && s.tiles.every(([, v, d]) => v === "Not known" && !d) && !/NaN|null|undefined|Invalid/.test(await text()), s);
}
await put([{ ...WORKING, estimate: { low_ms: null, high_ms: null, words: "Too early to say", why: "Only 5" } }]);
s = await seen();
check("a guess without numbers is its words, and nothing is drawn", same(s.tiles[1], ["Time left", "Too early to say", false]) && s.hint.includes("Only 5"), s);
await put([{ state: "working", started_at: ago(0.5), now: null }]);
s = await seen();
check("before its first words it has just started", s.now === "Just started" && s.tiles[0][1] === "< 1 min", s);
await put([{ ...WORKING, now_at: ago(12.3) }]);
check("old words say how old they are", (await seen()).about === "Said 12 min ago", await seen());
await put([{ ...WORKING, state: "quiet", last_at: ago(14.3) }]);
check("a quiet one says for how long", (await seen()).about === "Quiet for 14 min", await seen());
await put([FINISHED]);
s = await seen();
check("a finished one says what it took, and no time left", s.about === "Its last words" && s.tiles[0].join() === "Time taken,28 min,false" && s.tiles[1][0] === "Finished at" && /^(\d\d:\d\d|\d+ \S+|\S+ \d+)$/.test(s.tiles[1][1]) && s.tiles[2][0] === "Cost in all" && !/left/i.test(await text()), s);
await put([{ ...FINISHED, state: "failed" }]);
check("one that failed says so", (await seen()).tiles[1][0] === "Failed at", await seen());
await put([{ ...FINISHED, terminal: true }]);
check("one that only ended its turn is resting", (await seen()).tiles[1][0] === "Resting since", await seen());

// ---- What moves ----
const moving = () => chrome.run("document.getAnimations().map((a) => a.effect.target.className || a.effect.target.tagName)");
await open();
await put([WORKING]);
check("nothing moves when it is found", same(await moving(), []), await moving());
await put([{ ...WORKING }]);
check("nor when it is told the same again", same(await moving(), []), await moving());
await put([{ ...WORKING, now: "Writing the new pages." }]);
check("new words replace the old ones, and only they move", (await seen()).now === "Writing the new pages." && !(await text()).includes("Reading") && same(await moving(), ["P"]), [await moving(), await text()]);
await chrome.run(`window.costs = new Set(); (function look() { costs.add(document.querySelectorAll(".da-tile dd")[2].innerText); requestAnimationFrame(look); })()`);
await put([{ ...WORKING, cost_usd: 9.5 }]);
const costs = await until(() => chrome.run("[...costs]"), (c) => c.at(-1) === "$9.50");
check("the cost counts up to the new one", costs.length > 3 && costs[0] === "$6.84" && costs.at(-1) === "$9.50" && costs.every((c, i) => !i || c > costs[i - 1]), costs);
await chrome.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
await put([{ ...WORKING, now: "Quite another thing.", cost_usd: 20 }]);
await later(60);
check("who asked for less motion sees the new ones at once", (await seen()).tiles[2][1] === "$20.00" && same(await moving(), []), [await seen(), await moving()]);
await chrome.send("Emulation.setEmulatedMedia", { features: [] });

// ---- One clock ----
await open("&speed=120");
await put(Array(12).fill({ state: "working", started_at: ago(3.2) }));
const minutes = () => chrome.run(`[...document.querySelectorAll(".da-tile:first-child dd")].map((d) => parseInt(d.innerText))`);
const [first, clocks] = [await minutes(), await chrome.run("timers")];
const after = await until(minutes, (m) => m.every((v, i) => v > first[i]));
check("the time of 12 dashboards goes on with one clock", first.length === 12 && after.every((v, i) => v > first[i]) && clocks.length === 1 && (await chrome.run("timers.length")) === 1, { first, after, clocks });
await open();
await put(Array(12).fill(FINISHED));
check("finished ones need no clock", (await chrome.run("timers.length")) === 0, await chrome.run("timers"));

// ---- Room ----
const outside = `[...document.querySelectorAll(".da")].flatMap((card) => [...card.querySelectorAll(".da-tile, .da-now")].flatMap((box) => { const b = box.getBoundingClientRect(), c = card.getBoundingClientRect(), r = document.createRange(); r.selectNodeContents(box); const room = box.matches(".da-tile") ? 6 : 0; return [...r.getClientRects(), { left: b.left, right: b.right - room, bottom: b.bottom }].filter((x) => x.right > Math.min(b.right, c.right) - room + 0.5 || x.left < c.left - 0.5 || (box.matches(".da-tile") && x.bottom > b.bottom + 0.5)).map((x) => [box.innerText, Math.round(x.right - b.right), Math.round(x.bottom - b.bottom)]); }))`;
for (const wide of [520, 360]) {
  await open();
  await put([WORKING, LONG, { ...LONG, state: "quiet", last_at: ago(700) }, { ...LONG, state: "stopped", ended_at: ago(3000) }, {}], wide);
  await chrome.run("document.fonts.ready.then(() => 1)");
  const out = await chrome.run(outside);
  const cut = await chrome.run("[...document.querySelectorAll('.da-now p')].filter((p) => p.scrollHeight > p.clientHeight + 1).length");
  check(`a long sentence is there to its end at ${wide} px`, cut === 0, cut);
  check(`everything stays inside at ${wide} px`, !out.length && (await chrome.run("document.querySelectorAll('.da').length")) === 5, out);
}
check("the page made no error", !chrome.errors.length, chrome.errors);
await chrome.close();
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
