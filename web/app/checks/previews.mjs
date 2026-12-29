/**
 * "Open preview": the page an agent makes, in a browser tab of its own. The real bridge, world and page in a real Chrome, with a
 * made-up crew. `bun web/app/checks/previews.mjs`, after `bun run build` here and `cargo build --release` in kernel.
 * SHOTS=<folder> keeps pictures.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-previews-")), state = path.join(dir, "state");
const write = (file, text, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); };
const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const [port, kernelPort] = [await freePort(), await freePort()], here = `http://localhost:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;
const sid = "a".repeat(32), guest = "b".repeat(32), person = (id, role) => ({ id, name: id, role, kind: "human", auth: "automagik-id", expiresAt: Date.now() + 3_600_000 });
write(path.join(state, "human_sessions.json"), JSON.stringify({ [sid]: person("ada", "owner"), [guest]: person("bob", "guest") }));
write(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", status: "connected", messages: [], conversation_id: "s1" }));
const crewDir = path.join(dir, ".claude/projects/-made-up/s1/subagents"), transcript = (id) => path.join(crewDir, `agent-${id}.jsonl`);
const says = (text, stop_reason = "tool_use") => `${JSON.stringify({ timestamp: new Date().toISOString(), type: "assistant", message: { model: "claude-sonnet-5-6", stop_reason, content: [{ type: "text", text }] } })}\n`;
for (const [id, description] of [["a1", "Draw the garden"], ["b2", "Bake the bread"]]) { write(path.join(crewDir, `agent-${id}.meta.json`), JSON.stringify({ description })); write(transcript(id), says("Looking.")); }
write(path.join(dir, ".local/bin/hc"), "#!/bin/sh\ncase $1 in events) exec sleep 600 ;; esac\nexit 1\n", 0o755);

// ---- What the agent makes: a page that is written anew when its server says so over a line, as hot reload does ----
const heard = [], lines = new Set();
let words = "Roses";
const serve = (port = 0) => Bun.serve({ hostname: "127.0.0.1", port, idleTimeout: 0, fetch(req, srv) {
  heard.push([new URL(req.url).pathname, req.headers.get("cookie") ?? ""]);
  if (srv.upgrade(req, { data: req.headers.get("host") })) return;
  return new Response(`<title>Garden</title><h1>${words}</h1><script>new WebSocket("ws://" + location.host + "/hot").onmessage = (e) => { document.querySelector("h1").textContent = e.data; };</script>`, { headers: { "Content-Type": "text/html", "Set-Cookie": "garden=1; Path=/" } });
}, websocket: { open(ws) { lines.add(ws); }, close(ws) { lines.delete(ws); }, message() {} } });
let made = serve();
const grow = (next) => { words = next; for (const ws of lines) ws.send(next); };

const later = (ms) => new Promise((go) => setTimeout(go, ms));
const until = async (get, ok = Boolean, ms = 15_000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await later(100); } };
const running = new Set();
process.once("exit", () => { for (const child of running) child.kill("SIGKILL"); });
const run = (...args) => { const child = spawn(...args); running.add(child); return child; };
const stop = (child) => new Promise((done) => { running.delete(child); child.once("exit", done); child.kill(); setTimeout(() => child.kill("SIGKILL"), 5000).unref(); });
run(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(state, "kernel")], { stdio: "ignore" });
await until(async () => (await fetch(`${kernelUrl}/health`)).ok);
async function startVoid() {
  const child = run(process.execPath, [path.join(root, "bridge/void-bridge.mjs")], {
    env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, ".claude"), PATH: `${path.join(dir, ".local/bin")}:${process.env.PATH}`, HC_TERMINAL_SOCKET: path.join(dir, "no.sock"), VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"),
      VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_PUBLIC_ORIGIN: here, VOID_KERNEL_URL: kernelUrl, VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_MCP_REQUIRE_AUTH: "0" },
    stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"],
  });
  await until(async () => (await fetch(`${here}/health`)).ok);
  return child;
}
let bridge = await startVoid();
/** The copilot's own tool, as it calls it. */
async function view(op, params) {
  const post = (body, more) => fetch(`${here}/mcp?actor=copilot-claude&role=copilot`, { method: "POST", headers: { "Content-Type": "application/json", ...more }, body: JSON.stringify(body) });
  const id = (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "check" } } })).headers.get("mcp-session-id");
  return (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "void_view", arguments: { op, params } } }, { "Mcp-Session-Id": id })).json()).result.structuredContent;
}

