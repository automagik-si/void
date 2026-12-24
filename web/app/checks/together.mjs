/**
 * Two people in one Void: the real bridge and world, and a real Chrome for each of them. What one does, the other sees.
 * `bun web/app/checks/together.mjs`, after `bun run build` here and `cargo build --release` in kernel. SHOTS=<folder> keeps pictures.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { CHROME, openChrome } from "./chrome.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const root = path.resolve(import.meta.dir, "../../.."), kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
for (const [file, how] of [[kernelBin, "cargo build --release in kernel"], [path.join(root, "web/matrix/dist/chat.js"), "bun run build in web/app"]]) if (!fs.existsSync(file)) { console.log(`run ${how} first`); process.exit(1); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-together-")), state = path.join(dir, "state");
const write = (file, text, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); };
const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const [port, kernelPort] = [await freePort(), await freePort()], here = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;
const person = (id, name, color) => ({ id, name, color, role: id === "ada" ? "owner" : "admin", kind: "human", auth: "automagik-id", expiresAt: Date.now() + 3_600_000 });
const sids = { ada: "a".repeat(32), ben: "b".repeat(32) };
write(path.join(state, "human_sessions.json"), JSON.stringify({ [sids.ada]: person("ada", "Ada", "#9CC5A1"), [sids.ben]: person("human-ben", "Ben", "#C58BF2") }));
write(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", owner_id: "ada", owner_name: "Ada", status: "connected", messages: [], conversation_id: "s1" }));
write(path.join(dir, ".local/bin/hc"), `#!/bin/sh
case $1 in
  ls) echo '{"terminals":[]}' ;;
  get) printf '{"address":"t90","state":"live","pid":1,"foreground":{"pid":1,"argv":[""'; find "${dir}" -name '*.json' -printf ',"%p"'; printf ']}}\\n' ;;
  send) echo '{}' ;;
  events) exec sleep 600 ;;
  *) exit 1 ;;
esac
`, 0o755);

const running = [], end = () => { for (const child of running) child.kill("SIGKILL"); };
process.once("exit", end);
running.push(spawn(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(state, "kernel")], { stdio: "ignore" }));
const later = (ms) => new Promise((go) => setTimeout(go, ms));
const until = async (get, ok = Boolean, ms = 15_000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await later(50); } };
await until(async () => (await fetch(`${kernelUrl}/health`)).ok);
running.push(spawn(process.execPath, [path.join(root, "bridge/void-bridge.mjs")], {
  env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, ".claude"), PATH: `${path.join(dir, ".local/bin")}:${process.env.PATH}`, HC_TERMINAL_SOCKET: path.join(dir, "no.sock"), VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_OWNER_ID: "ada",
    VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: kernelUrl, VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_MCP_REQUIRE_AUTH: "0" },
  stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"],
}));
await until(async () => (await fetch(`${here}/health`)).ok);
const post = (body, more) => fetch(`${here}/mcp?actor=copilot-claude&role=copilot`, { method: "POST", headers: { "Content-Type": "application/json", ...more }, body: JSON.stringify(body) });
const session = (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "check" } } })).headers.get("mcp-session-id");
const copilot = async (op, params) => (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "void_view", arguments: { op, params } } }, { "Mcp-Session-Id": session })).json()).result.structuredContent;

let failed = 0;
const check = async (what, ok, seen) => { if (!ok) { failed++; await shots(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
async function open(sid, { width = 1300, height = 860, remove = [] } = {}) {
  const chrome = await openChrome({ width, height, remove, args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"] });
  await chrome.send("Network.enable");
  await chrome.send("Network.setCookie", { name: "void_session", value: sid, url: here });
  const js = (code) => chrome.run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
  const page = { ...chrome, js, enter: async () => { await chrome.run("window.before = true"); await chrome.go(`${here}/matrix`); await until(() => js(`Boolean(!window.before && window.VoidTogether && VoidViewer() && document.body.classList.contains("ship-docked") && VoidField.camera().w)`)); } };
  return page;
}
const [ada, ben] = [await open(sids.ada, { remove: [dir] }), await open(sids.ben)];
const shots = async (name) => { if (process.env.SHOTS) for (const [who, page] of [["ada", ada], ["ben", ben]]) await page.shot(path.join(process.env.SHOTS, `${name}-${who}.png`)); };
const names = (page) => page.js(`[...document.querySelectorAll(".tg")].map((n) => n.querySelector(".tg-name").textContent)`);
/** Where on the canvas the other one is drawn. */
const drawn = (page) => page.js(`(() => { const n = document.querySelector(".tg"); if (!n) return null; const m = new DOMMatrix(n.style.transform), c = VoidField.camera(); return { x: (m.e - c.x) / c.z, y: (m.f - c.y) / c.z, edge: n.classList.contains("edge"), points: n.classList.contains("points"), says: n.title, sx: m.e, sy: m.f }; })()`);
const on = (page, x, y) => page.js(`(() => { const c = VoidField.camera(), v = VoidField.viewport.getBoundingClientRect(); return { x: (${x} - v.left - c.x) / c.z, y: (${y} - v.top - c.y) / c.z }; })()`);
const near = (a, b, by = 3) => a && b && Math.hypot(a.x - b.x, a.y - b.y) <= by;
const eye = (page) => page.js("VoidField.middle()");

