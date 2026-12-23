/**
 * The world and the spaces in it, with a real kernel: who comes in, what a space can say, and what a hostile one tries.
 * Needs a kernel binary: VOID_KERNEL_BIN, or kernel/target/release/void-kernel.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createDoors } from "./doors.mjs";
import { addressOf, newKey, signPass, signRequest, signShare } from "../world/signed.mjs";

const root = path.resolve(import.meta.dirname, ".."), kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
assert.ok(fs.existsSync(kernelBin), "build void-kernel first");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-world-"));
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const [port, kernelPort] = [await freePort(), await freePort()], world = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;
const env = { ...process.env, WORLD_ADDRESS: world, WORLD_KERNEL_URL: kernelUrl, WORLD_KERNEL_TOKEN_FILE: path.join(dir, "kernel/void-kernel.token") };
async function until(what, get) { for (const end = Date.now() + 30_000; Date.now() < end; await Bun.sleep(30)) { const v = await Promise.resolve().then(get).catch(() => null); if (v) return v; } assert.fail(`not in time: ${what}`); }
const start = async (cmd, args, url) => { const c = spawn(cmd, args, { env, stdio: "ignore" }); c.done = new Promise((r) => c.on("exit", r)); await until(url, async () => (await fetch(`${url}/health`)).ok); return c; };
const end = async (c) => { c.kill(); await c.done; };
const open = () => start(process.execPath, [path.join(root, "world/world.mjs")], world);
async function invite(...who) { const c = spawn(process.execPath, [path.join(root, "world/world.mjs"), "invite", ...who], { env, stdio: ["ignore", "pipe", "inherit"] }); let out = ""; for await (const d of c.stdout) out += d; return out.trim(); }

/** A space without the rest of Void: its things, its cards and what it is asked by a page. */
function space(name, look = {}) {
  const all = new Map(), cards = [], stateDir = path.join(dir, name);
  fs.mkdirSync(stateDir, { recursive: true });
  const things = { load: async () => ({ ok: true }), kind: () => ({}), list: () => [...all.values()], get: (id) => all.get(id), put: async (t) => { all.set(t.id, t); }, remove: async (id) => { all.delete(id); }, cards: { stand: (id) => cards.push(id) } };
  const doors = createDoors({ silence: 600, goodbye: 1500, taken: () => ["Captain"], stateDir, things, address: `http://${name}.localhost:1`, look: () => look, log: () => {}, wait: 50 });
  const ask = async (method, route, body, human = { id: "owner", role: "owner" }) => {
    const r = await doors.handleHttp(new Request(`http://${name}.localhost:1${route}`, { method, body: body && JSON.stringify(body) }), new URL(`http://x${route}`), { human });
    const text = await r.text();
    return { status: r.status, csp: r.headers.get("content-security-policy"), text, ...(text[0] === "{" ? JSON.parse(text) : {}) };
  };
  return { doors, ask, cards, titles: () => things.list().map((t) => t.data.title), me: () => JSON.parse(fs.readFileSync(path.join(stateDir, "world.json"), "utf8")), front: () => doors.front(new Request("http://x/front"), new URL("http://x/front")), stateDir };
}
/** A request as this space would sign it, or not quite. */
async function say(as, method, route, body, change = {}) {
  const text = body && JSON.stringify(body), headers = change.headers ?? signRequest({ secret: as.secret, space: as.space ?? "new", world: change.world ?? world, method, path: change.path ?? route, body: change.body ?? text });
  const r = await fetch(world + route, { method, headers, body: text });
  return { status: r.status, headers, ...(await r.json()) };
}

