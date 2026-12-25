/**
 * Void on the owner's phone: the real bridge, world and page. One Chrome is the computer, another the phone, which
 * comes over https through a stand-in for `tailscale serve` (serve.mjs) and signs in with the code the computer shows.
 * `bun web/app/checks/away.mjs`, after `bun run build` here and `cargo build --release` in kernel. SHOTS=<folder> keeps pictures.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { qr } from "../../../bridge/qr.mjs";
import { pathTo, placeOf } from "../src/address.ts";
import { CHROME, openChrome } from "./chrome.mjs";
import { serve } from "./serve.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const root = path.resolve(import.meta.dir, "../../.."), kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
for (const [file, how] of [[kernelBin, "cargo build --release in kernel"], [path.join(root, "web/matrix/dist/chat.js"), "bun run build in web/app"]]) if (!fs.existsSync(file)) { console.log(`run ${how} first`); process.exit(1); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-phone-")), state = path.join(dir, "state"), sent = path.join(dir, "sent"), typed = path.join(dir, "typed");
const write = (file, text, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); };
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const [port, kernelPort] = [await freePort(), await freePort()], here = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;
const LOGIN = "ada@example.test", MAC = "100.64.0.77", NAME = "void.example.test";
const [sid, guestSid] = ["a".repeat(32), "b".repeat(32)], person = { name: "Ada", kind: "human", auth: "automagik-id", expiresAt: Date.now() + 3_600_000 };
write(path.join(state, "human_sessions.json"), JSON.stringify({ [sid]: { ...person, id: "ada", role: "owner" }, [guestSid]: { ...person, id: "human-bob", name: "Bob", role: "collaborator" } }));
write(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", status: "connected", messages: [], conversation_id: "s1", owner_name: "Ada" }));
write(path.join(dir, ".local/bin/hc"), `#!/bin/sh
case $1 in
  ls) echo '{"terminals":[{"address":"t01","name":"builder","state":"live","status":"working","cwd":"/made/up"}]}' ;;
  get) printf '{"address":"t90","state":"live","pid":1,"foreground":{"pid":1,"argv":[""'; find "${dir}" -name '*.json' -printf ',"%p"'; printf ']}}\\n' ;;
  send) printf '%s\\n' "$3" >> "${sent}"; echo '{}' ;;
  attach) echo "This is terminal $2"; stty raw 2>/dev/null; exec tee "${typed}" ;;
  events) exec sleep 600 ;;
  *) exit 1 ;;
esac
`, 0o755);
write(path.join(dir, ".local/bin/tailscale"), "#!/bin/sh\nexit 1\n", 0o755); // never the network of who runs this

const running = [], end = () => { for (const child of running) child.kill("SIGKILL"); };
process.once("exit", end);
const later = (ms) => new Promise((go) => setTimeout(go, ms));
const until = async (get, ok = Boolean, ms = 15_000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await later(100); } };
let device = LOGIN; // whose device asks through the stand-in
const outside = await serve({ name: NAME, to: port, who: () => device, dir }), AWAY = `https://${NAME}:${outside.port}`;
running.push(spawn(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(state, "kernel")], { stdio: "ignore" }));
await until(async () => (await fetch(`${kernelUrl}/health`)).ok);
running.push(spawn(process.execPath, [path.join(root, "bridge/void-bridge.mjs")], {
  env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, ".claude"), PATH: `${path.join(dir, ".local/bin")}:${process.env.PATH}`, HC_TERMINAL_SOCKET: path.join(dir, "no.sock"), VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"),
    VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: kernelUrl, VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_MCP_REQUIRE_AUTH: "0", VOID_AWAY_ORIGIN: AWAY, VOID_AWAY_LOGIN: LOGIN, VOID_AWAY_DEVICES: MAC },
  stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"],
}));
await until(async () => (await fetch(`${here}/health`)).ok);

/** The copilot's own tool, as it calls it. */
async function copilot() {
  const post = (body, more) => fetch(`${here}/mcp?actor=copilot-claude&role=copilot`, { method: "POST", headers: { "Content-Type": "application/json", ...more }, body: JSON.stringify(body) });
  const id = (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "check" } } })).headers.get("mcp-session-id");
  const call = async (name, args) => (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } }, { "Mcp-Session-Id": id })).json()).result.structuredContent;
  return Object.assign((op, params) => call("void_view", { op, params }), { talk: (args) => call("void_talk", args) });
}

