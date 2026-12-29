/**
 * A new version arrives, in a real Chrome: the number turns, the light runs out, the line says what is new, and what one
 * was doing stays. The real bridge, world and page, from a copy of this checkout with a history of its own, in which the
 * check lands changes. `bun web/app/checks/update.mjs`, after `bun run build` here and `cargo build --release` in kernel.
 * SHOTS=<folder> keeps pictures.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { CHROME, openChrome } from "./chrome.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const root = path.resolve(import.meta.dir, "../../.."), kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
for (const [file, how] of [[kernelBin, "cargo build --release in kernel"], [path.join(root, "web/matrix/dist/chat.js"), "bun run build in web/app"]]) if (!fs.existsSync(file)) { console.log(`run ${how} first`); process.exit(1); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-update-")), state = path.join(dir, "state"), copy = path.join(dir, "void");
const write = (file, text, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); };
const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const later = (ms) => new Promise((go) => setTimeout(go, ms));
const until = async (get, ok = Boolean, ms = 20_000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await later(40); } };

// ---- A Void at version 122 ----
fs.cpSync(root, copy, { recursive: true, filter: (from) => !["node_modules", ".git", "kernel"].includes(path.basename(from)) });
fs.symlinkSync(path.join(root, "bridge/node_modules"), path.join(copy, "bridge/node_modules"));
const git = (args, input) => { const r = spawnSync("git", ["-C", copy, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { input }); if (r.status) throw new Error(`git ${args[0]}: ${r.stderr}`); };
const land = (subject, change = () => {}) => { change(); git(["add", "-A"]); git(["commit", "-q", "--allow-empty", "-m", subject]); };
git(["init", "-q", "-b", "dev"]);
git(["fast-import", "--quiet"], Array.from({ length: 121 }, (_, i) => `commit refs/heads/dev\ncommitter t <t@t> ${1_700_000_000 + i} +0000\ndata 3\nold\n`).join("\n"));
land("feat: people in one Void see each other on the canvas");
/** What a landed change to the page does to its files. */
const page = () => fs.appendFileSync(path.join(copy, "web/matrix/phone.js"), "\n");

const [port, inner, kernelPort] = [await freePort(), await freePort(), await freePort()], here = `http://127.0.0.1:${port}`, sid = "a".repeat(32);
write(path.join(state, "human_sessions.json"), JSON.stringify({ [sid]: { id: "ada", name: "Ada", role: "owner", kind: "human", auth: "automagik-id", expiresAt: Date.now() + 3_600_000 } }));
write(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", status: "connected", messages: [{ id: "m1", from: "copilot", author: "Claude", text: "The garden is nearly done." }], conversation_id: "s1" }));
const crewDir = path.join(dir, ".claude/projects/-made-up/s1/subagents");
write(path.join(crewDir, "agent-a1.meta.json"), JSON.stringify({ description: "Draw the garden" }));
write(path.join(crewDir, "agent-a1.jsonl"), `${JSON.stringify({ timestamp: new Date().toISOString(), type: "assistant", message: { model: "claude-sonnet-5-6", stop_reason: "tool_use", content: [{ type: "text", text: "Looking." }] } })}\n`);
write(path.join(dir, ".local/bin/hc"), "#!/bin/sh\ncase $1 in events) exec sleep 600 ;; esac\nexit 1\n", 0o755);

const running = new Set();
process.once("exit", () => { for (const child of running) child.kill("SIGKILL"); });
const run = (...args) => { const child = spawn(...args); running.add(child); return child; };
const stop = (child) => new Promise((done) => { running.delete(child); child.once("exit", (code, signal) => done(signal)); child.kill(); });
run(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(state, "kernel")], { stdio: "ignore" });
await until(async () => (await fetch(`http://127.0.0.1:${kernelPort}/health`)).ok);
// Who stands in front of Void, as Tailscale does: while nobody listens it answers 502. `onNews` is called when a page is told that files changed.
const open = new Set();
let onNews = null;
const front = net.createServer((from) => {
  const to = net.connect(inner, "127.0.0.1");
  let up = false;
  open.add(from);
  to.on("connect", () => { up = true; from.pipe(to); to.pipe(from); });
  to.on("data", (d) => { if (onNews && d.includes('"type":"hmr"')) { const then = onNews; onNews = null; then(); } });
  to.on("error", () => { if (up) from.destroy(); else from.once("data", () => from.end("HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")); }).on("close", () => { if (up) from.end(); });
  from.on("error", () => {}).on("close", () => { open.delete(from); to.destroy(); });
});
await new Promise((ready) => front.listen(port, "127.0.0.1", ready));
async function startVoid() {
  const child = run(process.execPath, [path.join(copy, "bridge/void-bridge.mjs")], {
    env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, ".claude"), PATH: `${path.join(dir, ".local/bin")}:${process.env.PATH}`, HC_TERMINAL_SOCKET: path.join(dir, "no.sock"), VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"),
      VOID_PORT: String(inner), VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_PUBLIC_ORIGIN: here, VOID_KERNEL_URL: `http://127.0.0.1:${kernelPort}`, VOID_EMPTY: "1", VOID_MCP_REQUIRE_AUTH: "0" },
    stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"],
  });
  await until(async () => (await fetch(`${here}/health`)).ok);
  return child;
}
let bridge = await startVoid();
async function view(op, params) {
  const post = (body, more) => fetch(`${here}/mcp?actor=copilot-claude&role=copilot`, { method: "POST", headers: { "Content-Type": "application/json", ...more }, body: JSON.stringify(body) });
  const id = (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "check" } } })).headers.get("mcp-session-id");
  return (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "void_view", arguments: { op, params } } }, { "Mcp-Session-Id": id })).json()).result.structuredContent;
}

