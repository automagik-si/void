// Who is in this Void now, and where: what each page is told, and what it is not.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-together-test-"));
Object.assign(process.env, { VOID_STATE_DIR: dir, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_OWNER_ID: "ada" });
const person = (id, name, role) => ({ id, name, role, kind: "human", email: `${name}@example.invalid`, color: "#9CC5A1", expiresAt: Date.now() + 3_600_000 });
const ada = person("ada", "Ada", "owner"), ben = person("human-ben", "Ben", "collaborator"), cleo = person("human-cleo", "Cleo", "admin");
fs.writeFileSync(path.join(dir, "human_sessions.json"), JSON.stringify({ a: ada, b: ben, c: cleo }));
const { createMatrixSseResponse, walkAs, walkLine, dropQuietPages, listActors } = await import("./matrix-backend.mjs");
const { personColor } = await import("./auth.mjs");

function open(human, client_id) {
  const stop = new AbortController(), reader = createMatrixSseResponse(new Request(`http://x/api/matrix/events?client_id=${client_id}`, { signal: stop.signal }), human).body.getReader();
  const events = [], text = new TextDecoder();
  void (async () => { for (let r; !(r = await reader.read()).done;) for (const line of text.decode(r.value).split("\n\n")) if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6))); })();
  return { events, close: () => reader.cancel(), walk: (more) => walkAs(human, { client_id, x: 10, y: 20, pose: "point", view: { x: 1, y: 2, w: 900 }, ...more }), take: async () => { await new Promise((r) => setTimeout(r, 5)); return events.splice(0); } };
}
const here = (events) => events.filter((e) => e.type === "presence").at(-1)?.actors.filter((a) => a.here).map((a) => a.name);
const isIn = (id) => listActors().find((a) => a.id === id).here;

const a = open(ada, "page-a");
await a.take();
assert.equal(isIn("ada"), true);
assert.equal(isIn("human-ben"), false, "signed in is not here");
const b = open(ben, "page-b");
assert.deepEqual(here(await a.take()), ["Ada", "Ben"], "who comes is told at once");
const [{ actors }] = await b.take();
assert.deepEqual(actors.filter((p) => p.here).map((p) => p.name), ["Ada", "Ben"], "and hears who is there");
assert.doesNotMatch(JSON.stringify(actors), /@/, "but no address");
console.log("1. everybody hears who comes: ok");

assert.equal(b.walk().ok, true);
const untimed = (events) => events.map(({ t, ...e }) => (assert.ok(Number.isSafeInteger(t)), e));
assert.deepEqual(untimed(await a.take()), [{ type: "walk", id: "human-ben", x: 10, y: 20, pose: "point", view: { x: 1, y: 2, w: 900 } }]);
assert.deepEqual(await b.take(), [], "one's own page knows it already");
b.walk();
assert.deepEqual(await a.take(), [], "the same place is not told twice");
a.walk({ x: 5, pose: "<b>" });
const [seen] = await b.take();
assert.deepEqual(Object.keys(seen).sort(), ["id", "pose", "t", "type", "view", "x", "y"], "a guest hears where somebody is, and nothing else");
assert.equal(seen.pose, "look");
a.walk({ writes: true, text: "secret" });
assert.deepEqual([await b.take(), await a.take()], [[{ type: "writes", id: "ada" }], []], "that somebody writes is told to the others, and nothing of what");
// Of a step only what changed is told: the others have the rest.
const steps = walkLine(ben, "page-b"), whole = { x: 10, y: 20, pose: "point", view: { x: 1, y: 2, w: 900 } };
assert.equal(steps(JSON.stringify({ x: 11 })), false, "the first word is all of it");
assert.equal(steps(JSON.stringify(whole)), true);
assert.equal(steps('{"x":12}'), true);
assert.deepEqual(untimed(await a.take()), [{ type: "walk", id: "human-ben", x: 12 }]);
assert.equal(steps('{"y":21,"view":{"w":800}}'), true);
assert.deepEqual(untimed(await a.take()), [{ type: "walk", id: "human-ben", y: 21, view: { w: 800 } }]);
const met = listActors().find((p) => p.id === "human-ben");
assert.deepEqual([met.x, met.y, met.pose, met.view], [12, 21, "point", { x: 1, y: 2, w: 800 }], "who comes now hears all of it");
for (const wrong of ["", "null", "[", '{"x":"1"}', '{"view":{"w":0}}']) { assert.equal(steps(wrong), false, wrong); assert.equal(steps(JSON.stringify({ ...whole, x: 12, y: 21, view: { x: 1, y: 2, w: 800 } })), true, "and all of it again"); }
assert.equal(walkLine(ben, "page-a")(JSON.stringify(whole)), false, "on nobody else's page");
assert.equal(steps(JSON.stringify({ client_id: "page-a" })), true, "the line knows whose page it is, whatever a word says");
assert.deepEqual(await a.take(), []);
b.walk();
await a.take();
console.log("2. only a new place is told, and only the place: ok");

assert.equal(walkAs(ben, { client_id: "page-a", x: 1, y: 1, pose: "look", view: { x: 0, y: 0, w: 9 } }).status, 409, "nobody moves somebody else");
for (const wrong of [{ x: "1" }, { x: NaN }, { y: 1e9 }, { view: null }, { view: { x: 0, y: 0, w: 0 } }]) assert.equal(b.walk(wrong).status, 400, JSON.stringify(wrong));
assert.deepEqual(await a.take(), []);
console.log("3. one moves only oneself, to a place that is one: ok");

