/**
 * The line to the world is cut without a word, as when its machine is switched off or a network goes: no side hears of it. Whoever
 * presses a door meanwhile goes in, or reads one sentence and goes in by itself once the world is back. And how much a line costs.
 * All of the world goes through a small relay here, which can stop without closing anything. Needs a kernel binary, as world.test.mjs.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createDoors } from "./doors.mjs";
import { CONTRACT } from "../world/signed.mjs";

const root = path.resolve(import.meta.dirname, ".."), kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
assert.ok(fs.existsSync(kernelBin), "build void-kernel first");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-cut-"));
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const [port, worldPort, kernelPort] = [await freePort(), await freePort(), await freePort()], world = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;
const env = { ...process.env, WORLD_ADDRESS: world, WORLD_PORT: String(worldPort), WORLD_KERNEL_URL: kernelUrl, WORLD_KERNEL_TOKEN_FILE: path.join(dir, "kernel/void-kernel.token") };
async function until(what, get, ms = 30_000) { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(30)) { const v = await Promise.resolve().then(get).catch(() => null); if (v) return v; } assert.fail(`not in time: ${what}`); }
const start = async (cmd, args, url) => { const c = spawn(cmd, args, { env, stdio: "ignore" }); await until(url, async () => (await fetch(`${url}/health`)).ok); return c; };
const open = () => start(process.execPath, [path.join(root, "world/world.mjs")], `http://127.0.0.1:${worldPort}`);
async function invite(...who) { const c = spawn(process.execPath, [path.join(root, "world/world.mjs"), "invite", ...who], { env, stdio: ["ignore", "pipe", "ignore"] }); let out = ""; for await (const d of c.stdout) out += d; return out.trim(); }

// ---- The relay. What was open when the world went stays open, and nothing comes through it any more ----
let up = true, life = 0, said = 0, starting = false;
const relay = net.createServer((a) => {
  a.on("error", () => {});
  if (starting) return void a.once("data", () => a.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")); // as Tailscale answers while the world behind it is only starting
  if (!up) return;
  const mine = life, b = net.connect(worldPort, "127.0.0.1"), over = () => { if (mine === life) a.destroy(); };
  b.on("error", over); b.on("close", over); a.on("close", () => b.destroy());
  for (const [from, to] of [[a, b], [b, a]]) from.on("data", (d) => { if (mine === life) { said += d.length; to.write(d); } });
}).listen(port, "127.0.0.1");
let kernel, server;
const goes = () => { up = false; life++; server.kill("SIGKILL"); }, comes = async () => { server = await open(); up = true; };

function space(name) {
  const all = new Map(), stateDir = path.join(dir, name), address = `http://${name}.localhost:1`;
  fs.mkdirSync(stateDir, { recursive: true });
  const things = { load: async () => ({ ok: true }), kind: () => ({}), list: (kind = "door") => [...all.values()].filter((t) => t.kind === kind), get: (id) => all.get(id), put: async (t) => { all.set(t.id, t); return { ok: true }; }, remove: async (id) => { all.delete(id); return { ok: true }; }, cards: { stand() {} } };
  const doors = createDoors({ taken: () => [], changed() {}, stateDir, things, address, log: () => {} });
  const ask = async (method, route, body) => {
    const r = await doors.handleHttp(new Request(address + route, { method, body: body && JSON.stringify(body) }), new URL(address + route), { human: { id: "owner", role: "owner" } }), text = await r.text();
    return { status: r.status, later: r.headers.has("void-later"), text, ...(text[0] === "{" ? JSON.parse(text) : {}) };
  };
  return { doors, ask, address, stateDir, status: () => ask("GET", "/api/doors/") };
}
const wordsOf = (page) => /<p role="status">([^<]*)/.exec(page.text)?.[1], passOf = (page) => /\/front#([\w-]+)/.exec(page.text)?.[1];
const knock = async (at, pass) => { const r = await at.doors.front(new Request("http://x/front", { method: "POST", headers: { origin: at.address, "content-length": "900" }, body: JSON.stringify({ pass }) }), new URL("http://x/front")); return r.json(); };
/** As her page does with one pass: again, for as long as it is only too early. */
const waitAt = (at, pass) => until("an answer at the door", async () => { const d = await knock(at, pass); if (d.error !== "world_away") return d; await Bun.sleep(300); });
const opened = [], AWAY = /^The world does not answer now\. This opens by itself as soon as it is back\.$/;
try {
  kernel = await start(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(dir, "kernel")], kernelUrl);
  const codes = { ada: await invite("Ada", "ada@example.org"), ben: await invite("Ben", "ben@example.org") };
  await comes();
  const ada = space("ada"), ben = space("ben");
  opened.push(ada, ben);
  for (const [name, s] of [["ada", ada], ["ben", ben]]) assert.equal((await s.ask("POST", "/api/doors/join", { world, code: codes[name], name: `${name}'s space` })).ok, true);
  const share = async (may) => { const d = await ada.ask("POST", "/api/doors/share", { handle: "ben@example.org", may }); assert.equal(d.ok, true, d.message); return d; };
  const first = await share("see"), door = async () => (await ben.status()).doors[0]?.share;
  await until("his door", door);

  // Before anybody has noticed that the world was cut off and is there again, she gives him another door. He presses the one he sees.
  goes(); await comes();
  const second = await share("edit");
  assert.equal(await door(), first.share, "he still sees the one from before");
  const page = await ben.ask("GET", `/visit/${first.share}`);
  assert.ok(passOf(page), `a press on it goes where the new one leads: ${wordsOf(page) ?? page.text}`);
  assert.match(page.text, /You can edit\./);
  assert.equal((await knock(ada, passOf(page))).ok, true);
  assert.equal(await door(), second.share);
  console.log("1. a door that was made anew meanwhile: ok");

  // The world is away. He reads one sentence, the way home is there, and the same press goes in once the world is back.
  await until("both lines", async () => (await ada.status()).near && (await ben.status()).near);
  const stray = passOf(await ben.ask("GET", `/visit/${second.share}`));
  goes();
  const cut = Date.now(), pressed = await ben.ask("GET", `/visit/${second.share}`);
  assert.ok(Date.now() - cut < 4000, `he reads it soon: ${Date.now() - cut} ms`);
  assert.match(wordsOf(pressed), AWAY);
  assert.deepEqual([pressed.status, pressed.later, /<button type="button">Home<\/button>/.test(pressed.text)], [200, true, true]);
  await until("both notice it", async () => !(await ada.status()).near && !(await ben.status()).near, 8000 - (Date.now() - cut));
  console.log(`2. a cut line is noticed, here after ${((Date.now() - cut) / 1000).toFixed(1)} s, and somebody who presses reads why: ok`);
  const early = await knock(ada, stray);
  assert.deepEqual([early.ok, early.error], [false, "world_away"], "nor does she say that it is not shared any more");
  starting = true;
  const soon = await ben.ask("GET", `/visit/${second.share}`);
  assert.deepEqual([wordsOf(soon), soon.later, (await ben.status()).behind], [wordsOf(pressed), true, null], "a world that is only starting is not called too old");
  await Bun.sleep(6000);
  assert.deepEqual([(await ben.status()).behind, (await ada.status()).behind], [null, null], "nor by the line");
  starting = false;
  await comes();
  const back = Date.now(), later = await until("he goes in without another press", async () => { const p = await ben.ask("GET", `/visit/${second.share}`); return !p.later && p; });
  assert.equal((await waitAt(ada, passOf(later))).ok, true, "and in at hers");
  assert.equal((await waitAt(ada, stray)).ok, true, "a pass that was only too early counts once");
  assert.equal((await knock(ada, stray)).error, "pass_over", "and not twice");
  console.log(`3. and goes in by itself, ${((Date.now() - back) / 1000).toFixed(1)} s after the world is back: ok`);

  // She shares anew while he is on his way with a pass of before: it opens nothing, and his page is told to come again with the new one.
  const before = passOf(await ben.ask("GET", `/visit/${second.share}`)), third = await share("see"), met = await waitAt(ada, before);
  assert.deepEqual([met.ok, met.error, met.again], [false, "not_shared", true]);
  assert.equal((await waitAt(ada, passOf(await ben.ask("GET", `/visit/${second.share}`)))).ok, true, "by the door he pressed");
  console.log("   and also when it was shared anew while he was on his way: ok");

  // A door that is gone says so with the way home beside it, never on an empty page.
  const last = passOf(await ben.ask("GET", `/visit/${third.share}`));
  assert.equal((await ada.ask("POST", "/api/doors/take_back", { share: third.share })).ok, true);
  const no = await waitAt(ada, last);
  assert.deepEqual([no.error, no.again], ["not_shared", undefined], "nobody is told to come again to what is not shared any more");
  const over = await ben.ask("GET", `/visit/${third.share}`);
  assert.deepEqual([over.status, over.later, wordsOf(over), /<button type="button">Home<\/button>/.test(over.text)], [404, false, "This door is not here any more.", true]);
  console.log("4. a door that is gone: ok");

  // What a quiet line costs, and that a world from before, which says something only every 15 s, is not taken for one that is cut.
  const old = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 60, fetch: (req) => { const more = { headers: { "Void-Contract": String(CONTRACT) } }; return req.url.endsWith("/wait") ? (waits++, new Response(new ReadableStream({ start: (to) => to.enqueue(new TextEncoder().encode("doors\n")) }), more)) : Response.json({ ok: true, person: { id: "p", name: "Old" }, doors: [], guests: [], holds: [] }, more); } });
  let waits = 0;
  fs.mkdirSync(path.join(dir, "old"));
  fs.writeFileSync(path.join(dir, "old/world.json"), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(ben.stateDir, "world.json"), "utf8")), world: `http://127.0.0.1:${old.port}`, world_key: null, shares: [] }));
  const behind = space("old");
  opened.push(behind);
  await until("both lines again", async () => (await ada.status()).near && (await ben.status()).near && (await behind.status()).near);
  await Bun.sleep(1500);
  const from = said;
  await Bun.sleep(8000);
  const hour = ((said - from) / 2) * 450;
  assert.ok(said > from && hour < 20_000, `an hour of one quiet line is ${hour} bytes`);
  assert.deepEqual([waits, (await behind.status()).near, (await ben.status()).near], [1, true, true]);
  old.stop(true);
  console.log(`5. an hour of a quiet line is ${Math.round(hour / 1000)} kB of words, and a world from before is not dropped: ok`);
  console.log("cut line: ok");
} finally {
  for (const s of opened) s.doors.stop();
  server?.kill("SIGKILL"); kernel?.kill(); relay.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