let failed = 0, chrome;
const shot = async (name) => { if (process.env.SHOTS) await Promise.race([chrome.shot(path.join(process.env.SHOTS, `${name}.png`)), later(4000)]); };
const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const js = (code) => chrome.run(`(async () => JSON.stringify(await (${code})))()`).then((v) => v && JSON.parse(v));
// From its first moment each page writes down what the tag, the light, the line and the cards do.
const WATCH = `(() => {
  const seen = window.seen = { signs: 0, light: 0, lights: 0, lit: 0, moved: 0, words: [], first: null, held: null, lasted: 0, at: null };
  const arc = CanvasRenderingContext2D.prototype.arc;
  CanvasRenderingContext2D.prototype.arc = function (x, y, r, ...more) { if (r > 20 && this.canvas.className === "uv-light") seen.at ??= [x, y]; return arc.call(this, x, y, r, ...more); };
  let last = 0;
  let was = false;
  addEventListener("pagereveal", (e) => { seen.held = Boolean(e.viewTransition); e.viewTransition?.ready.catch((err) => { seen.held = String(err); }); });
  if (location.pathname === "/matrix") sessionStorage.setItem("check.loads", Number(sessionStorage.getItem("check.loads") ?? 0) + 1);
  requestAnimationFrame(function look(now) {
    const tag = document.getElementById("void-version"), light = document.querySelector(".uv-light"), line = document.querySelector(".uv-line");
    if (tag && !tag.hidden) seen.first ??= tag.textContent;
    const signs = document.querySelectorAll(".uv-sign").length;
    seen.signs = Math.max(seen.signs, signs);
    if (light) { seen.light++; if (!was) seen.lights++; }
    was = Boolean(light);
    if (signs || light) seen.lasted += Math.min(50, now - last); // as on a computer that keeps pace
    last = now;
    if (light) for (const c of document.querySelectorAll(".va")) if (c.getAnimations().some((a) => a.effect.getKeyframes().some((k) => k.translate && k.translate !== "0px"))) seen.moved++;
    const word = [tag?.dataset.is, tag?.dataset.word, line && !line.hidden ? line.querySelector(".uv-words").textContent : ""].join("|");
    if (seen.words.at(-1) !== word) seen.words.push(word);
    requestAnimationFrame(look);
  });
})()`;
const cam = () => js(`(() => { const c = window.VoidField.camera(); return [c.x, c.y, c.z].map((n) => Math.round(n * 100) / 100); })()`);
const loadsNow = () => js(`Number(sessionStorage.getItem("check.loads"))`).catch(() => null); // a page of the browser itself has none
const number = () => js(`document.getElementById("void-version").textContent`);
const line = () => js(`(() => { const l = document.querySelector(".uv-line"); return l.hidden ? null : l.querySelector(".uv-words").textContent; })()`);
/** Whether it can be seen and pressed: in the window, and nothing over it. */
const reach = (selector) => js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}), r = e.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.width > 20 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && e.contains(at); })()`);
const born = () => js("performance.timeOrigin");
const anew = (old) => until(born, (t) => t && t !== old);
const ready = () => until(() => js(`Boolean(document.body.classList.contains("field-open") && document.querySelector('.va[data-id="garden"] .vt-card') && document.querySelector("#cs-input") && !document.getElementById("void-version").hidden)`), Boolean, 60_000);
const press = async (selector) => { const at = await js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`); await chrome.click(...at); };
const near = (a, b) => a.every((n, i) => Math.abs(n - b[i]) < 0.6);
/** Pictures of the arrival, one after another. */
async function film(name) { if (!process.env.SHOTS) return; const began = Date.now(); for (let i = 0; Date.now() - began < 5000; i++) await shot(`${name}-${String(i).padStart(2, "0")}-${Date.now() - began}`); }

