/** The river and NATS, with a server of this test's own: what others put in, what goes out and what does not, and a server that stops and comes back.
 * `VOID_TEST_NATS=/path/nats-server bun bridge/nats-bed.test.mjs`; without a server on this computer only the names are looked at. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createBed, keyOf, LONGEST, nameOf } from "./nats-bed.mjs";
import { createRiver } from "./river.mjs";

// Each "/" is a "." there: NATS gives rights by the pieces between them. No piece may be empty, and no two names or keys mean the same.
assert.deepEqual(["lamp/kitchen", "a.b/c", "lamp", "a//b/"].map(keyOf), ["lamp.kitchen", "a=2eb.c", "lamp", "a.=.b.="]);
for (const n of ["lamp/kitchen", 'page/https://a.example/?x=1&y=ü* > has "a b"', "a/b.c/=d", "a/", "a//", "a//=/b", "a/=3d", "a/.", "a/..//."]) { assert.equal(nameOf(keyOf(n)), n); assert.match(keyOf(n), /^[-_=a-zA-Z0-9]+([.][-_=a-zA-Z0-9]+)*$/); }
for (const k of ["a=ff", "lamp/kitchen", "a.=6b", "a.=2E", "a.b=", "a..b", "a=2fb"]) assert.equal(nameOf(k), null, k);
const program = process.env.VOID_TEST_NATS || Bun.which("nats-server");
if (!program) {
  console.error(`${"!".repeat(100)}\n!! nats-bed.test.mjs: NOT TRIED, except how names are written. There is no NATS server here.\n!! Everything else needs one: VOID_TEST_NATS=/path/nats-server bun bridge/nats-bed.test.mjs (one file, from its releases on GitHub)\n${"!".repeat(100)}`);
  process.exit(0);
}

const { connect } = await import("@nats-io/transport-node"), { Kvm } = await import("@nats-io/kv");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "void-nats-")), until = async (what, why, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const got = await what(); if (got) return got; assert.ok(Date.now() < end, `it did not come: ${why}`); await Bun.sleep(10); } };
const port = await new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); });
let server = null;
const begin = async (...more) => { server = spawn(program, ["-a", "127.0.0.1", "-p", String(port), "-js", "-sd", path.join(root, "js"), ...more], { stdio: "ignore" }); await until(() => new Promise((r) => { const c = net.connect(port, "127.0.0.1", () => { c.destroy(); r(true); }).on("error", () => r(false)); }), "the server"); };
const stop = async () => { const gone = new Promise((r) => server.once("exit", r)); server.kill("SIGKILL"); await gone; };
const url = `127.0.0.1:${port}`, put = async (key, m, how = {}) => { const nc = await connect({ servers: url, ...how }), kv = await new Kvm(nc).create("void-river", { history: 1 }); await kv.put(key, typeof m === "string" ? m : JSON.stringify(m)); await nc.close(); };
const inside = async (how = {}) => { const nc = await connect({ servers: url, ...how }), kv = await new Kvm(nc).open("void-river"), out = {}; for await (const k of await kv.keys()) { const { by, ...m } = (await kv.get(k)).json(); out[nameOf(k)] = m; } await nc.close(); return out; };

try {
  await begin();
  const own = new Set(["open", "closed"]), mk = (key, { state = fs.mkdtempSync(path.join(root, "state-")), ...more } = {}) => { let bed; const river = createRiver({ quiet: 50, onTold: (n) => bed?.send(n) }); bed = createBed({ river, stateDir: state, url, key, reads: (f) => own.has(f), again: 100, ...more }); river.from((f) => bed.source(f)); return { river, bed }; };
  const { river, bed } = mk(""), to = {};
  for (const [name, everybody] of [["open", true], ["closed", false]]) river.own(name, { everybody, open(ask, t) { to[name] = t; } });
  const lamp = () => river.peek("lamp/kitchen");
  river.hold("lamp/kitchen"); river.hold("open"); river.hold("closed");
  await until(() => lamp().why === "Nobody has put it into the river", "the line");

  // Another program puts something in. Void knows nothing of lamps.
  await put("lamp.kitchen", { value: { words: "On", watts: 7 }, for: 600_000 });
  await until(() => lamp().value?.watts === 7, "what others put in");
  await put("lamp.kitchen", { value: 1, for: 300 }); await until(() => lamp().value === 1, "new"); await until(() => !lamp().known, "its lease ends");
  for (const bad of ["no json", "[]", '{"for":1}']) { await put("lamp.kitchen", { value: 2, for: 60_000 }); await until(() => lamp().value === 2, "two"); await put("lamp.kitchen", bad); await until(() => !lamp().known, bad); }
  // For how long it counts has to be said, or it would count long after its writer died.
  for (const none of [{}, { for: null }, { for: "600000" }, { for: 0 }, { for: -1 }]) { await put("lamp.kitchen", { value: 3, for: 60_000 }); await until(() => lamp().value === 3, "three"); await put("lamp.kitchen", { value: 4, ...none }); await until(() => !lamp().known, JSON.stringify(none)); assert.equal(lamp().why, "Its writer did not say for how long it counts"); }
  // And never for longer than the longest.
  const brief = mk("", { longest: 400 }); brief.river.hold("lamp/kitchen");
  await put("lamp.kitchen", { value: 5, for: 1e12 }); await until(() => brief.river.peek("lamp/kitchen").value === 5 && lamp().value === 5, "five");
  await until(() => !brief.river.peek("lamp/kitchen").known, "the longest is over", 2000); assert.ok(river.left("lamp/kitchen") <= LONGEST && river.left("lamp/kitchen") > LONGEST - 10_000);
  await brief.bed.close(); brief.river.close();
  // Its writer can say that it does not know, and why; and later that it does.
  await put("lamp.kitchen", { lost: "The lamp is not plugged in" }); await until(() => lamp().why === "The lamp is not plugged in", "why it is not known"); assert.ok(!lamp().known && lamp().at);
  await put("lamp.kitchen", { value: 6, for: 60_000 }); await until(() => lamp().value === 6, "known again");
  await put("lamp.kitchen", { value: 7, for: 60_000, lost: "" }); await until(() => lamp().why === "Its writer does not know it", "lost without a reason");
  // Nobody there can speak for what is read here.
  await put("closed", { value: "false", for: 60_000 }); await put("open", { value: "false", for: 60_000 }); await Bun.sleep(100);
  assert.deepEqual([river.peek("closed").known, river.peek("open").known], [false, false]);
  // Only what is for everybody goes out.
  to.open.tell("for all", { for: 60_000 }); to.closed.tell("private", { for: 60_000 });
  await until(async () => (await inside()).open.value === "for all", "it goes out"); await Bun.sleep(100);
  assert.equal((await inside()).closed.value, "false", "what is private stays here");
  // Sums of money stay here. What is lost here is taken back there at once, and so is what is private from now on.
  to.open.tell({ words: "3 sold", cost_usd: 12 }, { for: 60_000 }); await until(async () => (await inside()).open.value?.words, "a sum"); assert.deepEqual((await inside()).open.value, { words: "3 sold" }); 
  to.open.tell({ a: { unit: "money", value: 777, words: "$777" }, b: 1 }, { for: 60_000 }); await until(async () => (await inside()).open.value?.b, "a sum in another form"); assert.deepEqual((await inside()).open.value, { a: { unit: "money" }, b: 1 }); to.open.tell("for all", { for: 60_000 });
  const other = mk(""); other.river.hold("shop"); river.own("shop", { everybody: true, open(ask, t) { to.shop = t; } }); river.hold("shop"); to.shop.tell("3 boats", { for: 3_000_000 });
  await until(() => other.river.peek("shop").value === "3 boats", "another Void reads it"); to.shop.lost("The shop is closed"); await until(() => other.river.peek("shop").why === "The shop is closed", "and hears that it is lost");
  to.shop.tell("4 boats", { for: 3_000_000 }); await until(() => other.river.peek("shop").value === "4 boats", "again");
  river.own("shop", { open(ask, t) { t.tell("5 boats", { for: 60_000 }); } }); await until(() => other.river.peek("shop").why === "It is not told to others any more", "it is private now"); assert.ok(!JSON.stringify(await inside()).includes("5 boats"));
  await other.bed.close(); other.river.close();
  // Void begins anew, and what it told is private since: it knows from the bucket what it sent, and takes it back, though nobody looks at that name.
  {
    const state = path.join(root, "again"), first = mk("", { state, look: 50 }); let everybody = true, sure = false; own.add("yard");
    const yard = { get everybody() { return everybody; }, open(ask, t) { t.tell("9 boats", { for: 3_000_000 }); } };
    first.river.own("yard", yard); first.river.hold("yard/a"); await until(async () => (await inside())["yard/a"]?.value === "9 boats", "it is told"); await first.bed.close(); first.river.close();
    await put("yard.b", { value: "of another Void", for: 60_000, by: "somebody" });
    const second = mk("", { state, look: 50, settled: () => sure }); second.river.own("yard", yard); await Bun.sleep(300);
    assert.equal((await inside())["yard/a"].value, "9 boats", "what is still for everybody stays");
    everybody = false; await Bun.sleep(300); assert.equal((await inside())["yard/a"].value, "9 boats", "as long as Void does not know its own springs yet, it takes nothing back");
    sure = true; await until(async () => (await inside())["yard/a"].lost === "It is not told to others any more", "it is taken back");
    assert.equal((await inside())["yard/b"].value, "of another Void", "and only what it sent itself"); await second.bed.close(); second.river.close();
  }
  // Two Voids tell one name, and the second did it last. What the first does with its own afterwards takes nothing of the other's away.
  {
    const one = mk("", { look: 50 }), two = mk("", { look: 50 }), at = {}, now = async () => (await inside())["pier/a"]; own.add("pier"); let everybody = true;
    one.river.own("pier", { get everybody() { return everybody; }, open(ask, t) { at.one = t; } }); two.river.own("pier", { everybody: true, open(ask, t) { at.two = t; } });
    for (const x of [one, two]) x.river.hold("pier/a");
    at.one.tell("one", { for: 600_000 }); await until(async () => (await now())?.value === "one", "the first"); at.two.tell("two", { for: 600_000 }); await until(async () => (await now())?.value === "two", "the second"); await Bun.sleep(100);
    everybody = false; one.bed.send("pier/a"); await Bun.sleep(300); assert.equal((await now()).value, "two", "what the first makes private, the second still tells");
    everybody = true; at.one.lost("It broke here"); await Bun.sleep(300); assert.equal((await now()).value, "two", "what the first loses, the second still knows");
    // Told again by the first, it is the first's again, to take back as well.
    at.one.tell("one again", { for: 600_000 }); await until(async () => (await now()).value === "one again", "the first again"); everybody = false; await until(async () => (await now()).lost === "It is not told to others any more", "its own it takes back");
    at.two.tell("two again", { for: 600_000 }); await until(async () => (await now()).value === "two again", "and the second goes on"); await Bun.sleep(300); assert.equal((await now()).value, "two again");
    for (const x of [one, two]) { await x.bed.close(); x.river.close(); }
  }
  // A first part that is read here, also by a spring that is off, belongs to nobody there; what came before it did is not taken either.
  own.add("off"); await put("off.x", { value: "a stranger", for: 60_000 }); river.hold("off/x"); await put("later", { value: "a stranger", for: 60_000 }); river.hold("later"); await until(() => river.peek("later").known, "nobody here reads it yet");
  own.add("later"); river.again((first) => first === "later"); assert.deepEqual([river.peek("off/x").why, river.peek("later").why], ["Nothing here reads “off”", "Nothing here reads “later”"]);
  // This computer slept: how old it all is only the server can say, and until it did nothing is known.
  await put("lamp.kitchen", { value: "before", for: 3_000_000 }); await until(() => lamp().value === "before", "before");
  const clockOfTheDay = Date.now; server.kill("SIGSTOP"); Date.now = () => clockOfTheDay() + 8 * 3600_000;
  try { river.again((first) => first === "lamp"); assert.deepEqual([lamp().known, lamp().why], [false, "The server of the river does not answer"]); } finally { Date.now = clockOfTheDay; server.kill("SIGCONT"); }
  await until(() => lamp().value === "before", "the server said how old it is", 15_000);
  // What counts for good here counts elsewhere only as long as this Void goes on saying so.
  const says = mk("", { longest: 400 }), hears = mk(""), steady = () => hears.river.peek("steady");
  says.river.own("steady", { everybody: true, open(ask, t) { t.tell("still", { for: Infinity }); } }); says.river.hold("steady"); hears.river.hold("steady");
  await until(() => steady().value === "still", "it goes out");
  for (const end = Date.now() + 1200; Date.now() < end; await Bun.sleep(20)) assert.equal(steady().value, "still", "told again in time");
  assert.ok(hears.river.left("steady") <= 400); await says.bed.close(); await until(() => !steady().known, "who told it is gone", 2000);
  says.river.close(); await hears.bed.close(); hears.river.close();
  assert.deepEqual(bed.how(), { here: true, signed: false, bucket: "void-river" });

  // The server stops: at once nothing that came by it is known, what is read here goes on. It comes back, with what it kept, as old as it is.
  await put("lamp.kitchen", { value: "kept", for: 600_000 }); await put("lamp.hall", { value: "short", for: 1500 }); await until(() => lamp().value === "kept", "kept");
  const at = lamp().at;
  await stop();
  await until(() => lamp().why === "The server of the river does not answer", "a dead server is seen");
  assert.ok(lamp().at, "and since when"); assert.equal(river.peek("open").value, "for all");
  await Bun.sleep(1500); await begin();
  await until(() => lamp().value === "kept", "it comes back");
  assert.ok(Math.abs(lamp().at - at) < 300, "it was read when it was read, and not when the server came back");
  river.hold("lamp/hall"); assert.equal(river.peek("lamp/hall").known, false, "what grew too old meanwhile does not come back");
  // All it kept is lost: then nothing is known either.
  await stop(); fs.rmSync(path.join(root, "js"), { recursive: true }); await begin();
  await until(() => lamp().why === "Nobody has put it into the river", "an empty server");
  await bed.close(); river.close(); await stop();

  // A sign-in does not say who may read there: what is private stays here all the same. A wrong key gets nowhere.
  await begin("--auth", "a-key");
  const right = mk("a-key"), wrong = mk("not-it");
  for (const [name, everybody] of [["open", true], ["closed", false]]) { right.river.own(name, { everybody, open(ask, t) { t.tell("mine", { for: 60_000 }); } }); right.river.hold(name); }
  wrong.river.hold("lamp/kitchen");
  await until(async () => (await inside({ token: "a-key" }).catch(() => ({}))).open?.value === "mine", "what is for everybody goes out"); await Bun.sleep(100);
  right.bed.send("closed"); await Bun.sleep(100);
  assert.deepEqual(Object.keys(await inside({ token: "a-key" })), ["open"], "a private value goes nowhere");
  // It was for everybody, and is private from now on.
  right.river.own("open", { open(ask, t) { t.tell("now private", { for: 60_000 }); } }); await Bun.sleep(100);
  assert.deepEqual(await inside({ token: "a-key" }), { open: { lost: "It is not told to others any more" } });
  assert.deepEqual([right.bed.how().signed, wrong.bed.how().here, wrong.river.peek("lamp/kitchen").known], [true, false, false]);
  for (const x of [right, wrong]) { await x.bed.close(); x.river.close(); }
  await stop(); fs.rmSync(path.join(root, "js"), { recursive: true });

  // A program that may write only the names under its own first part cannot speak for another.
  const conf = path.join(root, "rights.conf");
  fs.writeFileSync(conf, `no_auth_user: void
authorization { users: [
  { user: void, password: v }
  { user: akasha, password: a, permissions: { publish: ["$KV.void-river.akasha.>"], subscribe: ["_INBOX.>"] } }
] }`);
  await begin("-c", conf);
  const all = mk(""); for (const n of ["akasha/people/online", "lamp/kitchen", "akashas/x"]) all.river.hold(n);
  await until(() => all.bed.how().here, "the line");
  const nc = await connect({ servers: url, user: "akasha", pass: "a" }), tell = (name, value) => nc.request(`$KV.void-river.${keyOf(name)}`, JSON.stringify({ value, for: 60_000 }), { timeout: 500 }).then((a) => !a.json().error, () => false);
  assert.deepEqual([await tell("lamp/kitchen", "faked"), await tell("akashas/x", "faked"), await tell("akasha/people/online", 12)], [false, false, true], "its own names, and no others");
  await until(() => all.river.peek("akasha/people/online").value === 12, "its own name is known");
  assert.deepEqual([Object.keys(await inside()), all.river.peek("lamp/kitchen").known], [["akasha/people/online"], false]);
  await nc.close(); await all.bed.close(); all.river.close();
  console.log("nats-bed.test.mjs: passed");
} finally { server?.kill("SIGKILL"); fs.rmSync(root, { recursive: true, force: true }); }
process.exit(0);
