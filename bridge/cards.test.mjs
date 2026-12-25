/** Cards that appear by themselves: the pure rule, and the bridge making the canvas so with a made-up crew. */
import { areaOf, QUEUE } from "../web/app/src/queue.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWorld } from "../web/app/checks/world.mjs";
import { cards as rule } from "../plugins/work-board/cards.mjs";
import { createCanvas } from "./canvas.mjs";
import { createPluginHost } from "./plugins.mjs";
import { createProofs } from "./proofs.mjs";
import { createThings } from "./things.mjs";

const cards = (given) => rule(given).slice(0, -1), lineOf = (given) => rule(given).at(-1).line; // the queue is the last word

const T0 = Date.parse("2026-01-05T10:00:00Z"), iso = (ms) => new Date(ms).toISOString(), MIN = 60_000;
const agent = (id, title, more) => ({ id, title, state: "working", started_at: iso(T0), ended_at: null, last_at: iso(T0), report: null, recent: [], ...more });
const done = (at, report) => ({ state: "done", ended_at: iso(at), report });

// ---- The rule by itself ----
{
  const task = (id, data, more) => ({ id, data, updated_at_ms: T0, card: { id, x: 1, y: 2, since: iso(T0) }, dropped: null, ...more });
  const ask = (things, agents, more) => cards({ things: () => things, agents, now: T0 + MIN, since: T0, ...more });
  assert.deepEqual(ask([], [agent("a1", "Look")]).map((w) => [w.id, w.show, w.data.state, w.data.auto]), [["agent-a1", true, "now", true]]);
  assert.deepEqual(ask([], [agent("a1", "Look", done(T0 - 1))]), [], "over before the bridge started");
  assert.equal(ask([], [agent("a1", "Look", done(T0 + 5, "# Report\n\nSummary:\nSee /srv/made/up.js for more.\nThe cause is a lost update. More follows."))])[0].data.note, "The cause is a lost update.");
  assert.deepEqual(ask([task("mine", { title: "Mine", state: "now", agent: "Look" })], [agent("a1", "Look")]), [], "a written task that names it is the card");
  assert.equal(ask([task("old", { title: "Old", state: "done", agent: "Look", done_at: iso(T0 - MIN) }, { card: null })], [agent("a1", "Look")])[0].id, "agent-a1", "an earlier finished task of the same name is not it");
  assert.deepEqual(ask([], [agent("a1", "Look")], { shown: () => true }), [], "a board that shows the tasks already lists it");
  assert.equal(ask([task("d", { title: "D", state: "done", done_at: iso(T0) })], [], { now: T0 + 90 * MIN }).length, 0, "a report waits, however long");
  assert.deepEqual(ask([task("d", { title: "D", state: "done", done_at: iso(T0), verdicts: [{ happy: true, at: iso(T0 + 1) }] })], []), [{ id: "d", show: false }], "and goes once it was read");
  assert.deepEqual(ask([task("d", { title: "D", agent: "Look", results: [{ text: "r", state: "checked", checked_at: iso(T0 + 9) }] })], [agent("a1", "Look", { ...done(T0 + 8 * MIN, "x"), cost_usd: 1.5 })])[0].data, { spent: { ms: 8 * MIN, cost_usd: 1.5 } }, "what it took is written down");
  const own = (now) => ask([task("agent-a1", { title: "Look", state: "done", auto: true, agent: "a1", done_at: iso(T0) })], [agent("a1", "Look", done(T0, "Good."))], { now })[0];
  assert.deepEqual([own(T0 + 10 * MIN - 1).show, own(T0 + 10 * MIN)], [true, { id: "agent-a1", remove: true }], "nobody promised anything for an automatic card: it leaves by itself");
  assert.deepEqual(lineOf({ things: () => [task("w", { title: "W", state: "now", results: [{ text: "r", state: "open" }, { text: "q", state: "open" }] }), task("gone", { title: "G", state: "done", done_at: iso(T0), verdicts: [{ happy: true, at: iso(T0) }] })], agents: [agent("a1", "Look"), agent("a2", "End", done(T0 + 5, "Good."))], now: T0 + MIN, since: T0 }), ["w", "agent-a1", "agent-a2"]);
}

