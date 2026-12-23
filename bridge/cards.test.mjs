/** Cards that appear by themselves: the pure rule, and the bridge making the canvas so with a made-up crew. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWorld } from "../web/app/checks/world.mjs";
import { cards } from "../plugins/work-board/cards.mjs";
import { createCanvas } from "./canvas.mjs";
import { createPluginHost } from "./plugins.mjs";
import { createThings } from "./things.mjs";

const T0 = Date.parse("2026-01-05T10:00:00Z"), iso = (ms) => new Date(ms).toISOString(), MIN = 60_000, LEAVES_AFTER = 10 * MIN;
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
  assert.equal(ask([task("d", { title: "D", state: "done", done_at: iso(T0) })], [], { now: T0 + LEAVES_AFTER - 1 }).length, 0);
  assert.deepEqual(ask([task("d", { title: "D", state: "done", done_at: iso(T0) })], [], { now: T0 + LEAVES_AFTER }), [{ id: "d", show: false }]);
}

// ---- The bridge makes it so ----
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-cards-test-"));
try {
  const world = createWorld(), crew = [], theirs = [];
  let clock = T0;
  const boot = async () => {
    let things = null;
    const canvas = createCanvas({ stateDir: dir, now: () => iso(clock), hidden: (id) => things.hidden(id), onEvent: (_, others) => others && theirs.push(others) });
    things = createThings({ kernelUrl: "http://world", fetch: world, canvas, onEvent: (_, others) => others && theirs.push(others) });
    const host = await createPluginHost({ pluginsDir: path.resolve(import.meta.dir, "..", "plugins"), stateDir: dir });
    await host.bring({ things, crew: { list: async () => structuredClone(crew), copilot: async () => null, async *past() {} }, now: () => clock });
    const pass = async () => { await host.refresh(); await host.refresh(); };
    return { things, canvas, pass };
  };
  let void1 = await boot();
  const at = (id) => void1.canvas.showing(id);
  const data = (id) => void1.things.get(id)?.data;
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

  // It ends: the card says so, and leaves ten minutes later. One that failed stays.
  clock = T0 + 2 * MIN;
  Object.assign(crew[1], done(clock, "The cause is a lost update. Details follow."));
  Object.assign(crew[2], { state: "failed", ended_at: iso(clock), report: "I could not reach it." });
  await void1.pass();
  assert.deepEqual([data("agent-a1").state, data("agent-a1").note], ["done", "The cause is a lost update."]);
  assert.deepEqual([data("agent-a2").state, data("agent-a2").note], ["waiting", "It stopped before it was done. I could not reach it."]);
  clock += LEAVES_AFTER - 1;
  await void1.pass();
  assert.ok(at("agent-a1"));
  clock += 1;
  await void1.pass();
  assert.deepEqual([at("agent-a1"), data("agent-a1"), Boolean(at("agent-a2"))], [null, undefined, true]);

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
  clock += LEAVES_AFTER;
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
  const spot = at("agent-a4");
  await void1.things.tool("thing_put", { id: "w2", kind: "task", data: { title: "Written later", state: "now", agent: "a4" } }, "copilot");
  await void1.pass();
  assert.deepEqual([at("agent-a4"), void1.things.get("agent-a4"), at("w2").x, at("w2").y], [null, null, spot.x, spot.y]);

  // One written with a place of its own stays there.
  crew.push(agent("a5", "Fifth", { started_at: iso(clock) }));
  await void1.pass();
  await void1.things.tool("thing_put", { id: "w3", kind: "task", data: { title: "Its own place", state: "now", agent: "a5" }, place: { x: 3000, y: 2000, w: 400 } }, "copilot");
  await void1.pass();
  assert.deepEqual([void1.things.get("agent-a5"), at("w3").x, at("w3").y], [null, 3000, 2000]);

  // A written task that is done: its card leaves after ten minutes, the record stays. Not done any more: it is back.
  Object.assign(crew.find((a) => a.id === "a4"), done(clock, "Done."));
  await void1.things.tool("thing_put", { id: "w2", data: { state: "done", done_at: iso(clock) } }, "copilot");
  clock += LEAVES_AFTER - 1;
  await void1.pass();
  assert.ok(at("w2"));
  clock += 1;
  await void1.pass();
  assert.deepEqual([at("w2"), data("w2").state], [null, "done"]);
  await void1.things.tool("thing_put", { id: "w2", data: { state: "now", done_at: null } }, "copilot");
  await void1.pass();
  assert.ok(at("w2"));

  // The person chose that finished cards stay for longer.
  await void1.things.tool("thing_put", { id: "settings", data: { finished_card_minutes: 30 } }, "copilot");
  await void1.things.tool("thing_put", { id: "w2", data: { state: "done", done_at: iso(clock) } }, "copilot");
  clock += 30 * MIN - 1;
  await void1.pass();
  assert.ok(at("w2"));
  clock += 1;
  await void1.pass();
  assert.equal(at("w2"), null);

  console.log("ALL CARD TESTS PASSED");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