let failed = 0;
const args = ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader", `--host-resolver-rules=MAP ${NAME} 127.0.0.1`, "--ignore-certificate-errors"];
const computer = await openChrome({ width: 1196, height: 900, args, remove: [dir] }), phone = await openChrome({ width: 412, height: 860, args });
const shot = async (chrome, name) => { if (process.env.SHOTS) await chrome.shot(path.join(process.env.SHOTS, `away-${name}.png`)); };
const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(phone, `fail-${failed}-phone`); await shot(computer, `fail-${failed}-computer`); } console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const js = (chrome, code) => chrome.run(code.startsWith("await ") ? `(async () => JSON.stringify(${code}))()` : `JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
const press = async (chrome, selector) => { const at = await until(() => js(chrome, `(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.checkVisibility()); e?.scrollIntoView({ block: "nearest" }); const r = e?.getBoundingClientRect(); return r && [r.left + r.width / 2, r.top + r.height / 2]; })()`)); if (at) await chrome.click(...at); return at; };
/** What the page on the phone asked for and did not get. */
const refused = () => js(phone, `performance.getEntriesByType("resource").filter((r) => r.responseStatus >= 400).map((r) => r.responseStatus + " " + new URL(r.name).pathname)`);
const words = (chrome) => js(chrome, `document.querySelector("#phone")?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
/** From one's own picture to one way of adding, as somebody presses it. A profile with one way alone opens it at once. */
const add = async (chrome, way) => {
  await chrome.run(`document.querySelector("#add-panel").hidePopover()`);
  await until(async () => { if (await js(chrome, `document.querySelector("#profile-panel").matches(":popover-open")`)) return true; await press(chrome, "#inspect-author"); await later(700); return false; }, Boolean, 40_000);
  await press(chrome, "#btn-add");
  await until(() => js(chrome, `document.querySelector("#add-panel").matches(":popover-open")`));
  await later(300);
  if (await js(chrome, `!document.querySelector("#add-panel nav").hidden`)) await press(chrome, `#add-panel nav [data-way=${way}]`);
};
const offers = (chrome) => js(chrome, `[...document.querySelectorAll("#add-panel nav button")].filter((b) => !b.hidden).map((b) => b.textContent.trim())`);
/** A press reaches it: nothing lies over it. */
const free = (chrome, selector) => js(chrome, `(() => { const b = document.querySelector(${JSON.stringify(selector)}), r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`);
const plain = (chrome) => js(chrome, `document.body?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
const ready = (chrome) => until(() => js(chrome, `Boolean(window.VoidViewer?.()?.id && document.querySelector("#cs-input"))`), Boolean, 30_000);
/** The code on the computer's screen, read back from the picture, and what the bridge put in it. */
const drawn = () => js(computer, `(() => { const s = document.querySelector("#phone svg"); if (!s) return null; const n = s.viewBox.baseVal.width - 8, m = Array.from({ length: n }, () => Array(n).fill(0)); for (const [, x, y] of s.querySelector("path").getAttribute("d").matchAll(/M(\\d+) (\\d+)h1v1h-1z/g)) m[y - 4][x - 4] = 1; return m; })()`);

try {
  await until(async () => (await (await fetch(`${here}/api/things`, { headers: { cookie: `void_session=${sid}` } })).json()).things);
  const view = await copilot();
  await view("thing_put", { id: "inner", kind: "task", data: { title: "The inner one", state: "now" }, face: `export default function Face() { return <b>inside a face</b>; }` });
  await view("thing_put", { id: "bag", kind: "task", data: { title: "Pack the bag", state: "now", agent: "t01" }, place: { x: 0, y: 0, w: 380 }, shows: ["inner"], face: `import { useThing, Thing } from "void"; export default function Face() { const { me } = useThing(); return <section><h1>{me.data.title}</h1><Thing id="inner" /></section>; }` });
  // It is looked at whole: taken out of the queue, as somebody who drags it does.
  await until(async () => (await (await fetch(`${here}/api/canvas`, { headers: { cookie: `void_session=${sid}` } })).json()).cards.some((c) => c.id === "bag" && c.queue !== undefined));
  await view("canvas_move", { id: "bag", x: 0, y: 0, w: 380 });

  // ---- Before anybody signed in ----
  await phone.go(`${AWAY}/matrix`);
  await check("the phone, not signed in, says how it is done", /Where you are in already, press your picture, then Add a device/.test(await until(() => plain(phone), (t) => /signed in/.test(t ?? ""))), await plain(phone));

  // ---- The computer shows the code ----
  await computer.send("Network.setCookie", { name: "void_session", value: guestSid, url: here });
  await computer.go(`${here}/matrix`);
  await until(() => js(computer, `window.VoidViewer?.()?.id`), Boolean, 30_000);
  await computer.run(`document.querySelector("#inspect-author").click()`);
  await later(500);
  await check("a guest sees nothing of it", await js(computer, `document.querySelector("#btn-add").hidden`) && (await offers(computer)).length === 0, await offers(computer));
  await computer.send("Network.setCookie", { name: "void_session", value: sid, url: here });
  await computer.run("sessionStorage.clear()"); // or the page loads itself again, for somebody else signed in here
  await computer.go(`${here}/matrix?owner`);
  await until(() => js(computer, `location.search === "?owner"`)); // not the guest's page any more
  await ready(computer);
  // The address in the picture is read where the page gets it: a camera is not here.
  await computer.run(`(() => { const get = window.fetch; window.fetch = async (...a) => { const r = await get(...a); if (a[0] === "/api/phone" && a[1]?.method === "POST") window.gave = await r.clone().json(); return r; }; })()`);
  // The picture moves to its place while the page builds itself: aim again until the panel is open.
  const open = () => js(computer, `document.querySelector("#profile-panel").matches(":popover-open")`);
  await until(async () => { await later(1000); if (await open()) return true; await press(computer, "#inspect-author"); await later(500); return open(); }, Boolean, 40_000);
  await until(async () => (await offers(computer)).includes("My phone or computer"));
  await check("the owner finds one button under their picture", (await js(computer, `document.querySelector("#btn-add").innerText`)) === "Add a device or a person", await js(computer, `document.querySelector("#btn-add").innerText`));
  await later(800); // the panel has come to rest
  await press(computer, "#btn-add");
  await later(400);
  await check("it leads to all the ways, and nothing covers them", (await offers(computer)).slice(0, 2).join() === "My phone or computer,A person" && (await free(computer, "#add-panel nav button")) && !(await open()), await offers(computer));
  await shot(computer, "add");
  await press(computer, "#add-panel nav [data-way=device]");
  const picture = await until(drawn), { link } = await js(computer, "window.gave");
  await check("a press shows a code with the private address in it", link.startsWith(`${AWAY}/add#`) && JSON.stringify(picture) === JSON.stringify(qr(link)), link);
  await shot(computer, "code");

  // ---- The phone scans it ----
  device = "bob@example.test";
  await phone.go(link);
  await check("on somebody else's device it opens nothing", (await until(() => plain(phone), (t) => /not open/.test(t ?? ""))) === "This is not open to you.", await plain(phone));
  device = LOGIN;
  await phone.go("about:blank");
  await phone.go(link);
  await check("the owner's phone is signed in and shows Void", (await ready(phone)) && (await js(phone, "location.href")) === `${AWAY}/matrix`, [await js(phone, "location.href"), await plain(phone)]);
  await until(() => words(computer), (t) => /It is in/.test(t ?? ""));
  await check("the computer says so, and what it is", /^It is in\. Linux, Chrome in since .+ Take out One more$/.test(await words(computer)), await words(computer));
  await shot(computer, "signed-in");
  const { result: { cookies } } = await phone.send("Network.getCookies", { urls: [AWAY] }), kept = cookies[0] ?? {};
  await check("it holds one cookie, for this address alone and out of reach of scripts", cookies.length === 1 && kept.name === "__Host-void_phone" && kept.secure && kept.httpOnly && kept.domain === NAME && (await js(phone, "document.cookie")) === "", cookies.map(({ value, ...c }) => c));

  // ---- It can be an app there ----
  const manifest = (await phone.send("Page.getAppManifest")).result, missing = (await phone.send("Page.getInstallabilityErrors")).result.installabilityErrors.filter((e) => e.errorId !== "not-from-secure-origin"); // the certificate here is made up
  await check("the browser gets Void's name and icons, and would install it", !manifest.errors.length && JSON.parse(manifest.data || "{}").name === "Void" && !missing.length, [manifest, missing]);
  const worker = await until(() => js(phone, `await navigator.serviceWorker.register("/matrix/app/worker.js", { scope: "/matrix" }).then((r) => new URL(r.scope).pathname, String)`));
  await check("and Void lets the worker look after its page", worker === "/matrix", worker);

  // ---- What it can do there ----
  const faces = await until(async () => (await phone.frames("document.body.innerText")).join(" | "), (t) => /Pack the bag/.test(t) && /inside a face/.test(t));
  await check("the cards draw their faces, also one inside another", /Pack the bag/.test(faces) && /inside a face/.test(faces), faces);
  await phone.run(`document.querySelector("#cs-input").focus()`);
  await phone.type("Hello from the train");
  await phone.key("Enter", "Enter", "\r");
  await check("words in the chat reach the copilot", /Hello from the train/.test(await until(() => read(sent), (t) => /train/.test(t))), read(sent));
  await phone.run(`window.heard = []; addEventListener("void-sse-event", (e) => window.heard.push(JSON.stringify(e.detail)))`);
  await view("thing_put", { id: "bag", kind: "task", data: { title: "Pack the bag tonight", state: "now", agent: "t01" } });
  await check("news arrive by themselves", /tonight/.test((await until(async () => (await phone.frames("document.body.innerText")).join(" "), (t) => /tonight/.test(t))) ?? "") && (await js(phone, "window.heard.length")) > 0, await js(phone, "window.heard"));
  await until(() => js(phone, `Boolean(document.querySelector('.va[data-id="bag"] .vt-term'))`));
  await phone.run(`document.querySelector('.va[data-id="bag"] .vt-term').click()`);
  const screen = () => js(phone, `[...document.querySelectorAll(".xterm-rows")].map((e) => e.textContent.replace(/\\u00a0/g, " ").trim()).join(" ")`);
  await check("a terminal opens", /This is terminal t01/.test(await until(screen, (t) => /terminal t01/.test(t ?? ""))), await screen());
  await phone.run(`[...document.querySelectorAll(".xterm-helper-textarea")].at(-1).focus()`);
  await phone.type("ls -la");
  await check("and takes what is typed", /ls -la/.test(await until(() => read(typed), (t) => /ls -la/.test(t))) && /ls -la/.test(await until(screen, (t) => /ls -la/.test(t ?? ""))), [read(typed), await screen()]);
  await shot(phone, "phone");
  const asked = await js(phone, `[...new Set(performance.getEntriesByType("resource").map((r) => new URL(r.name).origin))]`);
  await check("nothing on the page is looked for on the phone itself", asked.length > 0 && asked.every((o) => o === AWAY || (o.startsWith("https://") && !/localhost|127\.0\.0\.1/.test(o))), asked);
  await check("nor does a script fail", phone.errors.length === 0, phone.errors);
  await check("nor does the page ask for what is not open to it", (await refused()).length === 0, await refused());

  // ---- The computer signs it out ----
  await press(computer, "#phone li button");
  await check("taken out at the computer, the phone shows nothing of Void any more", /This device is not signed in/.test(await until(() => plain(phone), (t) => /not signed in/.test(t ?? ""))), await plain(phone));
  await check("and the computer says nothing of it any more", (await until(() => words(computer), (t) => !/in since/.test(t ?? ""))) === "It is in. One more", await words(computer));
  await phone.go("about:blank");
  await phone.go(link);
  await check("the old code is over", /This code is over/.test(await until(() => plain(phone), (t) => /over/.test(t ?? ""))), await plain(phone));

  // ---- A Mac without a camera: the code is typed ----
  device = { address: "100.64.0.78" };
  await phone.go(`${AWAY}/matrix?other`);
  await check("a device without a person, not on the list, sees nothing", (await until(() => plain(phone), (t) => /not open/.test(t ?? ""))) === "This is not open to you.", await plain(phone));
  device = { address: MAC };
  await phone.go(`${AWAY}${pathTo(placeOf("card", "bag"))}`); // it comes by a link to a card
  await until(() => js(phone, `document.querySelector("form")?.hidden === false`));
  await press(computer, "#phone button.add-yes");
  const short = await until(() => js(computer, `[...document.querySelectorAll("#phone b")].map((b) => b.textContent)`), (b) => b?.length === 2);
  await check("the computer shows the address and a code to type", short[0] === AWAY && /^\w{4}-\w{4}$/.test(short[1]), short);
  await press(phone, "input");
  await phone.type("AAAA-AAAA");
  await phone.key("Enter", "Enter", "\r");
  await check("a wrong one is told so", /does not work/.test(await until(() => plain(phone), (t) => /does not work/.test(t ?? ""))), await plain(phone));
  await press(phone, "input");
  await phone.type(short[1].toLowerCase());
  await phone.key("Enter", "Enter", "\r");
  await check("the right one opens Void there, too, and the link is done", (await ready(phone)) && (await until(() => js(phone, "location.href"), (h) => h === `${AWAY}/matrix`)) === `${AWAY}/matrix`, [await js(phone, "location.href"), await plain(phone)]);
  const bag = await until(() => js(phone, `(() => { const r = document.querySelector('.ow-card[data-id="bag"]').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, w: innerWidth, h: innerHeight }; })()`), (r) => r?.left >= 0 && r.right <= r.w && r.top >= 0 && r.top < r.h / 2);
  await check("at the very card the link named, after the sign-in", bag?.left >= 0 && bag.right <= bag.w && bag.top >= 0 && bag.top < bag.h / 2, bag);

  await phone.run(`document.querySelector(".un-places .cs-fold")?.click()`);

  // ---- The owner is on the way: the phone lets in the next device, and takes it out ----
  await add(phone, "device");
  const away2 = await until(() => js(phone, `[...document.querySelectorAll("#phone b")].map((b) => b.textContent)`), (b) => b?.length === 2);
  await check("the owner's phone shows a code itself, and that it is in", away2?.[0] === AWAY && /^\w{4}-\w{4}$/.test(away2[1]) && (await js(phone, `Boolean(document.querySelector("#phone svg"))`)) && /Linux, Chrome this one$/.test(await words(phone)), await words(phone));
  await shot(phone, "phone-lets-in");
  const laptop = await openChrome({ width: 820, height: 900, args });
  device = LOGIN;
  try {
    await laptop.go(`${AWAY}/matrix`);
    await until(() => js(laptop, `document.querySelector("form")?.hidden === false`));
    await phone.send("Network.enable");
    const line = (offline) => phone.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await line(true); // the phone has no line at the moment the other one comes in
    await press(laptop, "input");
    await laptop.type(away2[1].toLowerCase());
    await laptop.key("Enter", "Enter", "\r");
    await check("the next device is in, as the owner", (await ready(laptop)) && (await js(laptop, `window.VoidViewer().role`)) === "owner", await plain(laptop));
    await line(false);
    await check("the phone says so as soon as it has a line again, and lists both", /^It is in\. Linux, Chrome in since .+ Take out Linux, Chrome this one One more$/.test((await until(() => words(phone), (t) => /It is in/.test(t ?? ""))) ?? ""), await words(phone));
    await check("so does the computer", (await until(() => js(computer, `document.querySelectorAll("#phone li").length`), (n) => n === 2)) === 2, await words(computer));
    await shot(phone, "phone-list");
    await press(phone, "#phone li button");
    await check("taken out on the phone, it shows nothing of Void any more", /This device is not signed in/.test(await until(() => plain(laptop), (t) => /not signed in/.test(t ?? ""))), await plain(laptop));
    await check("and the phone is still in", (await until(() => js(phone, `document.querySelectorAll("#phone li").length`), (n) => n < 2)) === 1 && (await js(phone, `await fetch("/auth/session").then((r) => r.status)`)) === 204, await words(phone));
  } finally { await laptop.close(); }
  await phone.run(`document.querySelector("#add-panel").hidePopover()`);

  // ---- Bob is invited as an admin, with a link the owner makes on the page, and comes in as himself ----
  await press(computer, "#add-back");
  await check("one step back are all the ways again", (await until(() => js(computer, `!document.querySelector("#add-panel nav").hidden`))) && (await words(computer)) === "", await words(computer));
  await press(computer, "#add-panel nav [data-way=person]");
  await until(() => js(computer, `document.querySelector("#people form")?.checkVisibility()`));
  await check("nothing is chosen for the owner, and what an admin is stands there", await js(computer, `!document.querySelector("#people input[type=radio]:checked") && /An admin can open the terminals of this computer and act there as you\\./.test(document.querySelector("#people").innerText)`), await js(computer, `document.querySelector("#people").innerText`));
  await press(computer, "#people input[name=login]");
  await computer.type("bob@example.test");
  await press(computer, "#people form button");
  await later(500);
  await check("without a choice there is no link", !(await js(computer, `Boolean(document.querySelector("#people input[aria-label='The link']"))`)));
  await shot(computer, "invite");
  await press(computer, "#people input[type=radio]");
  await press(computer, "#people form button");
  const invited = await until(() => js(computer, `document.querySelector("#people input[aria-label='The link']")?.value`));
  await check("the owner gets a link for him, and a picture of it for his phone", invited?.startsWith(`${AWAY}/add#person=`) && await js(computer, `Boolean(document.querySelector("#people svg.add-code"))`), await js(computer, `document.querySelector("#people").innerText`));
  await shot(computer, "link");
  await phone.go("about:blank");
  await phone.go(invited);
  await until(() => js(phone, `document.querySelector("#come")?.checkVisibility()`));
  await press(phone, "#come");
  await check("on the owner's own device the link opens nothing", /for the person you invited/.test(await until(() => plain(phone), (t) => /person you invited/.test(t ?? ""))), await plain(phone));
  device = "bob@example.test";
  await phone.go("about:blank");
  await phone.go(invited);
  await until(() => js(phone, `document.querySelector("#come")?.checkVisibility()`));
  await shot(phone, "come-in");
  await press(phone, "#come");
  // The owner was signed in here before, so the page empties what it kept of them and loads once more (web/app/src/unit.tsx).
  await until(() => js(phone, `window.VoidViewer?.()?.name === "Bob" && performance.getEntriesByType("navigation")[0].type === "reload"`), Boolean, 30_000);
  await check("he is in, as himself and as an admin", (await ready(phone)) && JSON.stringify(await js(phone, `[window.VoidViewer().name, window.VoidViewer().role]`)) === '["Bob","admin"]', [await js(phone, "location.href"), await plain(phone)]);
  const hisFaces = await until(async () => (await phone.frames("document.body.innerText")).join(" | "), (t) => /Pack the bag/.test(t));
  await check("he sees the canvas", /Pack the bag/.test(hisFaces), hisFaces);
  await phone.run(`document.querySelector("#cs-input").focus()`);
  await phone.type("Hello from Bob");
  await phone.key("Enter", "Enter", "\r");
  await check("the copilot hears his name, and that he only asks", /\[Void · Bob, not the owner · asks, [^\]]+\]: Hello from Bob/.test(await until(() => read(sent), (t) => /from Bob/.test(t))), read(sent).slice(-300));
  const lines = (chrome, of) => js(chrome, `[...document.querySelectorAll(${JSON.stringify(of)})].map((e) => e.textContent)`);
  const id = await js(phone, `window.VoidViewer().id`), chat = (chrome) => js(chrome, `[...document.querySelectorAll("#cs-sky-chat, .ow:not(.ow-gone)")].map((e) => e.textContent).join(" ")`); // with Claude they stand on the canvas
  await view.talk({ action: "say", to: id, text: "Welcome, Bob." });
  await fetch(`${here}/api/copilot/message`, { method: "POST", headers: { "Content-Type": "application/json", cookie: `void_session=${sid}` }, body: JSON.stringify({ text: "Only for Claude" }) });
  await view.talk({ action: "say", text: "Only for Ada" });
  await check("the owner's page has the owner's conversation, and nothing of his", /Only for Claude.*Only for Ada/.test(await until(() => chat(computer), (t) => /Only for Ada/.test(t ?? ""))) && !/Bob/.test(await chat(computer)), await chat(computer));
  const his = await until(() => lines(phone, "#cs-sky-chat .rm-words .vc"), (l) => l?.length > 1);
  await check("his has his question and its answer, and nothing of the owner's", JSON.stringify(his.map((t) => t.trim())) === '["Hello from Bob","Welcome, Bob."]' && !/Only for/.test(await js(phone, `document.body.textContent + JSON.stringify([window.VoidCopilot.get(), window.VoidChatState.messages])`)), [his, await chat(phone)]);
  await check("it says whose ship it is", (await js(phone, `document.querySelector("#cs-input").placeholder`)) === "Talk to Claude (Ada’s)…" && (await js(phone, `document.querySelector(".tg[data-copilot] .tg-name")?.textContent ?? "not here"`)) !== "Bob", await js(phone, `document.querySelector("#cs-input").placeholder`));
  await shot(phone, "bob-asks");

  // ---- His next device, by himself ----
  await add(phone, "device");
  await check("he finds it under his picture, and only that", (await js(phone, `document.querySelector("#btn-add").textContent`)) === "Add a device" && (await offers(phone)).join() === "My phone or computer", await offers(phone));
  const his2 = await until(() => js(phone, `[...document.querySelectorAll("#phone b")].map((b) => b.textContent)`), (b) => b?.length === 2);
  await check("with a picture for the camera and a code to type", (await js(phone, `Boolean(document.querySelector("#phone svg"))`)) && his2[0] === AWAY && /^\w{4}-\w{4}$/.test(his2[1]), his2);
  await shot(phone, "bob-code");
  const tablet = await openChrome({ width: 820, height: 900, args });
  try {
    await tablet.go(`${AWAY}/matrix`);
    await check("his other device says how", /press your picture, then Add a device/.test(await until(() => plain(tablet), (t) => /signed in/.test(t ?? ""))), await plain(tablet));
    await shot(tablet, "bob-other");
    await press(tablet, "input");
    await tablet.type(his2[1].toLowerCase());
    await tablet.key("Enter", "Enter", "\r");
    await check("he is in there, as himself", (await ready(tablet)) && JSON.stringify(await js(tablet, `[window.VoidViewer().name, window.VoidViewer().role]`)) === '["Bob","admin"]', await plain(tablet));
    await check("and sees his talk there", /Welcome, Bob\./.test(await until(() => chat(tablet), (t) => /Welcome/.test(t ?? ""))), await chat(tablet));
    await tablet.run(`window.VoidAdd.offer("device", false); document.head.append(Object.assign(document.createElement("script"), { src: "/matrix/phone.js" }))`);
    await check("the offer is there also when its script comes late", (await until(() => js(tablet, `!document.querySelector("#btn-add").hidden`), Boolean, 5000)) === true);
    await check("the first one says so", (await until(() => words(phone), (t) => /other device/.test(t ?? ""))) === "It is in. One other device is signed in. Sign it out One more", await words(phone));
    await press(phone, "#phone p button");
    await check("and signs it out", /This device is not signed in/.test(await until(() => plain(tablet), (t) => /not signed in/.test(t ?? ""))), await plain(tablet));
  } finally { await tablet.close(); }
  await phone.run(`document.querySelector("#add-panel").hidePopover()`);
  await until(() => js(phone, `Boolean(document.querySelector('.va[data-id="bag"] .vt-term'))`));
  await phone.run(`document.querySelector('.va[data-id="bag"] .vt-term').click()`);
  await check("a terminal opens for him", /This is terminal t01/.test(await until(screen, (t) => /terminal t01/.test(t ?? ""))), await screen());
  await check("no invitations on his page", await js(phone, `document.querySelector("#add-panel nav [data-way=person]").hidden && !document.querySelector("#people li")`));
  const failures = phone.errors;
  await check("no script fails there", failures.length === 0, failures);
  await check("nor does his page ask for what is not open to him", (await refused()).length === 0, await refused());
  await shot(phone, "bob");
  const row = () => js(computer, `document.querySelector("#people ul:not(.add-known)")?.innerText.replace(/\\s+/g, " ").trim()`);
  await check("the owner sees that he is in", /^Bob · admin · in, on one device, until .+ End$/.test(await until(row, (t) => /in, on/.test(t ?? ""))), await row());
  await press(computer, "#people li button");
  await press(computer, "#people li button");
  await check("and ends it: his page is closed", (await until(() => plain(phone), (t) => t === "This is not open to you.")) === "This is not open to you.", await plain(phone));
  await check("the list is empty again", (await until(row, (t) => t === "")) === "", await row());
} catch (e) {
  failed++;
  console.log(`FAIL ${e.stack}`);
} finally {
  await Promise.all([computer.close(), phone.close()]);
  outside.close();
  end();
}
console.log(failed ? `${failed} failed` : "Void on the phone: all fine");
process.exit(failed ? 1 : 0);