// ---- The bridge makes it so ----
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-cards-test-"));
try {
  const world = createWorld(), crew = [], theirs = [], told = [], dead = new Set();
  let clock = T0;
  const boot = async () => {
    let things = null;
    const canvas = createCanvas({ stateDir: dir, now: () => iso(clock), hidden: (id) => things.hidden(id), onEvent: (_, others) => others && theirs.push(others) });
    const proofs = createProofs({ dir: path.join(dir, "proofs"), fetch: async (url) => new Response("", { status: dead.has(url) ? 404 : 200 }) });
    things = createThings({ kernelUrl: "http://world", fetch: world, canvas, proofs, onEvent: (_, others) => others && theirs.push(others), onAnswer: (_, { text }, thing) => { told.push([thing.id, text]); return { ok: true }; } });
    const host = await createPluginHost({ pluginsDir: path.resolve(import.meta.dir, "..", "plugins"), stateDir: dir });
    await host.bring({ things, crew: { list: async () => structuredClone(crew), copilot: async () => null, async *past() {} }, now: () => clock });
    const pass = async () => { await host.refresh(); await host.refresh(); };
    return { things, canvas, pass };
  };
  let void1 = await boot();
  const at = (id) => void1.canvas.showing(id);
  const data = (id) => void1.things.get(id)?.data;
  const line = () => void1.canvas.list().filter((c) => c.queue !== undefined).sort((a, b) => a.queue - b.queue).map((c) => c.spec.elements[c.spec.root].props.id);
  const onCanvas = () => void1.canvas.list().map((c) => c.spec.elements[c.spec.root].props.id).sort();
  const person = (id) => void1.canvas.handleHttp(new Request("http://v/api/canvas/remove", { method: "POST", body: JSON.stringify({ id: at(id).id }) }), new URL("http://v/api/canvas/remove"), { human: { role: "owner" } });

  // Over before the bridge started: nothing. Started: a card, and each near the others, on none.
  crew.push(agent("gone", "Earlier work", done(T0 - 5 * MIN, "Old.")));
  await void1.pass();
  assert.deepEqual(onCanvas(), []);
  void1.canvas.apply('{"op":"add","path":"/root","value":"n"}\n{"op":"add","path":"/elements/n","value":{"type":"Text","props":{"text":"kept"},"children":[]}}');
  const note = () => void1.canvas.list().find((c) => c.id === "n");
  const before = { ...note() };
  const taken = () => void1.canvas.list();
  crew.push(agent("a1", "Find the cause"), agent("a2", "Mend it"));
  await void1.pass();
  assert.deepEqual([at("agent-a1") !== null, at("agent-a2") !== null, data("agent-a1").title, data("agent-a1").state], [true, true, "Find the cause", "now"]);
  for (const a of taken()) for (const b of taken()) {
    const h = (c) => c.h ?? 220;
    assert.ok(a.id === b.id || a.x + (a.w ?? 420) <= b.x || b.x + (b.w ?? 420) <= a.x || a.y + h(a) <= b.y || b.y + h(b) <= a.y, `${a.id} lies on ${b.id}`);
  }
  assert.deepEqual([note().x, note().y], [before.x, before.y], "nothing that was there moved");
  assert.equal(void1.things.kind("task").face, undefined, "the page draws it");
  assert.equal(void1.things.isPrivate("task"), true);

  // A guest gets nothing of it, by any event or read.
  const guest = async (route, handler) => (await handler(new Request(`http://v${route}`), new URL(`http://v${route}`), { human: { role: "guest" } })).json();
  assert.equal(JSON.stringify([theirs, await guest("/api/things", void1.things.handleHttp), await guest("/api/canvas", void1.canvas.handleHttp)]).match(/Find the cause|Mend it|agent-a/), null);

  // Restart: none twice, none lost.
  const places = () => JSON.stringify(void1.canvas.list().map((c) => [c.id, c.x, c.y]).sort());
  const had = places();
  void1 = await boot();
  await void1.pass();
  assert.equal(places(), had);

  const PAGE = "https://made.example/there", prove = (id, url = PAGE, label = "See it") => void1.things.tool("proof", { id, label, url }, "copilot");
  const press = (id, args = { happy: true }, more) => void1.things.act({ id, name: "verdict", args, ...more }, { role: "owner" });
  // It ends: the card says so, asks nothing, and leaves by itself after ten minutes. One that failed stays.
  clock = T0 + 2 * MIN;
  Object.assign(crew[1], done(clock, "The cause is a lost update. Details follow."));
  Object.assign(crew[2], { state: "failed", ended_at: iso(clock), report: "I could not reach it." });
  await void1.pass();
  assert.deepEqual([data("agent-a1").state, data("agent-a1").note], ["done", "The cause is a lost update."]);
  assert.deepEqual([data("agent-a2").state, data("agent-a2").note], ["waiting", "It stopped before it was done. I could not reach it."]);
  assert.deepEqual(line(), ["agent-a1", "agent-a2"]);
  for (const id of ["agent-a1", "agent-a2"]) assert.equal((await press(id)).error, "not_now", "nobody is asked about it");
  clock += 10 * MIN - 1;
  await void1.pass();
  assert.ok(at("agent-a1"));
  clock += 1;
  await void1.pass();
  assert.deepEqual([at("agent-a1"), void1.things.get("agent-a1"), Boolean(at("agent-a2"))], [null, null, true]);
  void1 = await boot();
  await void1.pass();
  assert.equal(at("agent-a1"), null, "nor is it back after a restart");

  // Resumed: it has its card again.
  Object.assign(crew[1], { state: "working", ended_at: null, report: null });
  await void1.pass();
  assert.deepEqual([Boolean(at("agent-a1")), data("agent-a1").state, data("agent-a1").note], [true, "now", undefined]);

  // Removed by the person, and by the copilot: not back, also after a restart and a resume.
  await person("agent-a1");
  await void1.things.tool("thing_remove", { id: "agent-a2" }, "copilot");
  await void1.pass();
  void1 = await boot();
  await void1.pass();
  assert.deepEqual([at("agent-a1"), at("agent-a2")], [null, null]);
  Object.assign(crew[1], done(clock, "Done."));
  await void1.pass();
  Object.assign(crew[1], { state: "working", ended_at: null });
  await void1.pass();
  assert.equal(at("agent-a1"), null);

  // A task the copilot wrote before the agent started is its card.
  await void1.things.tool("thing_put", { id: "w1", kind: "task", data: { title: "Written first", state: "now", agent: "Third" } }, "copilot");
  crew.push(agent("a3", "Third", { started_at: iso(clock) }));
  await void1.pass();
  assert.deepEqual([Boolean(at("w1")), void1.things.get("agent-a3")], [true, null]);

  // One written later takes the place of the automatic one.
  crew.push(agent("a4", "Fourth", { started_at: iso(clock) }));
  await void1.pass();
  const move = (id, to) => void1.canvas.handleHttp(new Request("http://v/api/canvas/move", { method: "POST", body: JSON.stringify({ id: at(id).id, ...to }) }), new URL("http://v/api/canvas/move"), { human: { role: "owner" } });
  await move("agent-a4", { x: 3000, y: 2000 });
  const spot = at("agent-a4");
  await void1.things.tool("thing_put", { id: "w2", kind: "task", data: { title: "Written later", state: "now", agent: "a4" } }, "copilot");
  await void1.pass();
  assert.deepEqual([at("agent-a4"), void1.things.get("agent-a4"), at("w2").x, at("w2").y], [null, null, 3000, 2000], "also where the person put it");
  assert.equal(spot.loose, true);

  // A place that its writer gives does not take a task out of the queue: only somebody who moves its card does.
  crew.push(agent("a5", "Fifth", { started_at: iso(clock) }));
  await void1.pass();
  await void1.things.tool("thing_put", { id: "w3", kind: "task", data: { title: "A place was given", state: "now", agent: "a5" }, place: { x: 4200, y: 2000, w: 400 } }, "copilot");
  await void1.pass();
  assert.deepEqual([void1.things.get("agent-a5"), line().includes("w3"), at("w3").x === 4200], [null, true, false], "a place given by its writer keeps no task out of the queue");
  await move("w3", { x: 4200, y: 2000 });
  await void1.pass();
  assert.deepEqual([at("w3").x, at("w3").y, line().includes("w3")], [4200, 2000, false], "where the person put it, it stays");
  await void1.things.tool("thing_put", { id: "w3", data: { note: "On it" } }, "copilot");
  await void1.pass();
  assert.deepEqual([at("w3").x, line().includes("w3")], [4200, false]);
  await move("w3", { back: true });
  await void1.pass();
  assert.equal(line().includes("w3"), true, "until somebody brings it in");

  // A written task that is done waits for the answer; the record stays. Not done any more: it is back.
  Object.assign(crew.find((a) => a.id === "a4"), done(clock, "Done."));
  await void1.things.tool("thing_put", { id: "w2", data: { state: "done", done_at: iso(clock), report: "It is all there." } }, "copilot");
  assert.equal((await press("w2")).error, "not_now", "without a proof it is not presented as finished");
  assert.equal((await prove("w2")).ok, true);
  clock += 90 * MIN;
  await void1.pass();
  assert.ok(at("w2"));
  assert.equal((await press("w2")).ok, true);
  await void1.pass();
  assert.deepEqual([at("w2"), data("w2").state, data("w2").report], [null, "done", "It is all there."]);
  await void1.things.tool("thing_put", { id: "w2", data: { state: "now", done_at: null } }, "copilot");
  await void1.pass();
  assert.ok(at("w2"));

  // ---- The queue: order, places, taken out, put back, and a restart in the middle ----
  const cardOf = (id) => void1.canvas.list().find((c) => c.id === at(id).id);
  function apart() {
    const all = void1.canvas.list();
    for (const a of all) for (const b of all) assert.ok(a.id === b.id || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} lies on ${b.id}`);
  }
  const left = (n, of) => Array.from({ length: of }, (_, i) => ({ text: `${i}`, state: i < of - n ? "checked" : "open" }));
  const put = async (id, more) => { await void1.things.tool("thing_put", { id, kind: "task", data: { title: id, state: "now", ...more } }, "copilot"); clock += MIN; await void1.pass(); };
  await put("three", { results: left(3, 4) });
  await put("one", { results: left(1, 4) });
  await put("two", { results: left(2, 4) });
  const ours = () => line().filter((id) => ["one", "two", "three"].includes(id));
  assert.deepEqual(ours(), ["one", "two", "three"]);
  apart();
  const heard = JSON.stringify(void1.canvas.list());
  clock += 600 * MIN;
  await void1.pass();
  assert.equal(JSON.stringify(void1.canvas.list()), heard, "the clock alone moves nothing");
  await put("three", { important: true });
  assert.deepEqual(ours(), ["one", "three", "two"]);
  await void1.things.tool("result", { id: "two", n: 3, state: "shown" }, "copilot");
  await void1.pass();
  assert.deepEqual(ours(), ["one", "two", "three"]);

  const post = async (what, body) => (await void1.canvas.handleHttp(new Request(`http://v/api/canvas/${what}`, { method: "POST", body: JSON.stringify(body) }), new URL(`http://v/api/canvas/${what}`), { human: { role: "owner" } })).json();
  let seed = 3;
  for (let i = 0; i < 60; i++) { // pages say how tall the cards came out, again and again
    const ids = line(), id = ids[(seed = (seed * 16807) % 2147483647) % ids.length];
    await post("measure", { id: at(id).id, h: 40 + (seed % 700) });
    apart();
  }
  assert.deepEqual([note().x, note().y], [before.x, before.y], "what is no work stays, and is not covered");
  void1.canvas.apply('{"op":"add","path":"/root","value":"late"}\n{"op":"add","path":"/elements/late","value":{"type":"Text","props":{"text":"new"},"children":[]}}');
  apart();
  const first = cardOf(line()[0]);
  void1.canvas.tool("canvas_move", { id: "late", x: first.x + 700, y: first.y + 60 });
  apart(); // put into the middle of the queue, it goes around

  await post("move", { id: at("two").id, x: 5000, y: 5000 });
  assert.deepEqual([ours(), at("two").x, at("two").y], [["one", "three"], 5000, 5000], "dragged away it stays where it was put");
  await put("two", { results: left(2, 4) });
  void1 = await boot(); // the bridge starts again in the middle
  const middle = JSON.stringify(void1.canvas.list());
  await void1.pass();
  assert.equal(JSON.stringify(void1.canvas.list()), middle, "nothing moves because of a restart");
  assert.deepEqual([ours(), at("two").x], [["one", "three"], 5000]);
  await post("move", { id: at("two").id, back: true });
  await void1.pass();
  assert.deepEqual([ours(), at("two").loose], [["one", "three", "two"], undefined], "and back it finds its place");
  apart();
  const three = cardOf("three"), stood = [three.x, three.y];
  await post("move", { id: three.id, x: three.x + 12, y: three.y - 9 });
  assert.deepEqual([cardOf("three").x, cardOf("three").y, at("three").loose], [...stood, undefined], "put down among the others it goes back");

  // Only the page's own button, never a face, and nobody else.
  await void1.things.tool("thing_put", { id: "one", data: { results: left(0, 4) }, face: 'export default function Face() { return null; }' }, "copilot");
  await prove("one");
  assert.equal((await press("one", undefined, { from: "one" })).error, "not_for_this_face");
  const guestAct = await void1.things.handleHttp(new Request("http://v/api/things/act", { method: "POST", body: JSON.stringify({ id: "one", name: "verdict", args: { happy: true } }) }), new URL("http://v/api/things/act"), { human: { role: "guest" } });
  assert.equal(guestAct.status, 404);
  assert.equal((await press("one")).ok, true);
  await void1.pass();
  assert.deepEqual([at("one"), ours()], [null, ["three", "two"]]);

  // ---- Not happy: it is open again, with what is missing, and whoever works on it hears it ----
  await put("two", { results: left(0, 2), report: "Both are there." });
  await prove("two");
  await void1.pass();
  assert.equal(line()[0], "two");
  for (const words of [undefined, "  ", "x".repeat(401)]) assert.equal((await press("two", { happy: false, words })).error, "bad_words");
  assert.equal((await press("two", { happy: "yes" })).error, "bad_words");
  assert.deepEqual([data("two").verdicts, told.length], [undefined, 0]);
  assert.equal((await press("two", { happy: false, words: " It is not blue " })).ok, true);
  await void1.pass();
  assert.ok(at("two"));
  assert.equal(data("two").proof, undefined, "what it showed was not enough");
  assert.deepEqual([data("two").state, data("two").problem, data("two").report, data("two").results.map((r) => r.state)], ["now", "It is not blue", undefined, ["checked", "checked", "open"]]);
  assert.deepEqual(told, [["two", "Not yet. What is missing: It is not blue"]]);
  assert.equal((await press("two")).error, "not_now", "it is not finished now");
  // Nobody answers for the person: not the copilot, not an agent, not while writing something else.
  assert.equal((await void1.things.act({ id: "two", name: "verdict", args: { happy: true } }, { role: "guest" })).error, "owner_only");
  for (const by of ["copilot", "agent"]) assert.equal((await void1.things.tool("thing_put", { id: "two", data: { note: "x", verdicts: [{ happy: true, at: iso(clock) }] } }, by)).error, "not_yours_to_say");
  assert.equal((await void1.things.tool("thing_put", { id: "new", kind: "task", data: { title: "New", state: "done", verdicts: [] } }, "copilot")).error, "not_yours_to_say");
  assert.equal(data("two").note, undefined);
  await void1.things.tool("result", { id: "two", n: 3, state: "checked" }, "copilot");
  clock = Date.now() + MIN;
  await prove("two");
  assert.equal((await press("two")).ok, true);
  await void1.pass();
  assert.deepEqual([at("two"), data("two").verdicts.map((v) => [v.happy, v.words])], [null, [[false, "It is not blue"], [true, undefined]]], "both answers are kept");
  // However often something is missing, there is one line for it.
  await put("nine", { results: left(0, 7) });
  for (const words of ["a", "b", "c"]) {
    await prove("nine");
    assert.equal((await press("nine", { happy: false, words })).ok, true);
    assert.deepEqual([data("nine").results.length, data("nine").results.at(-1).state], [8, "open"]);
    await void1.things.tool("result", { id: "nine", n: 8, state: "checked" }, "copilot");
  }
  // What the bridge worked out a moment earlier does not go over what the person just said.
  crew.push(agent("a8", "Hang the lamp", { started_at: iso(clock), ...done(clock + 1, "It hangs."), cost_usd: 1.5 }));
  await put("lamp", { state: "done", done_at: iso(clock + 2), agent: "a8" });
  await prove("lamp");
  assert.deepEqual(data("lamp").spent, { ms: 1, cost_usd: 1.5 });
  crew.at(-1).cost_usd = 2;
  const working = void1.pass(), [saidNo] = await Promise.all([press("lamp", { happy: false, words: "It is dark" }), working]);
  await void1.pass();
  assert.deepEqual([saidNo.ok, data("lamp").state, data("lamp").problem], [true, "now", "It is dark"]);
  // ---- A proof: whoever finishes something hears what is wrong with it ----
  const tool = (op, params, by = "copilot") => void1.things.tool(op, params, by);
  await put("seen", { results: left(1, 2) });
  assert.match((await tool("result", { id: "seen", n: 2, state: "checked" })).proof, /^No proof yet/);
  await void1.pass();
  assert.ok((await tool("thing_get", { id: "work" })).live.stale.some((s) => s.id === "seen" && /no proof/.test(s.why)));
  assert.equal((await prove("seen")).ok, true);
  assert.equal((await tool("thing_put", { id: "seen", data: { note: "x" } })).proof, undefined);
  dead.add(PAGE);
  assert.match((await tool("thing_put", { id: "seen", data: { note: "y" } })).proof, /"See it" does not answer/);
  const asked = async (id, role = "owner") => (await void1.things.handleHttp(new Request("http://v/"), new URL(`http://v/api/things/proof?id=${id}`), { human: { role } })).json();
  assert.deepEqual((await asked("seen")).urls, [], "a dead page is not shown");
  dead.clear();
  assert.deepEqual([(await asked("seen")).urls, (await asked("seen", "guest")).urls, (await asked("nothing")).urls], [[PAGE], [], []]);
  assert.equal((await tool("thing_put", { id: "seen", data: { proof: [{ label: "x", image: "../../x" }] } })).error, "proof_by_op");
  assert.equal((await tool("proof", { id: "seen", label: "See it", url: PAGE }, null)).error, "not_your_copilot");
  for (const label of ["", "x".repeat(61), 7]) assert.equal((await prove("seen", PAGE, label)).error, "bad_label");
  assert.deepEqual([(await prove("seen", `${PAGE}/2`)).proof, (await prove("seen", PAGE, "b")).ok, (await prove("seen", PAGE, "c")).ok, (await prove("seen", PAGE, "d")).error], [[{ label: "See it", url: `${PAGE}/2` }], true, true, "enough"]);
  assert.equal((await tool("proof", { id: "charts-none", label: "x", url: PAGE })).error, "not_found");

  // Nothing happened: nothing is written, though the world gives names back in an order of its own.
  await void1.things.tool("result", { id: "lamp", n: 1, state: "checked" }, "copilot");
  await void1.pass();
  const { version } = void1.things.get("lamp");
  assert.deepEqual(data("lamp").spent, { ms: 1, cost_usd: 2 });
  await void1.pass();
  assert.equal(void1.things.get("lamp").version, version);

  // ---- While the board shows all tasks, a new one still gets its card, in its place in the queue ----
  await void1.things.tool("thing_put", { id: "work", place: { x: -3000, y: 0, w: 1050 } }, "copilot");
  await void1.pass();
  assert.ok(at("work"), "the board stands");
  const fresh = await void1.things.tool("thing_put", { id: "fresh", kind: "task", data: { title: "Fresh", state: "you", project: "Other" } }, "copilot");
  assert.ok(fresh.card, `a new task gets a card at once, though the board shows it: ${fresh.note}`);
  await void1.pass();
  assert.equal(line().indexOf("fresh"), line().findIndex((id) => data(id).state === "you"), "in the queue, among what waits for the person");
  // One that came into the world another way.
  await void1.things.put({ id: "other-way", kind: "task", data: { title: "Another way", state: "now" } }, "copilot");
  await void1.pass();
  assert.ok(line().includes("other-way"), "a task that nobody made a card for gets one");
  await person("other-way");
  await void1.pass();
  assert.equal(at("other-way"), null, "and one the person took away stays away");
  await void1.things.put({ id: "long-over", kind: "task", data: { title: "Long over", state: "done", done_at: iso(T0) } }, "copilot");
  await void1.pass();
  assert.equal(at("long-over"), null, "one that was finished without proof and never had a card gets none now");
  await void1.things.tool("thing_remove", { id: "work" }, "copilot");

  // ---- The first queue on a canvas that has charts already: right of them, and none of it on them ----
  fs.writeFileSync(path.join(dir, "canvas.json"), JSON.stringify({ cards: [{ id: "charts", x: -960, y: 36, w: 1000, h: 1400, spec: { root: "t", elements: { t: { type: "Text", props: { text: "charts" }, children: [] } } } }] }));
  void1 = await boot();
  await void1.pass();
  for (const id of ["three", "nine", "lamp"]) await put(id, { note: "again" });
  for (const id of line()) await post("measure", { id: at(id).id, h: 700 });
  assert.ok(line().length > 2);
  for (const c of void1.canvas.list().filter((c) => c.queue !== undefined)) assert.ok(c.x >= 40, `${c.id} is at ${c.x}, ${c.y}`);
  apart();

  // ---- A place for each project ----
  {
    const places = () => Object.fromEntries((state().queue?.projects ?? []).map((p) => [p.name, p])), state = () => JSON.parse(fs.readFileSync(path.join(dir, "canvas.json"), "utf8"));
    const inside = (id, name) => { const c = cardOf(id), p = areaOf(places()[name]); return c.x >= p.x && c.x + c.w <= p.x + p.w && c.y >= p.y && c.y < p.y + p.h; };
    const old = state().queue;
    await put("plain", { results: left(1, 3) });
    await put("bread", { project: "Bakery", results: left(2, 3) });
    await put("song", { project: "Choir", agent: "mac/t11s4", results: left(2, 3) });
    await put("oven", { project: "bakery", results: left(1, 3) });
    assert.deepEqual([old.x, old.y], [state().queue.x, state().queue.y], "where the queue was, the places begin");
    assert.deepEqual(Object.keys(places()), ["Other", "Bakery", "Choir"]);
    assert.ok(inside("bread", "Bakery") && inside("oven", "Bakery") && inside("song", "Choir") && inside("plain", "Other"));
    assert.ok(cardOf("oven").y < cardOf("bread").y, "each queue has its own order");
    const before = places();
    await put("song", { project: "Choir", state: "you", results: left(2, 3) });
    assert.deepEqual(places(), before, "no place moves because somebody waits");
    // Something else that names the project stands in its free room, not on the home of its ships.
    await void1.things.tool("thing_put", { id: "sales", kind: "sales", face: "export default function Face() { return null; }", data: { title: "Sales", project: "BAKERY" } }, "copilot");
    assert.ok(inside("sales", "Bakery") && cardOf("sales").x > cardOf("bread").x + cardOf("bread").w && cardOf("sales").y >= places().Bakery.y + QUEUE.name - QUEUE.aside);
    apart();
    // Put down on its queue again a card goes back into it.
    const spot = { ...cardOf("oven") };
    assert.equal((await post("move", { id: spot.id, x: spot.x + 20, y: spot.y + 10 })).card.queue !== undefined, true);
    assert.deepEqual([cardOf("oven").x, cardOf("oven").y], [spot.x, spot.y]);
    // Dragged by its name it goes with all its cards, and stays.
    const from = { ...cardOf("sales") };
    assert.equal((await post("move", { project: "Bakery", x: before.Bakery.x + 300, y: 9000 })).ok, true);
    assert.deepEqual([cardOf("sales").x - from.x, cardOf("bread").x - before.Bakery.x], [300, 300]);
    assert.ok(inside("sales", "Bakery") && inside("bread", "Bakery"));
    await void1.pass();
    void1 = await boot();
    await void1.pass();
    assert.equal(places().Bakery.y, 9000);
    await post("move", { project: "Choir", x: places().Bakery.x + 50, y: 9100 });
    const [c1, c2] = [places().Bakery, places().Choir].map(areaOf);
    assert.ok(c1.x + c1.w <= c2.x || c2.x + c2.w <= c1.x || c1.y + c1.h <= c2.y || c2.y + c2.h <= c1.y, "put down on another it stands beside it");
    apart();
    // Without cards a place is gone. What the projects are called is the owner's.
    await person("song");
    assert.deepEqual(Object.keys(places()).sort(), ["Bakery", "Other"]);
    const asSeen = async (role) => (await void1.canvas.handleHttp(new Request("http://v/api/canvas"), new URL("http://v/api/canvas"), { human: { role } })).json();
    assert.ok((await asSeen("owner")).queue.projects.length === 2 && (await asSeen("guest")).queue.projects === undefined && !JSON.stringify(theirs).includes("Choir"));
    const guest = await void1.canvas.handleHttp(new Request("http://v/api/canvas/move", { method: "POST", body: JSON.stringify({ project: "Bakery", x: 0, y: 0 }) }), new URL("http://v/api/canvas/move"), { human: { role: "guest" } });
    assert.equal(guest.status, 404);
  }

  console.log("ALL CARD TESTS PASSED");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