// ---- Coming ----
await ada.enter();
await later(500);
await ada.mouse("mouseMoved", 500, 300);
await later(300);
await check("who is alone sees nobody, and the page says nothing of where they are", (await names(ada)).length === 0 && (await ada.js("VoidTogether.sent")) === 0, [await names(ada), await ada.js("VoidTogether.sent")]);
await ben.enter();
await check("who comes is there, by name", (await until(() => names(ada), (n) => n.length))?.join() === "Ben", await names(ada));
await check("and sees who was there before", (await until(() => names(ben), (n) => n.length))?.join() === "Ada", await names(ben));
await check("each in a color of their own", (await ada.js(`getComputedStyle(document.querySelector(".tg-face")).backgroundColor`)) !== (await ben.js(`getComputedStyle(document.querySelector(".tg-face")).backgroundColor`)));
await ben.mouse("mouseMoved", 700, 400);
const at = await on(ben, 700, 400);
await check("they are where they point", near(await until(() => drawn(ada), (d) => near(d, at)), at) && (await drawn(ada)).points, [await drawn(ada), at]);
await until(() => ben.js(`Boolean(document.querySelector(".tg-ship img")?.naturalWidth)`));
await shots("both");

// ---- Moving: how long until the other one sees it. Both browsers read the same clock. ----
await ada.run(`window.seen = null; (function look() { const n = document.querySelector(".tg"), w = window.want; if (n && w && !window.seen) { const m = new DOMMatrix(n.style.transform), c = VoidField.camera(); if (Math.hypot((m.e - c.x) / c.z - w.x, (m.f - c.y) / c.z - w.y) < 4) window.seen = performance.timeOrigin + performance.now(); } requestAnimationFrame(look); })()`);
await ben.run(`addEventListener("pointermove", () => { window.moved = performance.timeOrigin + performance.now(); }, true)`);
const took = [];
for (const [x, y] of [[300, 250], [900, 350], [420, 420], [800, 200], [350, 330], [760, 440]]) {
  const to = await on(ben, x, y);
  await ada.run(`window.seen = null; window.want = ${JSON.stringify(to)}`);
  await ben.mouse("mouseMoved", x, y);
  const seen = await until(() => ada.js("window.seen"), Boolean, 3000);
  took.push(Math.round(seen - (await ben.js("window.moved"))));
}
console.log(`     a move is seen after ${took.join(", ")} ms`);
await check("a move is seen within half a second", took.every((ms) => ms > 0 && ms < 500), took);

// ---- An even way, seen as one ----
await later(400);
await ada.js(`(() => { window.way = { news: [], seen: [] }; const from = performance.now();
  addEventListener("void-sse-event", (e) => { if (e.detail?.type === "walk") way.news.push(e.detail.t); });
  const look = () => { way.seen.push([performance.now(), document.querySelector(".tg")?.style.transform]); if (performance.now() - from < 4000) requestAnimationFrame(look); }; look(); })()`);
