/**
 * Live names, whole: the real bridge and world, real springs in their own processes, and a real Chrome. A spring that Void has never seen is
 * handed in while it runs, and what it reads stands in a card, a sentence and a face. Then everything that can break is broken, and what stood
 * there has to stop looking true by itself. `bun web/app/checks/river.mjs`, after `bun run build` here and `cargo build --release` in kernel.
 * COST=1 also measures 50 names. SHOTS=<folder> keeps pictures. Needs bwrap and systemd, as springs do.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { CHROME, openChrome } from "./chrome.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
if (!Bun.which("bwrap") || !Bun.which("systemd-run")) { console.log("skipped: nothing here holds a spring"); process.exit(0); }
const root = path.resolve(import.meta.dir, "../../.."), kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
for (const [file, how] of [[kernelBin, "cargo build --release in kernel"], [path.join(root, "web/matrix/dist/chat.js"), "bun run build in web/app"]]) if (!fs.existsSync(file)) { console.log(`run ${how} first`); process.exit(1); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-river-")), state = path.join(dir, "state"), log = path.join(dir, "boats.log");
const write = (file, text, mode) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode }); };
const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const [port, kernelPort] = [await freePort(), await freePort()], here = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;
const [sid, other] = ["a".repeat(32), "b".repeat(32)], person = (id, role) => ({ id, name: id, role, kind: "human", auth: "automagik-id", expiresAt: Date.now() + 3_600_000 });
write(path.join(state, "human_sessions.json"), JSON.stringify({ [sid]: person("ada", "owner"), [other]: person("bob", "collaborator") }));
write(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", status: "connected", messages: [], conversation_id: "s1" }));
write(log, "Boat 0 left\n");
write(path.join(dir, ".local/bin/hc"), `#!/bin/sh
# Every two seconds the terminal gets another name, with the moment in it, as hc would tell it.
case $1 in
  ls) echo '{"terminals":[]}' ;;
  events) echo '{"seq":1,"terminals":[{"address":"t01","state":"live","name":"Painter","status":{"state":"working"}}]}'
    while :; do sleep 2; printf '{"method":"event","params":{"terminal":"t01","type":"labels","data":{"name":"Painter %s"}}}\\n' "$(date +%s%3N)"; done ;;
  *) exit 1 ;;
esac
`, 0o755);

const later = (ms) => new Promise((go) => setTimeout(go, ms));
const until = async (get, ok = Boolean, ms = 15_000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await later(50); } };
let kernel = null, bridge = null;
const end = () => { for (const child of [kernel, bridge]) child?.kill("SIGKILL"); };
process.once("exit", end);
const beginWorld = async () => { kernel = spawn(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(state, "kernel")], { stdio: "ignore" }); await until(async () => (await fetch(`${kernelUrl}/health`)).ok); };
const beginBridge = async () => {
  bridge = spawn(process.execPath, [path.join(root, "bridge/void-bridge.mjs")], {
    env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, ".claude"), PATH: `${path.join(dir, ".local/bin")}:${process.env.PATH}`, HC_TERMINAL_SOCKET: path.join(dir, "no.sock"), VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"),
      VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: kernelUrl, VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_MCP_REQUIRE_AUTH: "0" },
    stdio: ["ignore", process.env.LOUD ? "inherit" : "ignore", process.env.LOUD ? "inherit" : "ignore"],
  });
  await until(async () => (await fetch(`${here}/health`)).ok);
};
async function agent(who = "?actor=copilot-claude&role=copilot") {
  const post = (body, more) => fetch(`${here}/mcp${who}`, { method: "POST", headers: { "Content-Type": "application/json", ...more }, body: JSON.stringify(body) });
  const id = (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "check" } } })).headers.get("mcp-session-id");
  return async (op, params) => (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "void_view", arguments: { op, params } } }, { "Mcp-Session-Id": id })).json()).result.structuredContent;
}
/** The processes of springs that this check's bridge began. */
// Only those of this Void: another check may run beside it, from the same folder (bridge/spring-box.mjs gives the names).
const own = () => `/void-spring-${createHash("sha256").update(fs.realpathSync(path.join(dir, "state"))).digest("hex").slice(0, 8)}-`;
const springs = () => { try { return execFileSync("pgrep", ["-f", `${root}/bridge/spring-run.mjs`]).toString().trim().split("\n").map(Number).filter((pid) => { try { return fs.readlinkSync(`/proc/${pid}/exe`).includes("bun") && !fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("spring-door.mjs") && fs.readFileSync(`/proc/${pid}/cgroup`, "utf8").includes(own()); } catch { return false; } }); } catch { return []; } };