try {
  await until(async () => (await (await fetch(`${here}/api/things`, { headers: { cookie: `void_session=${sid}` } })).json()).things.some((t) => t.id === "work"));
  await view("thing_put", { id: "garden", kind: "task", data: { title: "A garden", state: "now", agent: "Draw the garden", results: [{ text: "Roses along the wall", state: "checked" }, { text: "A bench in the shade", state: "open" }] } });
  for (const [id, title] of [["bread", "Bread"], ["harbour", "The harbour"]]) await view("thing_put", { id, kind: "task", data: { title, state: "now" } });

  for (const size of ["large", "phone"]) {
    console.log(`-- ${size}`);
    const small = size === "phone";
    chrome = await openChrome({ width: small ? 390 : 1400, height: small ? 844 : 900, args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"], remove: small ? [dir] : [] });
    await chrome.send("Network.setCookie", { name: "void_session", value: sid, url: here, httpOnly: true, sameSite: "Lax" });
    await chrome.send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH });
    await chrome.go(`${here}/matrix`);
    await ready();
    await later(2500);
    const start = await number();
    await check("whoever comes for the first time sees the version, and nothing moves", /^v0\.1\.\d+$/.test(start) && (await js("seen.signs + seen.light")) === 0 && (await line()) === null, [start, await js("seen")]);

    // ---- A change to the page lands ----
    const talk = small ? null : await js(`(() => { window.VoidUnit.go({ to: "agent", id: "a1", name: "Draw the garden" }); return window.VoidUnit.aim(); })()`);
    await chrome.run(`document.getElementById("btn-theme").click(); window.VoidField.pan(-83, -61)`);
    if (small) await js(`(document.activeElement.blur(), 1)`);
    await later(700);
    const before = await cam();
    let page_ = await born();
    land("feat: ships fly home when a card is done", page);
    await anew(page_);
    await film(`${size}-lands`);
    await ready();
    const next = `v0.1.${Number(start.split(".")[2]) + 1}`;
    await until(number, (n) => n === next); // on a phone the line comes first, and the number turns after it
    await until(() => js(`seen.lights > 0 && !document.querySelector(".uv-light")`)); // all of it is over
    await until(line);
    let seen = await js("seen");
    const turning = [...next].filter((sign, i) => sign !== start[i]).length;
    await check("the new page begins with the old number, only the signs that differ turn, and the new one stands", seen.first === start && seen.signs === turning && (await number()) === next, [seen, await number()]);
    await check("the picture of the page before stayed until this one was drawn", seen.held === true, seen.held);
    await check("the light runs out once, and cards it passes give a little", seen.lights === 1 && seen.light > 5 && seen.moved > 0, seen);
    await check("it begins at the number, on a phone at one's own picture", await js(`(() => { const r = document.querySelector(${small ? '"#inspect-author"' : '"#void-version"'}).getBoundingClientRect(), [x, y] = window.seen.at; return r.width > 20 && x > r.left && x < r.right && y > r.top && y < r.bottom; })()`), (await js("seen")).at);
    await until(() => js(`!document.querySelector(".uv-light")`));
    seen = await js("seen");
    await check("all of it is over in three seconds", seen.lasted > 800 && seen.lasted < 3000, seen.lasted);
    await check("the line says in plain words what is new", (await line()) === "Ships fly home when a card is done", await line());
    await check("it is in view and nothing covers it, beside the number, on a phone under the bar and with the number", (await reach(".uv-line")) && await js(small
      ? `document.querySelector(".uv-line").getBoundingClientRect().top >= document.querySelector(".topbar").getBoundingClientRect().bottom && document.querySelector(".uv-number").textContent === ${JSON.stringify(next)} && document.querySelector(".uv-number").offsetWidth > 20`
      : `(() => { const r = document.querySelector(".uv-line").getBoundingClientRect(), t = document.getElementById("void-version").getBoundingClientRect(); return r.left >= t.right && Math.abs(r.top + r.height / 2 - t.top - t.height / 2) < 4; })()`));
    await later(900);
    await check("the view is where it was", near(await cam(), before), [before, await cam()]);
    await check("the night is still night", (await js("document.documentElement.dataset.theme ?? null")) === null);
    if (!small) await check("the open tab is still open", (await js("window.VoidUnit.aim()")).id === talk.id, await js("window.VoidUnit.aim()"));
    await shot(`${size}-line`);
    await press(".uv-line");
    await later(400);
    const rows = await js(`[...document.querySelectorAll("#void-news li")].map((l) => [l.querySelector("b").textContent, l.querySelector("p").textContent, l.dataset.new !== undefined])`);
    await check("a press shows the last few, and which are new", rows.length === 5 && rows[0].join() === `${next},Ships fly home when a card is done,true` && !rows[1][2], rows);
    await check("they are in view", await js(`(() => { const r = document.getElementById("void-news").getBoundingClientRect(); return document.getElementById("void-news").matches(":popover-open") && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`));
    await shot(`${size}-news`);
    await chrome.key("Escape");
    if (small) { // and the number behind one's own picture opens the same
      await later(300);
      await press("#inspect-author");
      await later(400);
      await check("the number stands behind one's own picture", await reach("#void-version"));
      await shot(`${size}-picture`);
      await press("#void-version");
      await later(400);
      await check("and opens what is new there, too, over it", (await reach("#void-news")) && await js(`document.getElementById("void-news").matches(":popover-open")`));
      await shot(`${size}-news-picture`);
      await js(`(document.getElementById("void-news").hidePopover(), document.getElementById("profile-panel").hidePopover(), 1)`);
    }
    await chrome.run(`document.getElementById("btn-theme").click()`);

    // ---- Somebody writes: it waits. And then the server itself starts anew ----
    await press("#cs-input");
    await chrome.type("Could the bench stand under");
    await chrome.run(`document.getElementById("cs-input").setSelectionRange(10, 10)`);
    page_ = await born();
    land("fix: the bench stands in the shade");
    const gone = stop(bridge);
    await until(() => js(`document.getElementById("void-version").dataset.is`), (is) => is === "updating", 6000);
    await check("while the server is away the tag says that it is updating", (await js(`document.getElementById("void-version").dataset.word`)) === "updating" && (await number()) === next, await js("seen.words"));
    await check("in place of what was new, on a phone in the line itself", (await line()) === (small ? "updating" : null), await line());
    await check("and nothing else on the screen speaks of an error", !(await js(`document.body.innerText`)).match(/error|failed|not answer|unavailable|disconnected/i), (await js(`document.body.innerText`)));
    await shot(`${size}-updating`);
    await check("the server ended as it always did", (await gone) === "SIGTERM", await gone);
    bridge = await startVoid();
    await until(() => js(`document.getElementById("void-version").dataset.is`), (is) => is === "waits");
    await later(1800);
    await check("a page in which somebody writes waits, says so, and is still the old one", (await born()) === page_ && (await number()) === next && (await js(`document.getElementById("void-version").dataset.is`)) === "waits", await js("seen.words"));
    await shot(`${size}-waits`);
    // The same for words to everybody: they alone keep the page.
    const put = (to, words) => js(`(() => { const f = document.querySelector(${JSON.stringify(to)}); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f), "value").set.call(f, ${JSON.stringify(words)}); f.dispatchEvent(new Event("input", { bubbles: true })); return 1; })()`);
    await put("#void-room form textarea, #void-room form input", "Half a word to everybody");
    await put("#cs-input", "");
    await later(4000);
    await check("words begun in the Void chat keep the page as well", (await born()) === page_ && (await js(`document.getElementById("void-version")?.dataset.is`)) === "waits", await js("seen.words"));
    await put("#cs-input", "Could the bench stand under");
    await chrome.run(`document.getElementById("cs-input").setSelectionRange(10, 10)`);
    await put("#void-room form textarea, #void-room form input", "");
    if (small) { // the chat fills a phone: nothing disturbs the words, and the line is there once one goes back
      await chrome.run("history.back()");
      await check("the line waits behind the chat, and is there when one goes back", await until(() => reach(".uv-line")) && (await line()) === "new version waits", await line());
      await later(400);
    }
    const there = await cam();
    await press(small ? ".uv-line" : "#void-version");
    await anew(page_);
    await ready();
    await until(line);
    await later(600);
    const typed = await js(`(() => { const i = document.getElementById("cs-input"); return [i.value, ...(${small} ? [] : [document.activeElement === i, i.selectionStart])]; })()`);
    await check("a press takes it now, and the words are still there, on a large screen with the cursor where it was", typed.join() === (small ? "Could the bench stand under" : "Could the bench stand under,true,10"), typed);
    await check("so is the view", near(await cam(), there), [there, await cam()]);
    await check("the line says what this one brought", (await line()) === "The bench stands in the shade", await line());

    await until(number, (n) => n === `v0.1.${Number(start.split(".")[2]) + 2}`); // a page that is left halfway shows it again from the start
    await until(() => js(`!document.querySelector(".uv-light") && !document.querySelector(".uv-sign")`));

    // ---- Several at once, and somebody who wants no motion ----
    await chrome.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await chrome.go("about:blank");
    for (const what of ["one", "two", "three"]) land(`feat: ${what}`);
    await chrome.go(`${here}/matrix`);
    await ready();
    await until(line);
    seen = await js("seen");
    await check("several at once are one arrival; without motion there are only the number and the line", (await line()) === "Three · and 2 more" && seen.signs + seen.light + seen.moved === 0 && (await number()) === `v0.1.${Number(start.split(".")[2]) + 5}`, [await line(), seen, await number()]);
    await js(`(() => { for (const [key, v] of Object.entries(sessionStorage)) { let news; try { news = JSON.parse(v); } catch { continue; } if (news?.until) sessionStorage.setItem(key, JSON.stringify({ ...news, until: Date.now() + 10_000 })); } return 1; })()`); // a busy computer may have used up its ten seconds by now
    await chrome.go(`${here}/matrix?again`);
    await ready();
    await until(line, Boolean, 6000);
    await check("a page loaded once more keeps the line and does not begin again", (await line()) === "Three · and 2 more" && (await js("seen.signs + seen.light")) === 0, await line());
    await until(line, (l) => l === null, 15_000);
    await check("after some seconds the line is gone", (await line()) === null && (await js(`document.getElementById("void-version").dataset.is ?? null`)) === null, await line());

    // ---- The server stops in the moment in which it told the page of new files, and is back a little later ----
    await chrome.send("Emulation.setEmulatedMedia", { features: [] });
    await js(`(() => { const i = document.getElementById("cs-input"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); return 1; })()`); // nobody writes
    const HIDE = `Object.defineProperty(Navigator.prototype, "serviceWorker", { value: undefined })`;
    for (const worker of [false, true]) {
      const as = worker ? "with the worker" : "without the worker";
      let hidden = null;
      if (!worker) {
        await js(`navigator.serviceWorker.getRegistrations().then((all) => Promise.all(all.map((r) => r.unregister()))).then(() => 1)`);
        hidden = (await chrome.send("Page.addScriptToEvaluateOnNewDocument", { source: HIDE })).result.identifier;
      }
      await chrome.go("about:blank");
      await chrome.go(`${here}/matrix`);
      await ready();
      if (worker) await until(() => chrome.run(`navigator.serviceWorker.ready.then((r) => r.active.state === "activated" && Boolean(navigator.serviceWorker.controller))`));
      await check(`${as}: it is the page one thinks it is`, (await chrome.run("Boolean(navigator.serviceWorker?.controller)")) === worker);
      await later(1500);
      await until(() => js(`!document.querySelector(".uv-light, .uv-sign")`));
      const was = await number(), then = `v0.1.${Number(was.split(".")[2]) + 1}`, loads = await loadsNow();
      page_ = await born();
      let back;
      const stopped = new Promise((done) => { onNews = () => { bridge.kill("SIGKILL"); running.delete(bridge); done(); back = later(1500).then(startVoid); }; });
      land("feat: the page waits for its server", () => { page(); setTimeout(page, 150); setTimeout(page, 300); });
      await stopped;
      const said = await until(() => js(`document.getElementById("void-version").dataset.word`), (word) => word === "updating", 1400);
      await check(`${as}: while nobody listens the page stays, and says that it is updating`, said === "updating" && (await born()) === page_, [said, await js("location.href + document.body.innerText.slice(0, 80)")]);
      bridge = await back;
      await anew(page_);
      await ready();
      await until(number, (n) => n === then);
      await check(`${as}: it stands again by itself, as the new version, after one reload`, (await loadsNow()) === loads + 1 && (await number().catch(() => null)) === then, [await js(`[location.href, document.body.innerText.slice(0, 120)]`), await loadsNow(), loads]);
      if (worker) {
        await check("the picture of the page before is held through the worker, too", (await js("seen.held")) === true, await js("seen.held"));
        // Somebody loads it by hand in that moment.
        await until(() => js(`!document.querySelector(".uv-light, .uv-sign")`), Boolean, 5000);
        page_ = await born();
        await stop(bridge);
        const again = later(1500).then(startVoid);
        await chrome.run("setTimeout(() => location.reload()), 1");
        bridge = await again;
        await anew(page_);
        await ready();
        await check("loaded by hand while nobody listens it comes, too, without a notice", (await number()) === then && (await js("performance.getEntriesByType('navigation')[0].responseStatus")) === 200, await js("document.body.innerText.slice(0, 120)"));
        await check("the worker keeps no page", (await js("caches.keys()")).length === 0);
        if (!small) await check("a computer is offered nothing to install", await js(`document.getElementById("app-install").hidden && !document.getElementById("app-offer")`));
      } else await chrome.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: hidden });
    }
    await check("no script failed", chrome.errors.length === 0, chrome.errors);
    await chrome.close();
    chrome = null; // closed once: a second time would wait for ever
  }
} finally { front.close(); for (const s of open) s.destroy(); await stop(bridge); await chrome?.close().catch(() => {}); }
console.log(failed ? `update: ${failed} failed` : "update: all good");
process.exit(failed ? 1 : 0);