for (const end = Date.now() + 2000, from = Date.now(); Date.now() < end; await later(12)) await ben.mouse("mouseMoved", 300 + (Date.now() - from) / 5, 300);
await later(700);
const { news: told, seen: way } = await ada.js("window.way"), steps = way.filter(([, at], i) => i && at !== way[i - 1][1]).map(([t]) => t), rests = Math.max(...steps.slice(1).map((t, i) => t - steps[i]));
await check("each step says when it was", told.length > 10 && told.slice(1).every((t, i) => t > told[i]) && Math.abs(told.at(-1) - told[0] - 2000) < 400, told);
await check("and who goes evenly is never seen to stand on the way", steps.at(-1) - steps[0] > 1500 && rests < 400, [steps.at(-1) - steps[0], rests]);

// ---- Little traffic ----
await later(400);
const before = await ben.js("VoidTogether.sent"), t0 = Date.now();
for (let i = 0; i < 100; i++) await ben.mouse("mouseMoved", 500 + i, 300);
const burst = (await ben.js("VoidTogether.sent")) - before, secs = (Date.now() - t0) / 1000;
await check("many small moves are said ten times a second at most", burst <= secs * 10 + 2, [burst, secs]);
await later(500);
const quiet = await Promise.all([ada, ben].map((p) => p.js("VoidTogether.sent")));
await later(4000);
const after = await Promise.all([ada, ben].map((p) => p.js("VoidTogether.sent")));
await check("while nothing moves a page says at most once that it is still there", after.every((n, i) => n - quiet[i] <= 1), [quiet, after]);
await check("and nothing is drawn", await ada.js(`new Promise((go) => { let n = 0; const o = new MutationObserver((l) => { n += l.length; }); o.observe(document.querySelector(".tg-layer"), { attributes: true, subtree: true, childList: true }); setTimeout(() => go(n), 900); }).then((n) => window.drew = n) && true`) && (await later(1100), await ada.js("window.drew")) === 0, await ada.js("window.drew"));

