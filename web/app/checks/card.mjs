/**
 * A card belongs to its agent: the real bridge, world and page in a real Chrome, with a made-up crew and an `hc` that only
 * writes down what it is told. `bun web/app/checks/card.mjs`, after `bun run build` here and `cargo build --release` in kernel.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-card-")), state = path.join(dir, "state"), sent = path.join(dir, "sent");
const write = (file, text, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); };
const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const [port, kernelPort] = [await freePort(), await freePort()], here = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;
const sid = "a".repeat(32), owner = { cookie: `void_session=${sid}` };
write(path.join(state, "human_sessions.json"), JSON.stringify({ [sid]: { id: "ada", name: "Ada", role: "owner", kind: "human", auth: "automagik-id", expiresAt: Date.now() + 3_600_000 } }));
write(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", status: "connected", messages: [], conversation_id: "s1" }));

// The crew: one at work, one that ended and is named by nobody, one more at work.
const crewDir = path.join(dir, ".claude/projects/-made-up/s1/subagents"), transcript = (id) => path.join(crewDir, `agent-${id}.jsonl`);
const line = (o) => `${JSON.stringify({ timestamp: new Date().toISOString(), ...o })}\n`;
const says = (text, stop_reason = "tool_use") => line({ type: "assistant", message: { model: "claude-sonnet-5-6", stop_reason, content: [{ type: "text", text }] } });
for (const [id, description] of [["a1", "Light the way"], ["b2", "Somebody else"], ["c3", "Count the steps"]]) { write(path.join(crewDir, `agent-${id}.meta.json`), JSON.stringify({ description })); write(transcript(id), says("Looking.")); }
// What one of them makes: a page of its own, which hears when somebody presses it.
const pressed = [], made = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
  if (new URL(req.url).pathname === "/pressed") { pressed.push(1); return new Response(""); }
  return new Response(`<body style="margin:0;background:#00aa77" onclick="fetch('/pressed')"><h1 style="padding:40px">Steps</h1>`, { headers: { "Content-Type": "text/html" } });
} });
fs.appendFileSync(transcript("c3"), says(`It counts them now.\n\nPreview: http://127.0.0.1:${made.port}/`));
// Void takes a terminal for its copilot's when it runs with the settings Void wrote.
write(path.join(dir, ".local/bin/hc"), `#!/bin/sh
case $1 in
  ls) echo '{"terminals":[{"address":"t01","name":"builder","state":"live","status":"working","cwd":"/made/up"}]}' ;;
  get) printf '{"address":"t90","state":"live","pid":1,"foreground":{"pid":1,"argv":[""'; find "${dir}" -name '*.json' -printf ',"%p"'; printf ']}}\\n' ;;
  send) printf '%s\\n' "$3" >> "${sent}"; echo '{}' ;;
  events) exec sleep 600 ;;
  machine) echo '{"machines":[{"name":"attic","state":"unreachable","since_ms":${new Date().setHours(0, 0, 0, 0) - 7 * 3_600_000}}]}' ;;
  *) exit 1 ;;
esac
`, 0o755);

const running = [], end = () => { for (const child of running) child.kill("SIGKILL"); };
process.once("exit", end);
running.push(spawn(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(state, "kernel")], { stdio: "ignore" }));
const later = (ms) => new Promise((go) => setTimeout(go, ms));
const until = async (get, ok = Boolean, ms = 15_000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await later(100); } };
await until(async () => (await fetch(`${kernelUrl}/health`)).ok);
running.push(spawn(process.execPath, [path.join(root, "bridge/void-bridge.mjs")], {
  env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, ".claude"), PATH: `${path.join(dir, ".local/bin")}:${process.env.PATH}`, HC_TERMINAL_SOCKET: path.join(dir, "no.sock"), VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"),
    VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: kernelUrl, VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_MCP_REQUIRE_AUTH: "0" },
  stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"],
}));
await until(async () => (await fetch(`${here}/health`)).ok);

/** The copilot's own tool, as it calls it. */
async function copilot() {
  const post = (body, more) => fetch(`${here}/mcp?actor=copilot-claude&role=copilot`, { method: "POST", headers: { "Content-Type": "application/json", ...more }, body: JSON.stringify(body) });
  const id = (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "check" } } })).headers.get("mcp-session-id");
  return async (op, params) => (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "void_view", arguments: { op, params } } }, { "Mcp-Session-Id": id })).json()).result.structuredContent;
}
const FACE = `import { useThing, act } from "void";
export default function Face() {
  const { me, live } = useThing() as any;
  return <section style={{ padding: 20 }}><h1>{me.data.title}</h1>
    <button id="own" onClick={() => act("look")}>open mine</button> <button id="named" onClick={() => act("look", { agent: live.agents[0].id })}>open by id</button> <button id="other" onClick={() => act("look", { agent: "b2" })}>open another</button>
    <button id="yes" onClick={() => act("answer", { text: "Yes, make it blue" })}>yes</button> <button id="long" onClick={() => act("answer", { text: "x".repeat(5000) })}>long</button>
    <p id="said">{live.answer ? live.answer.text + ": " + live.answer.state : "no answer"}</p></section>;
}`;