let failed = 0;
const check = async (what, ok, seen) => { if (!ok) { failed++; if (process.env.SHOTS) await chrome.shot(path.join(process.env.SHOTS, `fail-${failed}.png`)); } console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
await beginWorld(); await beginBridge();
const chrome = await openChrome({ width: 1400, height: 1000, args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"], remove: [dir] });
const js = (code) => chrome.run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
const card = (id) => js(`document.querySelector('.va[data-id="${id}"] .vt-card')?.innerText.replace(/\\s+/g, " ") ?? ""`);
const face = async () => (await chrome.frames(`document.querySelector("#last")?.innerText`)).filter(Boolean)[0] ?? "";
const line = (words) => fs.appendFileSync(log, `${words}\n`);
const LAST = (ms = 200) => `export default ({ ask, tell, every }) => every(${ms}, async () => {
  const all = (await Bun.file(${JSON.stringify(log)}).text()).trim().split("\\n");
  tell(ask === "count" ? { words: all.length + " boats", n: all.length } : { words: all.at(-1), n: all.length });
});`;
const FACE = `import { useThing, useLive, Words } from "void";
export default function Face() {
  const { me } = useThing() as any, last = useLive("boats/last") as any, many = useLive(["boats/last", "boats/count"]) as any;
  return <p id="last">{last.known ? last.value.words : "not known"} / <Words text="{boats/last | n} went" /> / {String(many["boats/count"].known)} {me.data.title}</p>;
}`;

try {
  await until(async () => (await (await fetch(`${here}/api/things`, { headers: { cookie: `void_session=${sid}` } })).json()).things.some((t) => t.id === "work"));
  let view = await agent();
  // ---- A source that nobody thought of when Void was built ----
  const none = await view("river", { names: ["boats/last"] });
  await check("before it is there, Void says that nothing reads it", none.ok && /Nothing here reads/.test(none.now["boats/last"].unknown), none);
  const broken = await view("thing_put", { id: "boats", kind: "spring", data: { title: "Boats", code: "export default (", sees: [log], examples: ["boats/last"] } });
  await check("who writes a spring that does not work hears it at once, with the reason", broken.works === false && broken.trouble?.length > 5, broken);
  const made = await view("thing_put", { id: "boats", kind: "spring", data: { title: "Boats", says: "The last boat that left", code: LAST(), sees: [log], examples: ["boats/last", "boats/count"] } });
  await check("a spring is handed in while Void runs, and read at once", made.works === true && made.value?.words === "Boat 0 left", made);
  const list = await view("river", {});
  await check("an agent can ask what there is, with examples and the values of now", list.springs?.some((s) => s.id === "boats" && s.examples.length === 2) && ["github", "terminal", "page", "computer"].every((id) => list.springs.some((s) => s.id === id)) && list.now["boats/last"]?.value.words === "Boat 0 left", list);
  const guest = await agent("?actor=somebody"), theirs = [await guest("river", {}), await guest("river", { names: ["boats/last"] }), await guest("thing_put", { id: "spy", kind: "spring", data: { code: LAST() } })];
  await check("another agent gets no value of it, and writes no spring", !JSON.stringify(theirs).includes("Boat 0") && theirs[1].now["boats/last"].unknown === "That is private" && theirs[2].error === "not_your_copilot", theirs);

  await view("thing_put", { id: "boats-card", kind: "task", data: { title: "Boats, the last: {boats/last}", state: "next", problem: "So far {boats/last | n} went, and {foo} is no name", facts: [{ name: "boats/last", label: "The last one" }, { name: "boats/count" }], results: [{ text: "You see {boats/count}", state: "open" }] }, face: FACE });
  // The canvas makes the card by itself; it is looked at out of the queue.
  await until(async () => (await (await fetch(`${here}/api/canvas`, { headers: { cookie: `void_session=${sid}` } })).json()).cards.some((c) => c.id === "boats-card" && c.queue !== undefined));
  await view("canvas_move", { id: "boats-card", x: 0, y: 0, w: 520 });
  await chrome.send("Network.setCookie", { name: "void_session", value: sid, url: here });
  await chrome.go(`${here}/matrix`);
  const mine = () => card("boats-card"), all = async () => `${await mine()} || ${await face()}`, is = (words, ms) => until(all, (t) => t.split("||").every((x) => x.includes(words)), ms);
  await is("Boat 0 left", 40_000);
  const first = await until(all, (t) => /You see 1 boats/.test(t) && /true/.test(t), 5000); // its other names come a moment later
  await check("it stands in the title, a sentence, the facts, a result and a face", /Boats, the last: Boat 0 left/.test(first) && /So far 1 went, and {foo} is no name/.test(first) && /The last one Boat 0 left read/.test(first) && /You see 1 boats/.test(first) && /Boat 0 left \/ 1 went \/ true/.test(first), first);
  if (process.env.SHOTS) await chrome.shot(path.join(process.env.SHOTS, "river-first.png"));

  // ---- From the change to the screen ----
  await chrome.run(`{ window.seenAt = {}; const e = document.querySelector('.va[data-id="boats-card"]'); new MutationObserver(() => { const m = /the last: (Boat \\d+)/.exec(e.innerText); if (m) window.seenAt[m[1]] ??= Date.now(); }).observe(e, { subtree: true, childList: true, characterData: true }); }`);
  /** The browser reads the same clock, but now and then it is some tenths of a second off. */
  const apart = async () => { const at = Date.now(), its = await js("Date.now()"); return its - (at + Date.now()) / 2; };
  const took = [], off = await apart();
  for (let i = 1; i <= 20; i++) { const at = Date.now(); line(`Boat ${i} left`); await is(`Boat ${i} left`); took.push((await js(`window.seenAt["Boat ${i}"]`)) - at - off); }
  took.sort((a, b) => a - b);
  console.log(`     from a new line in the file to the screen: ${Math.round(took[10])} ms in the middle, ${Math.round(took.at(-1))} ms at most (it looks at the file every 200 ms)`);
  await check("a change is there within half a second", took[10] > 0 && took[10] < 500, took);

  // ---- What tells by itself ----
  await view("thing_put", { id: "painter", kind: "task", data: { title: "The painter", state: "next", facts: [{ name: "terminal/t01" }] } });
  await until(async () => (await (await fetch(`${here}/api/canvas`, { headers: { cookie: `void_session=${sid}` } })).json()).cards.some((c) => c.id === "painter" && c.queue !== undefined));
  await view("canvas_move", { id: "painter", x: -560, y: 0, w: 520 });
  await until(() => card("painter"), (t) => /Painter \d+ At work/.test(t), 20_000);
  await chrome.run(`{ window.told = {}; const e = document.querySelector('.va[data-id="painter"]'), already = /Painter (\\d+)/.exec(e.innerText)[1]; // that one came before anybody looked
    new MutationObserver(() => { const m = /Painter (\\d+)/.exec(e.innerText); if (m && m[1] !== already) window.told[m[1]] ??= Date.now(); }).observe(e, { subtree: true, childList: true, characterData: true }); }`);
  const offNow = await apart(), told = Object.entries(await until(() => js("window.told"), (t) => Object.keys(t).length >= 6, 20_000)).map(([at, seen]) => Math.round(seen - at - offNow)).sort((a, b) => a - b);
  console.log(`     from what hc says of a terminal to the screen: ${told[Math.floor(told.length / 2)]} ms in the middle, ${told.at(-1)} ms at most`);
  await check("a terminal is streamed, and nobody asks for it", told.length >= 6 && told[Math.floor(told.length / 2)] < 300 && told.at(-1) < 1000, [told, await card("painter")]);
  await view("thing_remove", { id: "painter" });

  // ---- All that can break ----
  /** The old value is gone, and every place says so: an empty card would prove nothing. */
  const unsaid = (old) => (t) => !t.includes(old) && /the last: not known/.test(t) && /Not known: /.test(t) && /\|\| not known \//.test(t);
  for (const pid of springs()) process.kill(pid, "SIGKILL");
  const dead = await until(all, unsaid("Boat 20"), 3000);
  await check("the spring is killed: the old value stops looking true at once, everywhere", unsaid("Boat 20")(dead), dead);
  line("Boat 21 left");
  await check("and it comes back by itself", /Boat 21/.test(await is("Boat 21 left", 15_000)), await all());

  await view("thing_put", { id: "boats", kind: "spring", data: { title: "Boats", code: `export default ({ tell }) => { tell({ words: "Boat 99 left" }, { for: 3000 }); };`, sees: [log], examples: ["boats/last"] } });
  const short = await is("Boat 99 left"), over = await until(all, unsaid("Boat 99"), 8000);
  await check("a spring that goes silent: its value ends with its time, though nobody says so", /Boat 99/.test(short) && unsaid("Boat 99")(over), over);
  await view("thing_put", { id: "boats", kind: "spring", data: { title: "Boats", code: LAST(), sees: [log], examples: ["boats/last"] } });
  await is("Boat 21 left");

  await chrome.run(`{ const real = Date.now.bind(Date); Date.now = () => real() + (window.jump ?? 0); const get = window.fetch; window.fetch = async (...a) => { if (window.jump && a[0] === "/api/river") await new Promise((go) => setTimeout(go, 1500)); return get(...a); }; window.jump = 3_600_000; }`); // an answer of now would be there before anybody saw it
 
  const jumped = await until(all, (t) => /being read|not known/.test(t), 3000);
  await check("the page's clock jumps by an hour, as after a sleep: it stops, and is read again", /being read|not known/.test(jumped) && /Boat 21/.test(await is("Boat 21 left", 5000)), jumped);
  await later(3000);
  await check("and it stays read", (await all()).split("||").every((x) => x.includes("Boat 21")), await all());

  process.kill(bridge.pid, "SIGSTOP");
  const silent = Date.now(), froze = await until(all, unsaid("Boat 21"), 60_000), waited = Date.now() - silent;
  await check(`Void hangs and says nothing: after ${Math.round(waited / 1000)} s nothing it said looks true`, unsaid("Boat 21")(froze) && waited > 5000 && waited < 45_000, froze);
  process.kill(bridge.pid, "SIGCONT");
  await check("it goes on, and the page with it", /Boat 21/.test(await is("Boat 21 left", 20_000)), await all());

  // The board lists what can go on, and must not go on saying so when the line is cut.
  await view("thing_put", { id: "goer", kind: "task", data: { title: "The next trip", state: "waiting", waits_for: { name: "boats/last", part: "words", is: "Boat 21 left", until: "is back", label: "Boat 21" } } });
  await view("thing_put", { id: "work", place: { x: 700, y: 0, w: 700 } }); await view("canvas_show", { x: 500, y: 300 });
  const board = async () => (await chrome.frames(`document.body?.innerText.replace(/\\s+/g, " ")`)).find((t) => t?.includes("Stuck")) ?? "", goes = await until(board, (t) => /The next trip.*Boat 21 is back, so this can go on/.test(t), 20_000);
  await check("the board says what can go on", /The next trip.*Boat 21 is back, so this can go on/.test(goes), goes);

  const cut = Date.now(); bridge.kill("SIGKILL");
  const gone = await until(all, unsaid("Boat 21"), 20_000), cutFor = Date.now() - cut;
  await check(`the line to Void is cut: after ${Math.round(cutFor / 1000)} s`, unsaid("Boat 21")(gone) && cutFor > 1000 && cutFor < 9000, [cutFor, gone]);
  const boardCut = await until(board, (t) => /Not known now: this page has had no line to Void/.test(t), 5000);
  await check("and the board no longer says that anything can go on", /The next trip.*Not known now: this page has had no line to Void/.test(boardCut) && !boardCut.includes("so this can go on"), boardCut);
  if (process.env.SHOTS) await chrome.shot(path.join(process.env.SHOTS, "river-cut.png"));
  await until(() => springs().length, (n) => !n, 5000);
  await check("no spring outlives its Void", springs().length === 0, springs());
  line("Boat 22 left");
  await beginBridge();
  await check("Void is there again: the page says what is true now, without being opened anew", /Boat 22/.test(await is("Boat 22 left", 40_000)), await all());
  view = await agent();

  // ---- Who may see it ----
  const guestSays = await (async () => {
    const stop = new AbortController(), cookie = `void_session=${other}`;
    const stream = await fetch(`${here}/api/matrix/events?client_id=theirs`, { headers: { cookie }, signal: stop.signal });
    const reader = stream.body.getReader(), line = /"line":"([^"]+)"/.exec(new TextDecoder().decode((await reader.read()).value))[1];
    const ask = (line) => fetch(`${here}/api/river`, { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ line, names: ["boats/last", "card/boats-card"] }) }).then(async (r) => [r.status, await r.json()]);
    const out = [await ask(line), await ask(await js("window.VoidLine")), (await fetch(`${here}/api/river`, { method: "POST", body: "{}" })).status];
    stop.abort();
    return out;
  })();
  await check("somebody else here gets no private value, not by the owner's line, and a stranger nothing", guestSays[0][1].now?.["boats/last"].why === "That is private" && !JSON.stringify(guestSays).includes("Boat") && guestSays[1][0] === 409 && guestSays[2] === 401, guestSays);

  // A tab that was opened from this one calls itself the same, and looks at nothing.
  const twin = new AbortController(), cookie = `void_session=${sid}`, second = await fetch(`${here}/api/matrix/events?client_id=${await js(`sessionStorage.getItem("matrix_ui_client_id")`)}`, { headers: { cookie }, signal: twin.signal });
  const its = /"line":"([^"]+)"/.exec(new TextDecoder().decode((await second.body.getReader().read()).value))[1];
  await fetch(`${here}/api/river`, { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ line: its, names: [] }) });
  line("Boat 23 left");
  const besides = await is("Boat 23 left", 5000);
  twin.abort(); await later(300); line("Boat 24 left");
  await check("a second tab with the same name takes nothing away from this one, nor when it closes", /Boat 23/.test(besides) && /Boat 24/.test(await is("Boat 24 left", 5000)), await all());

  // ---- Who looks away costs nothing ----
  await view("thing_remove", { id: "goer" }); // what waits looks, too, wherever its card is
  // Void may fly along to a card that is moved, so it is the view that goes away, until the card is off the screen.
  const inSight = () => js(`(() => { const r = document.querySelector('.va[data-id="boats-card"]')?.getBoundingClientRect(); return Boolean(r && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight); })()`);
  for (let i = 0; i < 5 && (i === 0 || await inSight()); i++) { await view("canvas_show", { x: 20_000 + i * 500, y: 20_000 }); await later(2500); }
  await check("the view goes somewhere else", !(await inSight()), await view("canvas", {}));
  const left = Date.now(), rests = await until(() => springs().length, (n) => !n, 200_000), restedAfter = Math.round((Date.now() - left) / 1000);
  await check(`nobody sees it any more: the spring rests, after ${restedAfter} s`, rests === 0 && restedAfter < 150, [rests, (await view("river", {})).springs?.filter((s) => s.runs).map((s) => s.id)]);

  if (process.env.COST) {
    const stat = (pid) => { const s = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" "); return Number(s[11]) + Number(s[12]); }, mb = (pid) => Math.round(Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))[1]) / 1024);
    const measure = async (what, ms = 20_000) => { const pids = [["Void", bridge.pid], ...springs().map((p) => ["the spring", p])], was = pids.map(([, p]) => stat(p)), busy = async () => (await chrome.send("Performance.getMetrics")).result.metrics.find((m) => m.name === "TaskDuration").value; await chrome.send("Performance.enable"); const before = await busy(); await later(ms); console.log(`     ${what}: the page ${(((await busy()) - before) / (ms / 1000) * 100).toFixed(1)}% of one core; ${pids.flatMap(([n, p], i) => (!fs.existsSync(`/proc/${p}`) ? [] : `${n} ${((stat(p) - was[i]) / (ms / 1000)).toFixed(1)}% of one core, ${mb(p)} MB`)).join("; ")}`); };
    await later(5000);
    await measure("no name on the screen");
    await view("thing_put", { id: "many", kind: "spring", data: { title: "Many", code: `export default ({ ask, tell, every }) => every(1000, () => tell({ words: ask + " at " + new Date().toISOString().slice(11, 19), n: Math.random() }));`, examples: ["many/1"] } });
    await view("thing_put", { id: "fifty", kind: "task", data: { title: "Fifty", state: "next" }, face: `import { useLive } from "void"; export default function Face() { const all = useLive(Array.from({ length: 50 }, (_, i) => "many/" + i)) as any; return <ul id="fifty">{Object.entries(all).map(([n, s]: any) => <li key={n}>{s.known ? s.value.words : "not known"}</li>)}</ul>; }` });
    await until(async () => (await (await fetch(`${here}/api/canvas`, { headers: { cookie: `void_session=${sid}` } })).json()).cards.some((c) => c.id === "fifty" && c.queue !== undefined));
    await view("canvas_move", { id: "fifty", x: 0, y: 0, w: 520 });
    await view("canvas_show", { id: "fifty" });
    const fifty = await until(async () => (await chrome.frames(`document.querySelector("#fifty")?.innerText`)).filter(Boolean)[0] ?? "", (t) => (t.match(/ at \d\d:\d\d:/g) ?? []).length === 50, 20_000);
    await check("fifty names stand there, all moving", (fifty.match(/ at \d\d:\d\d:/g) ?? []).length === 50, fifty);
    await measure("50 names on the screen, each new every second");
    if (process.env.SHOTS) await chrome.shot(path.join(process.env.SHOTS, "river-fifty.png"));
  }
  await check("the page made no mistake", chrome.errors.length === 0, chrome.errors);
} catch (err) { failed++; console.error(err); } finally { await chrome.close?.(); end(); }
console.log(failed ? `${failed} failed` : "river.mjs: all passed");
process.exit(failed ? 1 : 0);