// ---- At the edge, going there, following ----
await ada.run("VoidField.pan(-6000, -900)");
const sign = await until(() => drawn(ada), (d) => d?.edge);
await check("out of sight, a sign stands at the edge of what one sees", sign?.edge && sign.says === "Go to Ben" && sign.sx >= 0 && sign.sx <= 1300 && sign.sy > 60, sign);
await shots("edge");
await ada.click(sign.sx, sign.sy);
await check("a press goes to them", !(await until(() => drawn(ada), (d) => d && !d.edge && d.says === "Follow Ben")).edge, await drawn(ada));
await until(() => ada.js("!VoidField.camera().flying"));
const body = await ada.js(`(() => { const r = document.querySelector(".tg-body").getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
await ada.click(...body);
await check("one more follows them", (await until(() => drawn(ada), (d) => d?.says === "Stop following Ben"))?.says === "Stop following Ben", await drawn(ada));
await ben.run("VoidField.pan(-900, 300)");
await check("the view goes along", near(await until(async () => [await eye(ada), await eye(ben)], ([a, b]) => near(a, b, 4)).then(([a]) => a), await eye(ben), 4), [await eye(ada), await eye(ben)]);
await shots("following");
await ada.run("VoidField.pan(40, 0)");
await check("until one moves oneself", (await drawn(ada)).says !== "Stop following Ben");
const stays = await eye(ada);
await ben.run("VoidField.pan(500, 0)");
await later(700);
await check("and then the view stays", near(await eye(ada), stays, 1), [await eye(ada), stays]);

// ---- Ships ----
await check("on the owner's page the copilot's ship is docked at their portrait", (await ada.js(`[document.querySelector(".dk-own").hidden, getComputedStyle(document.getElementById("ship-body")).opacity]`)).join() === "true,1");
await check("on the other's page a ship of their own is, in their color", (await ben.js(`[document.querySelector(".dk-own").hidden, getComputedStyle(document.getElementById("ship-dock")).getPropertyValue("--ship").trim(), getComputedStyle(document.getElementById("ship-body")).opacity]`)).join() === "false,#C58BF2,0", await ben.js(`[document.querySelector(".dk-own").hidden, getComputedStyle(document.getElementById("ship-dock")).getPropertyValue("--ship"), getComputedStyle(document.getElementById("ship-body")).opacity]`));
await check("and the copilot's is at the portrait of whom it belongs to", await ben.js(`document.querySelector(".tg").hasAttribute("data-copilot")`) && !(await ada.js(`document.querySelector(".tg").hasAttribute("data-copilot")`)));

await check("a press on a ship of one's own opens one's own profile, not numbers that never come", await ben.js(`(() => {
  const r = document.querySelector(".dk-ship").getBoundingClientRect(); document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).click();
  const open = document.getElementById("profile-panel").matches(":popover-open"), numbers = !document.getElementById("ship-stats").hidden || Boolean([...document.querySelectorAll(".dk-sat")].find((n) => n.checkVisibility()));
  document.getElementById("profile-panel").hidePopover(); return open && !numbers;
})()`));

// ---- Who said what, and whose view the copilot moves ----
const write_ = async (page, text) => { await page.run(`window.VoidUnit.home(); document.getElementById("cs-input").focus()`); await page.type(text); await page.key("Enter", "Enter", "\r"); };
await write_(ben, "Where is the plan?");
const talk = (page) => page.js(`[...document.querySelectorAll("#cs-sky-chat .rm-words .vc")].map((n) => n.textContent.trim())`);
await check("what the other one asks the copilot stands in a talk of their own", JSON.stringify(await until(() => talk(ben), (w) => w?.length)) === '["Where is the plan?"]', await talk(ben));
await later(600);
await check("and the owner's page has nothing of it", !(await ada.js(`document.body.textContent`)).includes("Where is the plan?"));
await shots("chat");
await later(4200); // nobody has moved their view for a while
const wasAt = await eye(ben);
await copilot("canvas_show", { x: 5000, y: 5000 });
await check("what the copilot shows, it shows to whom it belongs to", near(await until(() => eye(ada), (m) => near(m, { x: 5000, y: 5000 }, 300)), { x: 5000, y: 5000 }, 300), await eye(ada));
await later(900);
await check("and moves nobody else's view, whose own ship stays docked", near(await eye(ben), wasAt, 1) && !(await ben.js(`document.querySelector(".dk-own").hidden`)), [await eye(ben), wasAt]);

// ---- Going ----
const shut = Date.now();
await ben.go("about:blank");
await until(async () => (await names(ada)).length === 0);
const gone = Date.now() - shut;
console.log(`     who closes the page is gone after ${gone} ms`);
await check("who leaves is gone within half a second", (await names(ada)).length === 0 && gone < 500, gone);

// Ben has Void open somewhere else, too.
const other = new AbortController(), his = { cookie: `void_session=${sids.ben}`, "Content-Type": "application/json" };
await fetch(`${here}/api/matrix/events?client_id=elsewhere`, { headers: his, signal: other.signal });
await fetch(`${here}/api/matrix/walk`, { method: "POST", headers: his, body: JSON.stringify({ client_id: "elsewhere", x: 40, y: 40, pose: "look", view: { x: 40, y: 40, w: 900 } }) });
await ben.enter();
await until(() => names(ben), (n) => n.includes("Ada"));
await check("with two pages open nobody sees themselves, and others see them once", (await names(ben)).join() === "Ada" && (await names(ada)).join() === "Ben", [await names(ben), await names(ada)]);
other.abort();
await ben.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, deviceScaleFactor: 2, mobile: true });
await ben.send("Emulation.setTouchEmulationEnabled", { enabled: true });
await ben.enter();
await until(() => names(ben), (n) => n.length);
await later(600);
const small = await ben.js(`(() => { const r = document.querySelector(".tg-face").getBoundingClientRect(); return [r.width, r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight]; })()`);
await check("on a phone the portrait is small and on the screen", small[0] <= 26 && small[1], small);
await check("a phone says where it looks", (await until(() => drawn(ada), Boolean)) && !(await drawn(ada)).points, await drawn(ada));
await shots("phone");
await check("no page made an error", ![...ada.errors, ...ben.errors].length, [...ada.errors, ...ben.errors]);
console.log(failed ? `${failed} failed` : "together: all good");
await ada.close(); await ben.close();
end();
process.exit(failed ? 1 : 0);
