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
import { CONTRACT, addressOf, newKey, signPass, signRequest, signShare } from "../world/signed.mjs";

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
const command = async (...args) => { const c = spawn(process.execPath, [path.join(root, "world/world.mjs"), ...args], { env, stdio: ["ignore", "pipe", "inherit"] }); let out = ""; for await (const d of c.stdout) out += d; return out.trim(); };
async function invite(...who) { const c = spawn(process.execPath, [path.join(root, "world/world.mjs"), "invite", ...who], { env, stdio: ["ignore", "pipe", "inherit"] }); let out = ""; for await (const d of c.stdout) out += d; return out.trim(); }

/** A space without the rest of Void: its things, its cards and what it is asked by a page. */
function space(name, look = {}, keeps = () => null, privately = false, logKeeps = () => null) {
  const all = new Map(), cards = [], stateDir = path.join(dir, name);
  fs.mkdirSync(stateDir, { recursive: true });
  const things = { load: async () => ({ ok: true }), kind: () => ({}), list: (kind = "door") => [...all.values()].filter((t) => t.kind === kind), get: (id) => all.get(id), put: async (t) => { all.set(t.id, t); }, remove: async (id) => { all.delete(id); }, cards: { stand: (id) => cards.push(id) } };
  const doors = createDoors({ silence: 3000, goodbye: 1500, taken: () => ["Captain"], stateDir, things, address: `http://${name}.localhost:1`, look: () => look, keeps, logKeeps, privately, log: () => {}, wait: 50 });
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

let kernel, server, logDays = null;
const open_ = [];
try {
  // What may be the address of a space.
  for (const [text, local, is] of [["https://ada.example.org", false, true], ["https://ada.example.org/x", false, false], ["http://ada.example.org", true, false], ["https://127.0.0.1", true, false], ["https://[::1]", false, false], ["https://localhost", true, false], ["http://ada.localhost:81", true, true], ["http://ada.localhost:81", false, false], ["javascript:alert(1)", true, false], ["https://a.example.org; script-src *", true, false], [null, true, false]]) assert.equal(Boolean(addressOf(text, local)), is, String(text));

  kernel = await start(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(dir, "kernel")], kernelUrl);
  const codes = { ada: await invite("Ada", "Ada@example.org"), ben: await invite("Ben", "ben@example.org"), eve: await invite("Eve", "eve@example.org") };
  server = await open();
  const ada = space("ada", { "--space-accent": "#e8743b", "--ground": "red;} body{display:none" }, undefined, false, () => logDays), ben = space("ben"), eve = space("eve");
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
  await until("ada knows her guest", async () => ada.front().headers.get("content-security-policy").endsWith("frame-ancestors http://ben.localhost:1 http://127.0.0.1:* http://localhost:* http://*.localhost:* https://127.0.0.1:* https://localhost:* https://*.localhost:*"));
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
  assert.equal((await say(E, "GET", "/people")).error, "keeper_only");
  for (const [route, body] of [["/people/invite", who], ["/people/remove", { person: A.person.id }], ["/shares/end", { share: shared.share }]]) assert.equal((await say(E, "POST", route, body)).status, 403, route);
  assert.equal((await say(E, "POST", "/visit", { visit: "x" })).status, 404);
  for (const route of ["/spaces", "/world", "/objects", "/me?x=1"]) assert.equal((await say(E, "GET", route)).status, 404, route);
  assert.deepEqual((await say(E, "GET", "/me")).doors, [], "and after all that it has no door");
  assert.equal((await fetch(`${kernelUrl}/world`)).status, 401);

  // ---- Going in (visits.test.mjs has the visit itself) ----
  const knock = async (at, pass) => { const r = await at.doors.front(new Request("http://x/front", { method: "POST", headers: { origin: at.me().address, "content-length": "900" }, body: JSON.stringify({ pass }) }), new URL("http://x/front")); return { status: r.status, cookie: r.headers.get("set-cookie")?.split(";")[0], ...(await r.json()) }; };
  const isIn = (at, cookie) => Boolean(at.doors.visitor(new Request("http://x/api/things", { headers: { cookie } }), new URL("http://x/api/things")));
  const passFor = (as, id) => say(as, "POST", "/pass", { share: id }), B = ben.me(), W = JSON.parse(fs.readFileSync(path.join(dir, "kernel/world-key.json"), "utf8"));
  assert.equal(fs.statSync(path.join(dir, "kernel/world-key.json")).mode & 0o777, 0o600);
  assert.equal(A.world_key, W.key);
  for (const id of [shared.share, "x", null]) assert.equal((await passFor(E, id)).status, 404, "no pass for somebody else's door");
  for (const [from, status] of [["https://elsewhere.example", 400], ["http://127.0.0.1.elsewhere.example", 400], ["http://192.168.0.7:80", 400], ["http://127.0.0.1:7777", 200], ["https://void.localhost:7743", 200]]) assert.equal((await say(B, "POST", "/pass", { share: shared.share, from })).status, status, from);
  // Whose it is the pass says as the keeper wrote it down, whatever the visitor's own space says.
  const claimed = JSON.parse(Buffer.from((await say(B, "POST", "/pass", { share: shared.share, login: "eve@example.org", person: E.person.id })).pass, "base64url"));
  assert.deepEqual([claimed.login, claimed.person], ["ben@example.org", B.person.id]);
  for (const more of [{ login: "eve@example.org" }, { person: E.person.id }, { name: "Ada" }, { from: "http://127.0.0.1:9" }, { at: claimed.at + 1 }]) assert.equal((await knock(ada, Buffer.from(JSON.stringify({ ...claimed, ...more })).toString("base64url"))).error, "pass_over", `nobody writes another ${Object.keys(more)} into it`);
  // ---- What a space and the world say to each other has one number. Raise it in world/signed.mjs when this changes, and never for a release ----
  assert.deepEqual([CONTRACT, Object.keys(claimed).sort(), Object.keys(await say(B, "GET", "/me")).filter((k) => k !== "status" && k !== "headers").sort()],
    [2, ["at", "from", "login", "name", "nonce", "person", "share", "sig", "space", "v"], ["doors", "ended", "guests", "holds", "key", "ok", "person"]]);
  const speaking = async (n, method, route, body) => { const text = body && JSON.stringify(body), h = signRequest({ secret: B.secret, space: B.space, world, method, path: route, body: text }); if (n === null) delete h["Void-Contract"]; else h["Void-Contract"] = String(n); const r = await fetch(world + route, { method, headers: h, body: text }); return { status: r.status, contract: r.headers.get("void-contract"), ...(await r.json()) }; };
  for (const n of [null, CONTRACT - 1]) { const d = await speaking(n, "POST", "/pass", { share: shared.share }); assert.deepEqual([d.status, d.error, d.contract], [426, "other_contract", String(CONTRACT)]); assert.match(d.message, /^Your own space has to become new first/); }
  assert.match((await speaking(CONTRACT + 1, "POST", "/pass", { share: shared.share })).message, /^The world has to become new first/);
  assert.equal((await speaking(CONTRACT, "POST", "/pass", { share: shared.share })).ok, true);
  // At the door: a pass of an older world, or of a newer one than this space knows. Never "this visit is over", and nobody comes in.
  for (const [v, words] of [[CONTRACT - 1, /^The world has to become new first/], [undefined, /^The world has to become new first/], [CONTRACT + 1, /^This space has to become new first/]]) {
    const r = await knock(ada, Buffer.from(JSON.stringify({ ...claimed, v })).toString("base64url"));
    assert.equal(r.error, "other_contract"); assert.match(r.message, words); assert.equal(r.cookie, undefined);
  }
  assert.equal((await knock(ada, Buffer.from(JSON.stringify({ ...claimed, v: CONTRACT, name: "Ada" })).toString("base64url"))).error, "pass_over", "the number opens nothing");
  // A space at a world that is older or newer: its owner reads which side it is, and it goes on by itself once both are alike.
  for (const [n, behind, words] of [[null, "world", /^The world has to become new first/], [CONTRACT + 1, "space", /^Your own space has to become new first/]]) {
    let speaks = n;
    const other = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => { const more = { headers: speaks === null ? {} : { "Void-Contract": String(speaks) } }; return req.url.endsWith("/wait") ? new Response(new ReadableStream({ start: (to) => to.enqueue(new TextEncoder().encode("doors\n")) }), more) : Response.json({ ok: true, person: B.person, doors: [], guests: [], holds: [] }, more); } }), late = space(`late${n}`);
    open_.push(late);
    const d = await late.ask("POST", "/api/doors/join", { world: `http://127.0.0.1:${other.port}`, code: "x", name: "Late" });
    assert.equal(d.error, "other_contract"); assert.match(d.message, words);
    fs.writeFileSync(path.join(late.stateDir, "world.json"), JSON.stringify({ ...B, world: `http://127.0.0.1:${other.port}`, shares: [] }));
    const again = space(`late${n}`);
    open_.push(again);
    await until("which side is behind", async () => (await again.ask("GET", "/api/doors/")).behind === behind);
    await Bun.sleep(100);
    assert.equal((await again.ask("GET", "/api/doors/")).near, false, "and a line to such a world is none");
    speaks = CONTRACT;
    await until("it goes on, and nobody did anything", async () => { const d = await again.ask("GET", "/api/doors/"); return d.behind === null && d.near; });
    other.stop(true);
  }
  // Of a visit only the space it is to can say something, and nothing once it is over.
  const { pass } = await passFor(B, shared.share), came = JSON.parse(Buffer.from(pass, "base64url")).nonce ?? JSON.parse(Buffer.from(pass.split(".")[0], "base64url")).nonce;
  assert.ok(came);
  assert.deepEqual([(await say(E, "POST", "/visit", { visit: came })).status, (await say(B, "POST", "/visit", { visit: came })).status, (await say(A, "POST", "/visit", { visit: came, edited: ["x"], over: true })).ok, (await say(A, "POST", "/visit", { visit: came, edited: ["y"] })).status], [404, 404, true, 404]);
  let went = await knock(ada, (await passFor(B, shared.share)).pass);
  assert.ok(isIn(ada, went.cookie));
  // Not even the world makes somebody a guest: this space's own list has to have them.
  const byWorld = (more) => signPass(W.secret, { space: A.space, share: shared.share, person: B.person.id, login: "ben@example.org", name: "ben", from: "", at: Date.now(), nonce: Math.random().toString(36), ...more });
  for (const [more, error] of [[{ share: "0123456789abcdef" }, "not_shared"], [{ person: E.person.id }, "not_shared"], [{ space: E.space }, "pass_over"], [{ at: Date.now() - 61_000 }, "pass_over"], [{ at: Date.now() + 61_000 }, "pass_over"]]) assert.equal((await knock(ada, byWorld(more))).error, error, JSON.stringify(more));
  assert.equal((await knock(ada, signPass(E.secret, { space: A.space, share: shared.share, person: B.person.id, login: "ben@example.org", name: "ben", from: "", at: Date.now(), nonce: "n" }))).error, "pass_over", "signed by a space, not by the world");
  assert.equal((await knock(ada, byWorld({ from: "https://elsewhere.example" }))).error, "pass_over", "and no page of anybody else's is where a visit starts, whatever the world signs");
  // Nobody goes by the owner's name, however it is written.
  assert.ok((await knock(ada, byWorld({ name: "ＣＡＰ tain" }))).ok);
  assert.deepEqual((await ada.ask("GET", "/api/doors/")).visitors.map((v) => v.name), ["ＣＡＰ tain (visitor)"]);
  went = await knock(ada, (await passFor(B, shared.share)).pass);
  // The world cannot be heard: whoever is in goes out, and nobody comes in. The space itself goes on.
  const late = byWorld({});
  await end(server);
  assert.ok(isIn(ada, went.cookie), "not at once: it may only have started again");
  await until("the visit is over", () => !isIn(ada, went.cookie));
  assert.equal((await knock(ada, late)).error, "world_away", "and it is not said that the share is over");
  assert.match((await ben.ask("GET", `/visit/${shared.share}`)).text, /The world does not answer now\./);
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
  assert.match(ada.front().headers.get("content-security-policy"), /frame-ancestors http:\/\/ben\.localhost:1 http:\/\/127\.0\.0\.1:\*/, "the door alone still says there that the visit is over");
  await until("nobody may look any more", () => ada.front().headers.get("content-security-policy").endsWith("frame-ancestors 'none'"));
  assert.equal((await ben.ask("GET", `/visit/${shared.share}`)).status, 404);
  // The same after everything started again, from what is on the disk.
  await end(server); await end(kernel);
  kernel = await start(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(dir, "kernel")], kernelUrl);
  server = await open();
  assert.equal((await ben.ask("POST", "/api/doors/share", { handle: "ada@example.org", may: "see" })).ok, true);
  await until("ada's door", () => ada.titles().includes("ben's space"));
  // A code works from the moment it is there.
  let days = null;
  const fay = space("fay", {}, () => days);
  open_.push(fay);
  assert.equal((await fay.ask("POST", "/api/doors/join", { world, code: await invite("Fay", "fay@example.org"), name: "Fay's space" })).ok, true);
  // Somebody is invited while the world runs, and shared with before they have a space: it is there when they join, and they may look.
  const dan = space("dan"), invitation = `${world}/#${await invite("Dan", "dan@example.org")}`;
  open_.push(dan);
  assert.equal((await dan.ask("GET", "/api/doors/")).may_join, true);
  await until("the world knows him", async () => (await ada.ask("POST", "/api/doors/share", { handle: "dan@example.org", may: "see" })).ok);
  for (const wrong of ["", "hello", `${world}/`, `${world}/#x`, "ftp://a.example/#x"]) assert.equal((await dan.ask("POST", "/api/doors/join", { invitation: wrong, name: "Dan's space" })).ok, false, wrong);
  assert.equal((await dan.ask("POST", "/api/doors/join", { invitation: ` ${invitation}\n`, name: "Dan's space" })).ok, true);
  await until("his door", () => dan.titles().includes("ada's space"));
  await until("he may look", async () => ada.front().headers.get("content-security-policy").includes("http://dan.localhost:1"));
  assert.equal((await space("dan2").ask("POST", "/api/doors/join", { invitation, name: "Again" })).error, "code_over");
  assert.equal((await ada.ask("POST", "/api/doors/take_back", { share: ada.me().shares.at(-1).id })).ok, true);
  await until("his door is gone", () => !dan.titles().length);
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
  // ---- The keeper of the world, from her own space ----
  for (const op of ["people", "invite", "remove", "end"]) assert.equal((await eve.ask("POST", `/api/doors/${op}`, {})).error, "keeper_only", op);
  assert.equal(await command("keeper", "ada@example.org"), "");
  await until("she is told", async () => (await ada.ask("GET", "/api/doors/")).person.keeper);
  const everybody = async () => (await ada.ask("POST", "/api/doors/people", {})).people;
  assert.deepEqual((await everybody()).map((p) => [p.name, p.shares.length]).sort(), [["Ada", 1], ["Dan", 0], ["Eve", 0], ["Fay", 0]]);
  // She ends one share for good: its space loses it and says so, and its next word does not bring it back.
  assert.equal((await fay.ask("POST", "/api/doors/share", { handle: "dan@example.org", may: "edit" })).ok, true);
  await until("dan's door", () => dan.titles().includes("Fay's space"));
  const F = fay.me(), [fays] = F.shares, dans = dan.me(), held = await knock(fay, (await passFor(dans, fays.id)).pass);
  assert.ok(isIn(fay, held.cookie));
  assert.equal((await ada.ask("POST", "/api/doors/end", { share: fays.id })).ok, true);
  await until("he is out, and the door is gone", () => !isIn(fay, held.cookie) && !dan.titles().length);
  const now = await fay.ask("GET", "/api/doors/");
  assert.deepEqual([now.shares, now.ended.map((s) => s.name)], [[], ["Dan"]]);
  assert.deepEqual((await say(F, "PUT", "/me", { name: "Fay's space", address: F.address, shares: [fays] })).holds, [], "whatever the space says");
  assert.equal((await ada.ask("POST", "/api/doors/end", { share: fays.id })).status, 404);
  assert.equal((await fay.ask("POST", "/api/doors/share", { handle: "dan@example.org", may: "see" })).ok, true, "a new one is a new one");
  await until("dan's door again", () => dan.titles().includes("Fay's space"));
  // She removes somebody: their doors, their guests and their visits end now, and they can come again only with a new invitation.
  const guest = await knock(fay, (await passFor(dans, fay.me().shares[0].id)).pass);
  assert.ok(isIn(fay, guest.cookie));
  assert.equal((await ada.ask("POST", "/api/doors/remove", { person: dans.person.id })).ok, true);
  await until("he is out everywhere", async () => !isIn(fay, guest.cookie) && !dan.titles().length && (await dan.ask("GET", "/api/doors/")).out);
  assert.equal((await ada.ask("POST", "/api/doors/remove", { person: A.person.id })).error, "yourself");
  assert.deepEqual((await say(E, "GET", "/me")).doors.map((d) => d.share), [eves], "the others go on");
  const anew = await ada.ask("POST", "/api/doors/invite", { name: "Dan", handle: "Dan@example.org" });
  assert.equal((await dan.ask("POST", "/api/doors/join", { invitation: anew.invitation, name: "Dan again" })).ok, true);
  assert.equal((await fay.ask("POST", "/api/doors/share", { handle: "dan@example.org", may: "see" })).ok, true);
  await until("a door for him", () => dan.titles().includes("Fay's space"));
  // The same by command, while it runs.
  assert.match(await command("people"), /Dan <dan@example\.org>: Dan again http:\/\/dan\.localhost:1/);
  assert.equal(await command("remove", "dan@example.org"), "");
  await until("he is out again", async () => !dan.titles().length && (await dan.ask("GET", "/api/doors/")).out);
  // A visit is remembered as long as the space it was in remembers what happened, also when that space is gone.
  const DAY = 86_400_000, first = async () => (await (await fetch(`${kernelUrl}/events?since=0`, { headers: { Authorization: `Bearer ${token}` } })).json()).first_seq;
  const files = path.join(dir, "kernel/visits"), noted = async () => fs.readdirSync(files).map((f) => ({ id: f.replace(".json", ""), data: JSON.parse(fs.readFileSync(path.join(files, f), "utf8")) }));
  const visited = (id, space, until) => fs.writeFileSync(path.join(files, `${id}.json`), JSON.stringify({ space, person: A.person.id, share: "x", from: until - 1, until }));
  visited("visit-old", F.space, Date.now() - 40 * DAY); visited("visit-late", F.space, Date.now() - 20 * DAY); visited("visit-hers", E.space, Date.now() - 40 * DAY);
  days = 30;
  const left = await until("the old one is forgotten", async () => { const l = (await noted()).map((o) => o.id); return !l.includes("visit-old") && l; });
  assert.ok(left.includes("visit-late") && left.includes("visit-hers"), "only what is too old, and only in this space");
  assert.equal(await first(), 1, "nothing here was written thirty days ago");
  // How long the world's own log lasts its keeper says as a setting of their own space, and takes back the same way.
  const saidBy = async () => (await (await fetch(`${kernelUrl}/world`, { headers: { Authorization: `Bearer ${token}` } })).json()).objects.find((o) => o.id === A.space).data.log_keeps;
  for (const n of [30, undefined]) { logDays = n ?? null; await until("the world hears it", async () => (await saidBy()) === n); }
  // Invited only to visit is of a private space, by the share alone: it is there after a start, nowhere in the world, and over with the share or with the world.
  const nook = space("nook", {}, () => null, true);
  open_.push(nook);
  assert.equal((await nook.ask("POST", "/api/doors/join", { world, code: await invite("Nia", "nia@example.org"), name: "Nook" })).ok, true);
  assert.equal((await fay.ask("POST", "/api/doors/share", { handle: "eve@example.org", may: "see", visit: true })).ok, true);
  assert.equal(fay.doors.invites("eve@example.org"), null, "a public door needs none");
  const eveOnly = (await nook.ask("POST", "/api/doors/share", { handle: "Eve@example.org", may: "see", visit: true })).share, again = space("nook", {}, () => null, true);
  open_.push(again);
  for (const one of [nook, again]) assert.deepEqual([one.doors.invites("eve@example.org")?.login, one.doors.invites("dan@example.org"), one.doors.invites("")], ["eve@example.org", null, null]);
  again.doors.stop();
  const inWorld = (await (await fetch(`${kernelUrl}/world`, { headers: { Authorization: `Bearer ${token}` } })).json()).objects.find((o) => o.id === `share-${eveOnly}`);
  assert.ok(inWorld && !/visits|example\.org/.test(JSON.stringify(inWorld.data)), JSON.stringify(inWorld));
  assert.equal((await ada.ask("POST", "/api/doors/end", { share: eveOnly })).ok, true);
  await until("the keeper ended it", () => nook.doors.invites("eve@example.org") === null);
  assert.equal((await nook.ask("POST", "/api/doors/share", { handle: "eve@example.org", may: "see", visit: true })).ok, true);
  assert.equal(await command("remove", "nia@example.org"), "");
  await until("and out of the world nobody visits", () => nook.doors.invites("eve@example.org") === null);
  // Whoever visits while the space itself is put out of the world still reads there that it is over.
  const frames = () => fay.front().headers.get("content-security-policy").split("; ").at(-1);
  assert.equal((await fay.ask("POST", "/api/doors/share", { handle: "eve@example.org", may: "see" })).ok, true);
  await until("eve may look", () => frames().includes("http://eve.localhost:1"));
  assert.equal(await command("remove", "fay@example.org"), "");
  await until("fay is out", async () => (await fay.ask("GET", "/api/doors/")).out);
  assert.ok(frames().includes("http://eve.localhost:1 "));
  await until("and then nowhere", () => frames() === "frame-ancestors 'none'");
  assert.deepEqual((await noted()).filter((o) => ["visit-late", "visit-hers"].includes(o.id)).map((o) => [o.id, o.data.keeps]).sort(), [["visit-hers", undefined], ["visit-late", 30]], "and that goes on when the space is gone");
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