let kernel, server;
const open_ = [];
try {
  // What may be the address of a space.
  for (const [text, local, is] of [["https://ada.example.org", false, true], ["https://ada.example.org/x", false, false], ["http://ada.example.org", true, false], ["https://127.0.0.1", true, false], ["https://[::1]", false, false], ["https://localhost", true, false], ["http://ada.localhost:81", true, true], ["http://ada.localhost:81", false, false], ["javascript:alert(1)", true, false], ["https://a.example.org; script-src *", true, false], [null, true, false]]) assert.equal(Boolean(addressOf(text, local)), is, String(text));

  kernel = await start(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(dir, "kernel")], kernelUrl);
  const codes = { ada: await invite("Ada", "Ada@example.org"), ben: await invite("Ben", "ben@example.org"), eve: await invite("Eve", "eve@example.org") };
  server = await open();
  const ada = space("ada", { "--space-accent": "#e8743b", "--ground": "red;} body{display:none" }), ben = space("ben"), eve = space("eve");
  open_.push(ada, ben, eve);

  // Coming in: once for each code, for the owner only, and the key stays here.
  assert.equal((await ada.ask("POST", "/api/doors/join", { world, code: codes.ada, name: "Ada's space" }, { role: "admin" })).status, 403);
  assert.equal(ada.front(), null, "a space in no world shows nothing");
  for (const s of [ada, ben, eve]) { const n = path.basename(s.stateDir); const d = await s.ask("POST", "/api/doors/join", { world, code: codes[n], name: `${n}'s space` }); assert.equal(d.ok, true, d.message); }
  assert.equal((await space("two").ask("POST", "/api/doors/join", { world, code: codes.ada, name: "Again" })).error, "code_over");
  assert.equal(fs.statSync(path.join(ada.stateDir, "world.json")).mode & 0o777, 0o600);
  assert.ok(!(await ada.ask("GET", "/api/doors/")).text.includes(ada.me().secret));

  // A share: the other one gets a door at once, and one card for it. Nobody else hears of it.
  assert.equal((await ada.ask("POST", "/api/doors/share", { handle: "nobody@example.org", may: "see" })).error, "not_known");
  assert.equal((await ada.ask("POST", "/api/doors/share", { handle: "ben@example.org", may: "own" })).status, 400);
  const shared = await ada.ask("POST", "/api/doors/share", { handle: " BEN@example.org", may: "edit" });
  assert.equal(shared.ok, true, shared.message);
  await until("the door", () => ben.titles().includes("ada's space"));
  assert.deepEqual([ben.cards, eve.titles(), ada.titles()], [[`door-${shared.share}`], [], []]);
  const visit = await ben.ask("GET", `/visit/${shared.share}`);
  assert.match(visit.text, /ada&#39;s space.*Ada shares it with you\. You can edit\./s);
  assert.match(visit.csp, /frame-src http:\/\/ada\.localhost:1; frame-ancestors 'self'$/);
  for (const [who, route, status] of [[ben, "/visit/abcdef", 404], [eve, `/visit/${shared.share}`, 404]]) assert.equal((await who.ask("GET", route)).status, status);
  assert.equal((await ben.ask("GET", `/visit/${shared.share}`, undefined, { role: "admin" })).status, 403);
  // Its front may stand only in the space of who was invited, and a look cannot bring anything but colors.
  await until("ada knows her guest", async () => ada.front().headers.get("content-security-policy").endsWith("frame-ancestors http://ben.localhost:1"));
  assert.ok(ben.front().headers.get("content-security-policy").endsWith("frame-ancestors 'none'"));
  assert.ok(!(await ada.front().text()).includes("display:none"));

  // ---- What a hostile space tries, with a key of its own that is good ----
  const E = eve.me(), A = ada.me(), me = { name: "eve", address: E.address, shares: [] }, who = { handle: "ada@example.org" };
  const good = await say(E, "POST", "/people/find", who);
  assert.equal(good.ok, true);
  assert.equal((await say(E, "POST", "/people/find", who, { headers: good.headers })).error, "used", "the same request again");
  for (const [what, change] of [["changed words", { body: "{}" }], ["another way", { path: "/me" }], ["for another world", { world: "https://elsewhere.example" }], ["unsigned", { headers: {} }]]) assert.equal((await say(E, "POST", "/people/find", who, change)).status, 401, what);
  assert.equal((await say({ ...E, space: A.space }, "GET", "/me")).status, 401, "as another space");
  assert.equal((await say({ ...newKey(), space: "constructor" }, "GET", "/me")).status, 401);
  const forge = (share, secret = E.secret) => say(E, "PUT", "/me", { ...me, shares: [signShare(secret, { id: "0123456789abcdef", space: E.space, person: A.person.id, what: "space", may: "edit", at: 1, ...share })] });
  assert.equal((await forge({ space: A.space, person: E.person.id })).status, 400, "a share of somebody else's space");
  assert.equal((await forge({}, newKey().secret)).status, 400, "signed by another key");
  assert.equal((await forge({ id: shared.share })).status, 400, "over somebody else's share");
  assert.equal((await forge({ what: "computer" })).status, 400);
  assert.equal((await forge({ may: "admin" })).status, 400);
  const mine = A.shares[0], more = { ...mine, person: E.person.id };
  assert.equal((await say(E, "PUT", "/me", { ...me, shares: [more] })).status, 400, "another person on a signed share");
  assert.equal((await say(E, "PUT", "/me", { ...me, address: "javascript:alert(1)" })).status, 400);
  for (const route of ["/spaces", "/people", "/world", "/objects", "/me?x=1"]) assert.equal((await say(E, "GET", route)).status, 404, route);
  assert.deepEqual((await say(E, "GET", "/me")).doors, [], "and after all that it has no door");
  assert.equal((await fetch(`${kernelUrl}/world`)).status, 401);

  // ---- Going in (visits.test.mjs has the visit itself) ----
  const knock = async (at, pass) => { const r = await at.doors.front(new Request("http://x/front", { method: "POST", headers: { origin: at.me().address, "content-length": "900" }, body: JSON.stringify({ pass }) }), new URL("http://x/front")); return { status: r.status, cookie: r.headers.get("set-cookie")?.split(";")[0], ...(await r.json()) }; };
  const isIn = (at, cookie) => Boolean(at.doors.visitor(new Request("http://x/api/things", { headers: { cookie } }), new URL("http://x/api/things")));
  const passFor = (as, id) => say(as, "POST", "/pass", { share: id }), B = ben.me(), W = JSON.parse(fs.readFileSync(path.join(dir, "kernel/world-key.json"), "utf8"));
  assert.equal(fs.statSync(path.join(dir, "kernel/world-key.json")).mode & 0o777, 0o600);
  assert.equal(A.world_key, W.key);
  for (const id of [shared.share, "x", null]) assert.equal((await passFor(E, id)).status, 404, "no pass for somebody else's door");
  let went = await knock(ada, (await passFor(B, shared.share)).pass);
  assert.ok(isIn(ada, went.cookie));
  // Not even the world makes somebody a guest: this space's own list has to have them.
  const byWorld = (more) => signPass(W.secret, { space: A.space, share: shared.share, person: B.person.id, name: "ben", at: Date.now(), nonce: Math.random().toString(36), ...more });
  for (const [more, error] of [[{ share: "0123456789abcdef" }, "not_shared"], [{ person: E.person.id }, "not_shared"], [{ space: E.space }, "pass_over"], [{ at: Date.now() - 61_000 }, "pass_over"], [{ at: Date.now() + 61_000 }, "pass_over"]]) assert.equal((await knock(ada, byWorld(more))).error, error, JSON.stringify(more));
  assert.equal((await knock(ada, signPass(E.secret, { space: A.space, share: shared.share, person: B.person.id, name: "ben", at: Date.now(), nonce: "n" }))).error, "pass_over", "signed by a space, not by the world");
  // Nobody goes by the owner's name, however it is written.
  assert.ok((await knock(ada, byWorld({ name: "ＣＡＰ tain" }))).ok);
  assert.deepEqual((await ada.ask("GET", "/api/doors/")).visitors.map((v) => v.name), ["ＣＡＰ tain (visitor)"]);
  went = await knock(ada, (await passFor(B, shared.share)).pass);
  // The world cannot be heard: whoever is in goes out, and nobody comes in. The space itself goes on.
  const late = byWorld({});
  await end(server);
  assert.ok(isIn(ada, went.cookie), "not at once: it may only have started again");
  await until("the visit is over", () => !isIn(ada, went.cookie));
  assert.equal((await knock(ada, late)).error, "not_shared");
  assert.match((await ben.ask("GET", `/visit/${shared.share}`)).text, /The world does not answer\./);
  server = await open();
  await until("the world is there again", async () => { went = await knock(ada, (await passFor(B, shared.share)).pass); return went.ok; });
  assert.deepEqual([ada.titles(), ben.titles()].map((t) => t.length), [0, 1]);

  // The world goes away: the space goes on, and what was taken back meanwhile is over when the world is there again.
  await end(server);
  const back = await ada.ask("POST", "/api/doors/take_back", { share: shared.share });
  assert.deepEqual([back.ok, Boolean(back.note)], [true, true]);
  assert.equal(ben.titles().length, 1, "what is known of others stays until the world says otherwise");
  server = await open();
  await until("the door is gone", () => ben.titles().length === 0);
  await until("no page of hers may stand anywhere else", () => ada.doors.framedBy({ role: "visitor" }) === "frame-ancestors 'none'");
  assert.ok(ada.front().headers.get("content-security-policy").endsWith("frame-ancestors http://ben.localhost:1"), "the door alone still says there that the visit is over");
  await until("nobody may look any more", () => ada.front().headers.get("content-security-policy").endsWith("frame-ancestors 'none'"));
  assert.equal((await ben.ask("GET", `/visit/${shared.share}`)).status, 404);
  // The same after everything started again, from what is on the disk.
  await end(server); await end(kernel);
  kernel = await start(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(dir, "kernel")], kernelUrl);
  server = await open();
  assert.equal((await ben.ask("POST", "/api/doors/share", { handle: "ada@example.org", may: "see" })).ok, true);
  await until("ada's door", () => ada.titles().includes("ben's space"));
  // Somebody leaves the world: nothing with them holds, whatever a space still has written down, and the others go on.
  for (const to of ["ben", "eve"]) assert.equal((await ada.ask("POST", "/api/doors/share", { handle: `${to}@example.org`, may: "edit" })).ok, true);
  await until("both have a door", () => ben.titles().length && eve.titles().length);
  const [bens, eves] = ada.me().shares.map((s) => s.id), token = fs.readFileSync(path.join(dir, "kernel/void-kernel.token"), "utf8").trim();
  await end(server);
  const gone = await fetch(`${kernelUrl}/objects/remove`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ id: B.person.id, actor_id: "keeper" }) });
  assert.equal((await gone.json()).ok, true);
  server = await open();
  await until("the door to his space is gone", () => ada.titles().length === 0);
  assert.deepEqual([(await say(E, "GET", "/me")).doors.map((d) => d.share), (await say(A, "GET", "/me")).holds], [[eves], [eves]], "the others go on");
  assert.equal((await say(B, "POST", "/pass", { share: bens })).status, 401);
  assert.equal((await knock(ada, byWorld({ share: bens }))).error, "not_shared", "not even with a pass");
  // The world knows no word of what is in a space, and no code as it was given out.
  const log = fs.readFileSync(path.join(dir, "kernel/void-kernel-log.jsonl"), "utf8");
  for (const secret of [codes.ada, A.secret, E.secret]) assert.ok(!log.includes(secret));
  console.log("world: ok");
} finally {
  for (const s of open_) s.doors.stop();
  for (const c of [server, kernel]) c?.kill("SIGKILL");
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