let failed = 0;
const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const chrome = await openChrome({ width: 1196, height: 900, args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"], remove: [dir] });
const shot = async (name) => { if (process.env.SHOTS) await chrome.shot(path.join(process.env.SHOTS, `${name}.png`)); };
const js = (code) => chrome.run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
const middle = (selector) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && [r.left + r.width / 2, r.top + r.height / 2]; })()`);
/** Where something in a card's frame is on the page, however far the canvas is zoomed. */
async function within(card, selector) {
  const [x, y, z] = await js(`(() => { const f = document.querySelector('.va[data-id="${card}"] iframe'), r = f.getBoundingClientRect(); return [r.left, r.top, r.width / f.offsetWidth]; })()`);
  const [at] = (await chrome.frames(`document.body.innerText.includes(${JSON.stringify(titles[card])}) ? (() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && [r.left + r.width / 2, r.top + r.height / 2]; })() : undefined`)).filter(Boolean);
  return at && [x + at[0] * z, y + at[1] * z];
}
const inFace = async (card, selector) => (await chrome.frames(`document.body.innerText.includes(${JSON.stringify(titles[card])}) ? document.querySelector(${JSON.stringify(selector)})?.innerText : undefined`)).filter(Boolean)[0];
const panel = () => js(`document.querySelector("dialog.cr-peek[open]")?.getAttribute("aria-label") ?? null`);
const shut = async () => { await chrome.run(`document.querySelector("dialog.cr-peek[open]")?.close()`); await until(panel, (p) => !p); };
/** What the terminal in the chat's place shows, once something stands in it. */
const terminal = () => js(`[...document.querySelectorAll("#copilot-strip .cs-term")].find((e) => e.checkVisibility())?.querySelector(".xterm-rows")?.textContent.replace(/\\u00a0/g, " ").trim() || null`);
const toChat = async () => { await chrome.run(`[...document.querySelectorAll(".cs-term-back")].find((e) => e.checkVisibility())?.click()`); await until(terminal, (t) => !t); };
const place = (card) => js(`document.querySelector('.va[data-id="${card}"]').style.transform`);
/** The canvas glides to where it was sent, and Chrome drops a press on a frame that moved half a second ago. */
const still = () => { let was = ""; return until(async () => { await later(250); const now = JSON.stringify(await middle(door("mine"))), same = now === was; was = now; return same; }).then(() => later(1500)); };
const FACTS = /^\[Void · Live facts\].*\n/gm, heard = () => (fs.existsSync(sent) ? fs.readFileSync(sent, "utf8") : ""), told = () => heard().replace(FACTS, ""); // what Void read by itself comes when it comes
const titles = { mine: "Paint the door", many: "Two at once", alone: "Nobody named", plain: "Nobody at all", promised: "Not begun", auto: "By itself" };
const door = (card) => `.va[data-id="${card}"] .vt-term`;

try {
  await until(async () => (await (await fetch(`${here}/api/things`, { headers: owner })).json()).things.some((t) => t.id === "work"));
  const view = await copilot(), task = (id, data, place, more) => view("thing_put", { id, kind: "task", data: { title: titles[id], state: "now", ...data }, place, ...more });
  await task("mine", { agent: "Light the way", problem: "The way is dark at night", links: [{ label: "RFC 12", url: "https://example.com/rfc/12" }, { label: "Its page", url: "/matrix" }, { label: "Bad", url: "javascript:alert(1)" }] }, { x: 0, y: 0, w: 480 }, { face: FACE });
  await task("many", { agent: [{ id: "c3", as: "Counter" }, { id: "t01", as: "Builder" }, "Long gone"], results: [{ text: "It counts", state: "checked", note: "Up to a thousand" }, { text: "It shows the sum", state: "shown" }, { text: "It says it aloud", state: "open" }] }, { x: 520, y: 0, w: 480 });
  await task("alone", { agent: "t01" }, { x: 0, y: 900, w: 480 }, { face: FACE });
  await task("promised", { results: [{ text: "A door in blue", state: "open" }], facts: [{ kind: "computer", name: "attic", label: "The attic's computer" }] }, { x: 1040, y: 0, w: 480 });
  await task("auto", { agent: "zz9gone", auto: true, note: "It is no longer running.", state: "waiting" }, { x: 1040, y: 420, w: 480 });
  await task("plain", { state: "waiting", note: "Waits for the door", waits_for: { kind: "task", id: "promised", is: "done" } }, { x: 520, y: 1100, w: 480 });
  // They are looked at as cards that somebody took out of the queue, each at a place of its own.
  const places = { mine: [0, 0], many: [520, 0], alone: [0, 900], promised: [1040, 0], auto: [1040, 420], plain: [520, 1100] };
  await until(async () => (await (await fetch(`${here}/api/canvas`, { headers: owner })).json()).cards.filter((c) => places[c.id] && c.queue !== undefined).length === 6);
  for (const [id, [x, y]] of Object.entries(places)) await view("canvas_move", { id, x, y, w: 480 });
  // What the pages in the cards are told, to see when one is put to rest.
  await chrome.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.toTabs = []; const send = WebSocket.prototype.send; WebSocket.prototype.send = function (m) { if (this.url.endsWith("/ws/tab") && typeof m === "string") window.toTabs.push(JSON.parse(m)); return send.call(this, m); };` });
  await chrome.send("Network.setCookie", { name: "void_session", value: sid, url: here });
  await chrome.go(`${here}/matrix`);
  const reads = (card) => js(`document.querySelector('.va[data-id="${card}"] .vt-card')?.innerText.replace(/\\s+/g, " ") ?? ""`);
  const all = async () => Object.fromEntries(await Promise.all(["mine", "many", "alone", "plain", "promised", "auto"].map(async (c) => [c, await reads(c)])));
  const said = await until(all, (t) => /Working/.test(t.mine) && /Watch Builder working/.test(t.many) && /Working/.test(t.alone) && /Offline/.test(t.promised) && /Waits until/.test(t.plain), 60_000);
  await check("a card says how the work stands, what it is, and opens each who works on it", /^Working .*Paint the door.*The way is dark at night.*RFC 12 Its page Back to the queue$/.test(said.mine) && /Watch Counter working Watch Builder working Long gone is not here now Back to the queue$/.test(said.many) && /^Working Nobody named/.test(said.alone), said);
  await check("a terminal, of which only its state is known, claims no more", !/Not known|Nothing said/.test(said.alone), said.alone);
  await check("a card that says now while nobody works on it says that, and how the real things it names are, with the time", /^Nobody is on it Not begun No agent is named for it\. 0 of 1 ready What you will get A door in blue How it is now The attic's computer Offline since yesterday at 17:00 read at \d\d:\d\d Back to the queue$/.test(said.promised), said.promised);
  await check("a card Void made by itself says that its agent is gone", said.auto === "Not running any more By itself Back to the queue", said.auto);
  await check("one that waits says for what, as Void reads it", /^Waiting Nobody at all Waits until Not begun is done\. Now: nobody is on it, 0 of 1 ready\. read at \d\d:\d\d Back to the queue$/.test(said.plain), said.plain);
  await shot("facts");
  await view("result", { id: "promised", n: 1, state: "checked" });
  const free = await until(() => reads("plain"), (t) => /^Can go on/.test(t));
  await check("and no longer says that it waits once that is there", /^Can go on Nobody at all Not begun is done, so this can go on\. read at \d\d:\d\d Back to the queue$/.test(free), free);
  await view("result", { id: "promised", n: 1, state: "open" });
  await until(() => inFace("mine", "#said"));
  const links = await js(`[...document.querySelectorAll('.va[data-id="mine"] .vt-links a')].map((a) => [a.href, a.target, a.rel])`);
  await check("its links go to the web or to Void, in a page of their own", JSON.stringify(links) === JSON.stringify([["https://example.com/rfc/12", "_blank", "noopener noreferrer"], [`${here}/matrix`, "_blank", "noopener noreferrer"]]), links);
  const bar = () => js(`[document.querySelector('.va[data-id="many"] .vt-bar div').getAttribute("aria-label"), ...[...document.querySelectorAll('.va[data-id="many"] .vt-bar i')].map((i) => i.dataset.state)].join()`);
  await check("the bar has a piece for each result", (await until(bar)) === "2 of 3 ready,checked,shown,open", await bar());
  const over = await js(`(() => { const d = document.querySelector('.va[data-id="mine"] .vt-top').getBoundingClientRect(), f = document.querySelector('.va[data-id="mine"] iframe').getBoundingClientRect(); return [d.bottom, f.top, d.height]; })()`);
  await check("the way to the agent stands outside the face, and is thin", over[0] <= over[1] + 1 && over[2] < 44, over);
  await chrome.run(`window.VoidField.show({ card: "mine" })`);
  await still();
  await shot("day-or-night");

  // ---- Its ship ----
  const look = (color) => js(`(() => {
    window.tellShips ??= window.VoidShips.tell; window.VoidShips.tell = () => {}; // only what is said here
    window.tellShips([{ id: "x1", title: "Painter", state: "working", started_at: new Date().toISOString(), last_at: new Date().toISOString(), recent: [], card: "mine", color: ${JSON.stringify(color)} }]);
  })() ?? null`);
  const mostly = (selector) => `(() => { const c = document.querySelector(${JSON.stringify(selector)}), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data, sum = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) for (const k of [0, 1, 2]) sum[k] += d[i + k]; const [r, g, b] = sum; return !r && !g && !b ? "nothing" : b > 1.4 * r ? "blue" : r > 1.4 * b ? "yellow" : "grey"; })()`;
  const worn = async () => [await js(mostly(".fl-ship .fl-pic")), await js(mostly(".fl-berth .fl-pic")), await js(mostly(".fl-cone")), await js(`document.querySelector('.va[data-id="mine"]').style.getPropertyValue("--agent")`)].join();
  for (const [when, color, want] of [["an agent whose colour is not known yet has a grey ship", undefined, "grey,grey,grey,#8a8f9e"], ["when its colour comes, ship, berth, ray and card take it", "#35AEEF", "blue,blue,blue,#35AEEF"], ["and another one after a restart, too", "#E9C62F", "yellow,yellow,yellow,#E9C62F"]]) {
    await look(color);
    const has = await until(worn, (w) => w === want, 8000);
    await check(when, has === want, has);
  }
  await check("a ship at plain work has no word beside it", (await js(`document.querySelector(".fl-word").textContent`)) === "");
  await shot("ship");
  await chrome.run(`window.VoidShips.tell = window.tellShips`);

  /** Whose tab is open on the chat (tabs.mjs checks the tabs themselves). */
  const talksTo = () => js(`document.querySelector('.un-tab [role="tab"][aria-selected="true"]')?.title ?? null`);
  // ---- A press on the line, on a canvas that was moved and zoomed ----
  for (const [how, dx, zoom] of [["as it opens", 0, 0], ["moved and nearer", 60, -260], ["moved and farther", -50, 700]]) {
    await still();
    const [was, high] = await middle(door("mine"));
    await chrome.run(`window.VoidField.pan(${500 + dx - was}, ${400 - high})`); // in the open, away from the field below
    if (zoom) await chrome.mouse("mouseWheel", ...(await middle(door("mine"))), { deltaX: 0, deltaY: zoom });
    await still();
    // From far away the icon is a few pixels: the title is what one presses there.
    const at = await middle(zoom > 0 ? '.va[data-id="mine"] h2 button' : door("mine")), before = await place("mine");
    await chrome.mouse("mouseMoved", at[0], at[1]);
    await chrome.mouse("mousePressed", at[0], at[1], { button: "left", buttons: 1, clickCount: 1 });
    await chrome.mouse("mouseMoved", at[0] + 6, at[1] + 1, { button: "left", buttons: 1 }); // a hand is never quite still
    await chrome.mouse("mouseReleased", at[0] + 6, at[1] + 1, { button: "left", clickCount: 1 });
    if (zoom > 0) {
      const name = await until(talksTo, (v) => /door|way/.test(v ?? ""), 5000);
      await check(`a press on the title opens its tab on the chat, ${how}, and nothing else`, /door|way/.test(name ?? "") && (await panel()) === null, [name, await panel()]);
    } else {
      const opened = await until(terminal, Boolean, 5000);
      await check(`a press on the icon opens what the agent does, ${how}`, /Looking\./.test(opened) && (await panel()) === null, [opened, await panel()]);
    }
    await check("and the card stays where it is", (await place("mine")) === before, [before, await place("mine")]);
    if (how === "moved and nearer") await shot("panel");
    await toChat();
  }
  await chrome.run(`document.querySelector(${JSON.stringify(door("mine"))}).focus()`);
  await chrome.key("Shift"); // from here on the browser shows the focus
  const ring = await js(`(() => { const b = document.querySelector(${JSON.stringify(door("mine"))}); return [document.activeElement === b, getComputedStyle(b).outlineStyle]; })()`);
  await check("the focus on the line can be seen", ring[0] && ring[1] === "solid", ring);
  await chrome.key("Enter", "Enter", "\r");
  await check("and Enter opens it", /Looking\./.test(await until(terminal, Boolean, 5000)), await terminal());
  await toChat();

  // ---- The face's own buttons ----
  const press = async (card, selector) => { await until(() => within(card, selector)); await still(); await chrome.click(...(await within(card, selector))); };
  await chrome.run(`window.VoidField.show({ card: "mine" })`); // near enough for a face to be used
  await still();
  for (const id of ["#own", "#named"]) {
    await press("mine", id);
    await check(`a face opens who works on its own thing (${id})`, /Light the way/.test(await until(panel, Boolean, 5000)), await panel());
    await shut();
  }
  await press("mine", "#other");
  await later(700);
  await check("and nobody else", (await panel()) === null, await panel());

  // ---- An answer ----
  const moved = await place("mine");
  await press("mine", "#yes");
  const arrived = await until(told, Boolean);
  await check("an answer reaches the copilot, for that agent and with the card's name", arrived.startsWith("[Void · Ada → agent Light the way (a1)]: Answer on the card “Paint the door”: Yes, make it blue\n"), arrived);
  let word = await until(() => inFace("mine", "#said"), (t) => /Yes/.test(t));
  await check("the face sees that it is on its way", word === "Yes, make it blue: on its way", word);
  fs.appendFileSync(transcript("a1"), line({ type: "user", origin: { kind: "coordinator" }, message: { content: "Answer on the card “Paint the door”: Yes, make it blue" } }));
  word = await until(() => inFace("mine", "#said"), (t) => /delivered/.test(t));
  await check("and that it was delivered, once the agent has it", word === "Yes, make it blue: delivered", word);
  await view("thing_put", { id: "mine", data: { note: "Blue it is" } });
  word = await until(() => inFace("mine", "#said"), (t) => t === "no answer");
  await check("it goes when the card is written again", word === "no answer", word);
  await check("none of it moved the card", (await place("mine")) === moved);
  await press("mine", "#long");
  const refused = await until(async () => (await chrome.frames(`document.querySelector(".note:not([hidden])")?.textContent`)).filter(Boolean).join(), Boolean, 5000);
  await check("an answer that is too long is refused, and the card says so", /at most 4000/.test(refused) && told() === arrived, refused);
  await chrome.run(`window.VoidField.show({ card: "alone" })`);
  await still();
  await press("alone", "#yes");
  const direct = await until(() => told().slice(arrived.length).trim());
  await check("where no subagent works the copilot itself gets it", direct === "[Void · Ada]: Answer on the card “Nobody named”: Yes, make it blue", direct);
  word = await until(() => inFace("alone", "#said"), (t) => /delivered/.test(t));
  await check("which counts as delivered when its terminal took it", /delivered/.test(word), word);

  // ---- The page an agent makes, its plan, and the chat ----
  await chrome.run(`window.VoidField.show({ card: "many" })`);
  await still();
  const colour = () => js(`(() => { const c = document.querySelector('.va[data-id="many"] .lp-screen canvas'); return c && c.width > 10 ? [...c.getContext("2d").getImageData(5, c.height - 5, 1, 1).data.slice(0, 3)] : null; })()`);
  const seen = await until(colour, (c) => c && Math.abs(c[1] - 170) < 12, 20_000);
  await check("the page an agent makes is live in its card", Math.abs(seen?.[1] - 170) < 12 && seen[0] < 30, seen);
  await chrome.click(...(await middle('.va[data-id="many"] .lp-screen')));
  await check("and can be used there", (await until(() => pressed.length, Boolean, 6000)) > 0, pressed);
  const results = await js(`[...document.querySelectorAll('.va[data-id="many"] .vt-card li[data-state]')].map((li) => [li.querySelector("i").getAttribute("aria-label"), li.innerText.replace(/\\s+/g, " ").trim()].join(": "))`);
  await check("what was promised says which of it is there", results.join("|") === "Checked: It counts Up to a thousand|Ready, not checked yet: It shows the sum Ready, not checked yet|Not yet: It says it aloud", results);
  const order = await js(`["Two at once", "It counts them now.", "2 of 3 ready", "What you will get"].map((t) => document.querySelector('.va[data-id="many"] .vt-card').innerText.indexOf(t))`);
  await check("first what it is, then what it does now, then how much is there", order.every((at, i) => at >= 0 && (!i || at > order[i - 1])), order);
  await check("the agent's own words and what it took stand there", /Now It counts them now\. Time so far .* Time left .* Cost so far/i.test(await reads("many")), await reads("many"));
  await chrome.click(...(await middle('.va[data-id="many"] .vt-card li button')));
  await check("one that is ready opens the page to look at", /Count the steps/.test(await until(panel, Boolean, 5000)) && (await js(`Boolean(document.querySelector("dialog.cr-peek[open] .lp-screen"))`)), await panel());
  await shut();
  await shot("whole");
  // ---- The chat comes to the card that is pressed ----
  await chrome.run(`window.asked = []; window.take = false; addEventListener("void-attach", (e) => { window.asked.push(e.detail); if (window.take) e.preventDefault(); })`);
  const ground = async () => { const [x, y] = await js(`(() => { const r = document.querySelector('.va[data-id="many"] .vt-top').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); await chrome.click(x, y); };
  await ground();
  const comes = await until(talksTo, (v) => /steps|once/.test(v ?? ""), 5000);
  await check("a press on the card's ground brings the chat to it, and nothing else opens", /steps|once/.test(comes ?? "") && (await panel()) === null && (await js("window.asked").then(JSON.stringify)) === '[{"card":"many","agent":"c3"}]', [comes, await panel(), await js("window.asked")]);
  await shut();
  await chrome.run("window.take = true");
  await ground();
  await chrome.run(`document.querySelector('.va[data-id="many"] h2 button').focus()`);
  await chrome.key("Enter", "Enter", "\r");
  await later(600);
  await check("once somebody takes it nothing else happens, by hand and by key", (await js("window.asked.length")) === 3 && (await panel()) === null, [await js("window.asked"), await panel()]);
  await chrome.click(...(await middle('.va[data-id="many"] .lp-screen')));
  await later(300);
  await check("a press in the page, or on a button, does not ask for it", (await js("window.asked.length")) === 3, await js("window.asked"));
  const resting = () => js(`window.toTabs.filter((m) => "visible" in m).at(-1)?.visible`);
  await check("a page in sight is sent", (await resting()) === true);
  await chrome.mouse("mouseWheel", 40, 500, { deltaX: 0, deltaY: 900 });
  await check("from far away it is not", (await until(resting, (v) => v === false, 5000)) === false, await js("window.toTabs.slice(-4)"));
  await shot("far");

  // ---- The small terminal icon ----
  await chrome.run(`window.VoidField.show({ card: "many" })`);
  await still();
  await view("thing_put", { id: "many", data: { results: [{ text: "It counts", state: "checked" }, { text: "It shows the sum", state: "checked" }, { text: "It says it aloud", state: "open" }, { text: "It rounds", state: "open" }] } });
  await check("the bar moves when a result does, and of many results only the next stand there", (await until(bar, (b) => /4 ready/.test(b))) === "2 of 4 ready,checked,checked,open,open" && /What you will get It says it aloud It rounds Show all 4/.test(await reads("many")), [await bar(), await reads("many")]);
  await chrome.click(...(await middle(door("many"))));
  const work = await until(terminal, Boolean, 5000);
  await check("a subagent opens in a terminal that shows what it does", /● It counts them now\./.test(work) && (await panel()) === null && (await js(`document.querySelector(${JSON.stringify(door("many"))}).title`)) === "Watch it in a terminal", work);
  await toChat();
  await chrome.run(`window.VoidField.show({ card: "alone" })`);
  await still();
  await chrome.click(...(await middle(door("alone"))));
  const own = await until(() => js(`(() => { const t = [...document.querySelectorAll("#copilot-strip .cs-term")].find((e) => e.checkVisibility()); return t ? [Boolean(t.querySelector(".xterm")), Boolean(t.querySelector(".cs-term-note"))].join() : null; })()`), Boolean, 5000);
  await check("a terminal opens as itself, in the same place", own === "true,false" && (await talksTo()) === "Nobody named" && (await js(`document.querySelector(${JSON.stringify(door("alone"))}).title`)) === "Open its terminal", [own, await talksTo()]);
  await shot("workbench");
  // ---- A page that is gone ----
  const paged = () => js(`(() => { const p = document.querySelector('.va[data-id="many"] .vt-page'); return p && getComputedStyle(p).visibility === "visible" ? p.offsetHeight : 0; })()`);
  await toChat();
  await chrome.run(`window.VoidField.show({ card: "many" })`);
  await still();
  await check("a page that answers has its room", (await until(paged, (h) => h > 100)) > 100, await paged());
  made.stop(true);
  await check("one that no longer answers leaves nothing in its place", (await until(paged, (h) => h < 2, 30_000)) < 2 && !/reached|answers at/.test(await reads("many")), [await paged(), await reads("many")]);

  // ---- A card Void made by itself, when its agent has ended ----
  fs.appendFileSync(transcript("b2"), says("The key was under the mat.", "end_turn"));
  const ending = await until(() => reads("agent-b2"), (t) => /Done/.test(t), 20_000);
  await check("it says done, with the agent's own last sentence, and asks nothing", /^Done .*Somebody else The key was under the mat\.$/.test(ending), ending);

  // ---- A task is finished: are they happy with it? ----
  await task("key", { title: "Somebody else", agent: "b2", state: "done", done_at: new Date().toISOString(), report: "The key is found." });
  const picture = path.join(dir, "seen.png");
  await chrome.shot(picture);
  await view("proof", { id: "key", label: "The key", file: picture });
  const finished = await until(() => reads("key"), (t) => /happy/.test(t));
  await check("a finished task says what they have now, and asks", /^Done .*Somebody else The key The key is found\. Are you happy with it\? Yes Not yet$/.test(finished), finished);
  await chrome.run(`window.VoidField.show({ card: "key" })`);
  await still();
  await shot("report");
  const written = async () => (await (await fetch(`${kernelUrl}/events?since=0`, { headers: { Authorization: `Bearer ${fs.readFileSync(path.join(state, "kernel", "void-kernel.token"), "utf8")}` } })).json()).events.filter((e) => e.payload?.object?.kind === "task").length, verdicts = async () => (await view("thing_get", { id: "key" })).data?.verdicts;
  await check("nobody but the person may answer", (await view("thing_put", { id: "key", data: { verdicts: [{ happy: true, at: new Date().toISOString() }] } })).ok === false && !(await verdicts()));
  const before = told().length;
  await js(`[...document.querySelectorAll('.va[data-id="key"] .vt-happy button')].find((b) => b.innerText === "Not yet").click()`);
  await until(() => js(`document.activeElement.matches(".vt-happy textarea")`));
  await chrome.type("Which door is it for?");
  await chrome.key("Enter", "Enter", "\r");
  const asked = await until(() => told().slice(before).trim());
  await check("what is missing goes to who worked on it", /agent Somebody else \(b2\)\]: Answer on the card “Somebody else”: Not yet\. What is missing: Which door is it for\?\n/.test(asked), asked);
  const opened = await until(() => reads("key"), (t) => /Which door/.test(t));
  await check("and the card is open again, with it", /Which door is it for\?.*What was missing is there/.test(opened) && !/happy/.test(opened) && (await verdicts())?.[0]?.words === "Which door is it for?", opened);
  await view("result", { id: "key", n: 1, state: "checked" });
  await view("proof", { id: "key", label: "The door", file: picture });
  await until(() => reads("key"), (t) => /happy/.test(t));
  // By hand, as a person does it: the chat is on this card, and "Yes" takes both away.
  const tabs = () => js(`[...document.querySelectorAll('.un-tab [role="tab"]')].map((t) => t.title)`);
  await chrome.run(`window.VoidField.show({ card: "key" })`);
  await still();
  await chrome.click(...(await middle('.va[data-id="key"] h2')));
  await check("a press on the finished card brings the chat to it", /Somebody else/.test(await until(talksTo, (v) => /Somebody else/.test(v ?? ""), 5000) ?? ""), await tabs());
  await still();
  await shot("yes");
  await chrome.click(...(await middle('.va[data-id="key"] .vt-got')));
  await check("a real press on Yes closes its tab", !(await until(tabs, (t) => !t.some((n) => /Somebody else/.test(n)), 6000)).some((n) => /Somebody else/.test(n)), await tabs());
  await check("happy with it: the card goes, and what was said is kept", (await until(() => js(`!document.querySelector('.va[data-id="key"]')`))) && JSON.stringify((await verdicts()).map((v) => v.happy)) === "[false,true]", await verdicts());
  const run = async () => (await view("history", { id: "run-b2" })).points?.at(-1)?.data;
  const kept = await until(run, (r) => r?.verdicts?.length === 2, 30_000);
  await check("the run of its agent has both answers, and none of the words", JSON.stringify(kept?.verdicts?.map((v) => [v.happy, Object.keys(v).sort().join()])) === '[[false,"at,happy"],[true,"at,happy"]]', kept);
  await later(3000);
  const seq = await written();
  await later(12_000);
  await check("and then no task is written any more", (await written()) === seq, [seq, await written()]);
  const goes = (heard().match(FACTS) ?? []).filter((l) => l.includes("waited for"));
  await check("the copilot heard once that a card can go on", goes.length === 1 && goes[0].includes("“Nobody at all” (plain) can go on, “Not begun” is done"), goes);
  await check("the page had no errors", !chrome.errors.length, chrome.errors);
} finally {
  made.stop(true); // again, when it did not come so far
  await chrome.close();
  // Asked, not killed: the bridge ends its own browser, which would write its folder again.
  await Promise.all(running.map((child) => new Promise((done) => { child.once("exit", done); child.kill(); setTimeout(() => child.kill("SIGKILL"), 5000).unref(); })));
  await later(1000);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