// When it was is told by the clock here, whatever the clock of a page says.
const times = [];
for (const [x, t] of [[101, 5000], [102, 5100], [103, 5200], [104, 9e9], [105, 9e9 + 100], [106, "soon"], [107, undefined], [108, 100]]) { b.walk({ x, t }); times.push((await a.take())[0].t); }
const here_ = performance.now();
assert.ok(times.every((t) => t > here_ - 1000 && t <= here_ + 1), `${times} at ${here_}`);
assert.ok(times[1] - times[0] <= 100 && times[4] >= times[3], "and in their order");
// A step on the line that does not say when is from now, not from the time of the one before.
const timed = walkLine(ben, "page-b");
assert.equal(timed(JSON.stringify({ ...whole, x: 200, t: 500 })), true);
const began = (await a.take())[0].t;
await Bun.sleep(60);
assert.equal(timed('{"x":201}'), true);
assert.ok((await a.take())[0].t - began >= 55);
assert.equal(timed('{"x":202,"t":540}'), true);
assert.ok(Math.abs((await a.take())[0].t - began - 40) <= 1);
b.walk();
await a.take();

const b2 = open(ben, "page-b2");
assert.deepEqual(await a.take(), [], "a second page of somebody is not a second person");
await b.close();
assert.deepEqual(await a.take(), [], "they are still here with the other one");
b2.walk({ away: true });
assert.deepEqual(here(await a.take()), ["Ada"], "nobody looks at it now");
b2.walk();
const back = await a.take();
assert.deepEqual([here(back), back.at(-1).type], [["Ada", "Ben"], "walk"], "back, and where");
await b2.close();
assert.deepEqual(here(await a.take()), ["Ada"], "who leaves is gone at once");
assert.equal(listActors().find((p) => p.id === "human-ben").view, null);
console.log("4. here is who looks at a page: ok");

const admin = open(cleo, "page-d");
await admin.take(); await a.take();
a.walk({ x: 31 });
assert.deepEqual((await admin.take()).map((e) => [e.type, e.id, e.x]), [["walk", "ada", 31]], "an admin sees the owner move");
admin.walk({ x: 32 });
assert.deepEqual((await a.take()).map((e) => [e.type, e.id, e.x]), [["walk", "human-cleo", 32]], "and the owner sees the admin");
await admin.close(); await a.take();

const c = open(ben, "page-c");
a.walk({ x: 77 }); c.walk({ x: 78 });
await a.take();
dropQuietPages(Date.now() + 40_000);
assert.equal(isIn("human-ben"), true);
const later = Date.now() + 60_000, real = Date.now;
Date.now = () => later; a.walk({ x: 77 }); Date.now = real;
dropQuietPages(later);
assert.deepEqual([isIn("ada"), isIn("human-ben")], [true, false], "a page that went silent holds nobody");
dropQuietPages(later + 3_600_000);
assert.equal(isIn("ada"), true, "who is alone need not say it");
c.walk({ x: 78 });
assert.equal(isIn("human-ben"), true, "it woke up again");
await a.close(); await c.close();
console.log("5. a lid that was closed: ok");

// Over a real connection, twenty times in a row: who opens a page is here, who closes it is gone, and a word that comes after brings nobody back.
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, fetch: (req) => createMatrixSseResponse(req, new URL(req.url).searchParams.get("client_id").startsWith("ada") ? ada : ben) });
const line = async (client_id) => { const stop = new AbortController(), r = await fetch(`${server.url}?client_id=${client_id}`, { signal: stop.signal }); return { r, close: () => stop.abort() }; };
const within = async (what, is) => { const began = Date.now(); while (!is()) { assert.ok(Date.now() - began < 500, what); await new Promise((r) => setTimeout(r, 2)); } };
const stays = await line("ada-stays"), hears = open(ada, "ada-hears");
await hears.take();
for (let i = 0; i < 20; i++) {
  const id = `ben-${i}`, page = await line(id), where = { client_id: id, x: i, y: 1, pose: "look", view: { x: 0, y: 0, w: 900 } };
  await within(`${i}: here`, () => isIn("human-ben"));
  assert.equal(walkAs(ben, where).ok, true);
  page.close();
  await within(`${i}: gone`, () => !isIn("human-ben"));
  assert.equal(walkAs(ben, { ...where, x: -1 }).status, 409);
  const told = await hears.take();
  assert.deepEqual([told.map((e) => e.type), here(told.slice(0, 1)), here(told)], [["presence", "walk", "presence"], ["Ada", "Ben"], ["Ada"]], `${i}: and everybody hears each of it once`);
}
stays.close(); await hears.close(); server.stop(true);
console.log("6. twenty comings and goings: ok");

assert.equal(personColor("human-ben"), personColor("human-ben"));
assert.notEqual(personColor("human-ben"), "#9CC5A1", "the owner's color is theirs alone");
fs.rmSync(dir, { recursive: true, force: true });
console.log("together.test.mjs: all 6 suites passed");
process.exit(0);