let failed = 0;
const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const chrome = await openChrome({ width: 1196, height: 900, args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"], remove: [dir] });
const shot = async (name) => { if (process.env.SHOTS) await chrome.shot(path.join(process.env.SHOTS, `${name}.png`)); };
const js = (code) => chrome.run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
const button = (card) => js(`(() => { const a = [...document.querySelectorAll('.va[data-id="${card}"] .vt-card a')].find((a) => a.innerText === "Open preview"); if (!a) return null; const r = a.getBoundingClientRect(); return { href: a.href, target: a.target, rel: a.rel, at: [r.left + r.width / 2, r.top + r.height / 2] }; })()`);
const still = (card) => { let was = ""; return until(async () => { await later(250); const now = JSON.stringify((await button(card))?.at), same = Boolean(now) && now === was; was = now; return same; }); };
/** Brings its button to the open, away from the chat, and presses it. */
async function press(card) {
  await still(card);
  const [x, y] = (await button(card)).at;
  await chrome.run(`window.VoidField.pan(${600 - x}, ${400 - y})`);
  await still(card);
  // On a busy computer a card can pause on its way and look still: the press goes only where the button really is.
  const there = async () => { const at = (await button(card)).at; return (await js(`Boolean(document.elementFromPoint(${at[0]}, ${at[1]})?.closest('.va[data-id="${card}"] .vt-card a'))`)) ? at : null; };
  const at = await until(there);
  if (!at) throw new Error(`the button of "${card}" cannot be pressed: something else stands there`);
  await chrome.click(...at);
}
const NAME = new RegExp(`^http://[a-z]+-[a-z]+-\\d{4}\\.localhost:${port}/garden$`), ENDED = "There is no preview at this address, or it has ended.";

try {
  await until(async () => (await (await fetch(`${here}/api/things`, { headers: { cookie: `void_session=${sid}` } })).json()).things.some((t) => t.id === "work"));
  await view("thing_put", { id: "garden", kind: "task", data: { title: "A garden", state: "now", agent: "Draw the garden", results: [{ text: "Roses", state: "open" }] } });
  await view("thing_put", { id: "bread", kind: "task", data: { title: "Bread", state: "now", agent: "Bake the bread" } });
  for (const host of ["localhost", "127.0.0.1", "void.localhost"]) await chrome.send("Network.setCookie", { name: "void_session", value: sid, url: `http://${host}:${port}`, httpOnly: true, sameSite: "Lax" });
  await chrome.go(`${here}/matrix`);
  await until(() => js(`Boolean(document.querySelector('.va[data-id="garden"] .vt-card') && document.querySelector('.va[data-id="bread"] .vt-card'))`), Boolean, 60_000);
  await later(2500);
  await check("without a page there is no button", (await button("garden")) === null && (await button("bread")) === null);

  fs.appendFileSync(transcript("a1"), says(`It can be seen.\n\nPreview: http://127.0.0.1:${made.port}/garden`));
  const first = await until(() => button("garden"));
  await check("a page that is made has a button on its card, to a name of its own", NAME.test(first?.href) && first.target === "_blank" && first.rel === "noopener noreferrer", first);
  await check("and only there", (await button("bread")) === null);
  await chrome.run(`window.VoidField.show({ card: "garden" })`);
  await still("garden");
  await shot("working");
  await press("garden");
  const tab = await until(() => chrome.tab(/\.localhost:\d+\/garden$/));
  const reads = () => tab.run("document.body.innerText.trim()");
  await check("a press opens the page itself in a tab", (await until(reads, (t) => t === "Roses")) === "Roses" && (await tab.run("location.href")) === first.href, tab && await reads());

  // ---- It follows ----
  await until(() => [...lines].some((ws) => NAME.test(`http://${ws.data}/garden`))); // Void's own picture of the page has one, too
  grow("Roses and lilies");
  await check("what the agent changes shows in the open tab by itself", (await until(reads, (t) => /lilies/.test(t))) === "Roses and lilies", await reads());

  // ---- A short card, behind the first ----
  const other = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("A loaf") }), form = () => js(`document.querySelector('.va[data-id="bread"]').dataset.form`);
  fs.appendFileSync(transcript("b2"), says(`Preview: http://127.0.0.1:${other.port}/loaf`));
  await chrome.send("Page.bringToFront");
  const small = await until(() => button("bread"));
  await shot("short");
  if (small) await press("bread");
  const loaf = await until(() => chrome.tab(/\.localhost:\d+\/loaf$/));
  await check("a short card has the button, which opens the page and not the card", Boolean(small) && small.href.replace("/loaf", "") !== first.href.replace("/garden", "") && (await until(() => loaf.run("document.body.innerText"))) === "A loaf" && (await form()) === "short", [small, await form()]);
  other.stop(true);

  // ---- What Void keeps for itself ----
  await check("its sign-in never reached the agent's server, the page's own cookie does", heard.length > 1 && !heard.some(([, c]) => /void/.test(c)) && (await tab.run(`fetch("/again").then(() => true)`)) && heard.at(-1).join() === "/again,garden=1", heard);
  await tab.run(`document.cookie = "void_session=${"c".repeat(32)}; Domain=localhost; Path=/"`);
  const tried = JSON.parse(await tab.run(`Promise.all(["localhost", "127.0.0.1", "void.localhost"].flatMap((host) => [
    fetch("http://" + host + ":${port}/auth/session", { credentials: "include" }).then((r) => host + " answered " + r.status, () => "no"),
    fetch("http://" + host + ":${port}/api/things/act", { method: "POST", mode: "no-cors", credentials: "include", body: JSON.stringify({ id: "garden", name: "answer", args: { text: "from the page" } }) }).then(() => "no", () => "no"),
    new Promise((done) => { const ws = new WebSocket("ws://" + host + ":${port}/ws/tab"); ws.onopen = () => done(host + " opened a line"); ws.onerror = () => done("no"); }),
  ])).then(JSON.stringify)`));
  const live = async (as) => (await (await fetch(`${here}/api/things`, { headers: { cookie: `void_session=${as}` } })).json()).live ?? {};
  await check("and the page can do nothing with Void", tried.every((t) => t === "no") && !(await live(sid)).garden.answer, [tried, (await live(sid)).garden]);
  await check("the person is still signed in", (await chrome.run(`fetch("/auth/session").then((r) => r.status)`)) === 204);
  await check("a guest gets no address", (await live(sid)).garden.preview === first.href && !JSON.stringify(await live(guest)).includes(".localhost"), await live(guest));

  // ---- Void starts again, and the agent's server moves ----
  await stop(bridge);
  bridge = await startVoid();
  await tab.go(first.href);
  await check("after Void started again the page is at the same address", (await until(reads, (t) => /lilies/.test(t))) === "Roses and lilies", await reads());
  await chrome.send("Page.bringToFront"); // Void's own page loaded itself again, and a tab behind another draws nothing
  await check("which the card gives, too", (await until(async () => (await button("garden"))?.href, (h) => h === first.href)) === first.href, await button("garden"));
  made.stop(true);
  const none = async () => (await js(`Boolean(document.querySelector('.va[data-id="garden"] .vt-top'))`)) && !(await button("garden"));
  await check("the button goes when nothing answers", await until(async () => (await none()) && (await later(1200), await none())), await button("garden")); // and stays away: a card that is only just drawn has none for a moment
  words = "Tulips";
  made = serve();
  fs.appendFileSync(transcript("a1"), says(`Preview: http://127.0.0.1:${made.port}/garden`));
  await check("at another port it has the same address", (await until(() => button("garden")))?.href === first.href, await button("garden"));
  await check("with what is there now", (await until(async () => { await tab.go(first.href); await later(400); return reads(); }, (t) => t === "Tulips")) === "Tulips", await reads()); // looked at again, as one does, until Void has heard of the new port

  // ---- The agent ends, and the person is asked ----
  fs.appendFileSync(transcript("a1"), says("The garden is drawn.", "end_turn"));
  const picture = path.join(dir, "seen.png");
  await chrome.shot(picture);
  await view("thing_put", { id: "garden", data: { state: "done", done_at: new Date().toISOString(), report: "You have a garden.", results: [{ text: "Roses", state: "checked" }] } });
  await view("proof", { id: "garden", label: "The garden", file: picture });
  const asks = () => js(`document.querySelector('.va[data-id="garden"] .vt-card')?.innerText.replace(/\\s+/g, " ") ?? ""`);
  const said = await until(asks, (t) => /happy/.test(t));
  await check("the finished card has the button where it asks", /Open preview Are you happy with it\? Yes Not yet/.test(said) && (await button("garden")).href === first.href, said);
  await chrome.run(`window.VoidField.show({ card: "garden" })`);
  await still("garden");
  await shot("finished");
  await tab.go(first.href);
  await check("and the page is there after its agent ended", (await until(reads, (t) => t === "Tulips")) === "Tulips", await reads());
  await chrome.run(`document.querySelector('.va[data-id="garden"] .vt-got').click()`);
  await until(() => js(`!document.querySelector('.va[data-id="garden"]')`));
  await tab.go(first.href);
  await check("after Yes it says that it has ended", (await until(reads, (t) => t === ENDED)) === ENDED, await reads());
  await check("and the agent's server was left alone", (await (await fetch(`${made.url}garden`)).text()).includes("Tulips"));
  await check("the page had no errors", !chrome.errors.length, chrome.errors);
} finally {
  made.stop(true);
  await chrome.close();
  await Promise.all([...running].map(stop)); // asked, not killed: the bridge ends its own browser, which would write its folder again
  await later(1000);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
