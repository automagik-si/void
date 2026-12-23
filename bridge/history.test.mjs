/** What Void remembers of the work: plugins/history, from made-up transcripts to the record of the world. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import plugin, { createKeep } from "../plugins/history/plugin.mjs";
import { createWorld } from "../web/app/checks/world.mjs";
import { createCrew } from "./crew.mjs";
import { createThings } from "./things.mjs";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "void-history-"));
const project = path.join(home, "projects", "-made-up");
let clock = Date.now();
const T0 = clock, stamp = (ms) => new Date(T0 + ms).toISOString();
const usage = { input_tokens: 1000, output_tokens: 1000 };
let reply = 0;
/** A transcript of one agent or session: [ms from now, words, more]. Its file is as old as its last line. */
function transcript(file, lines, meta) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const [at, text, more = {}] of lines) {
    const rec = more.heard ? { type: "user", timestamp: stamp(at), message: { content: text } }
      : { type: "assistant", timestamp: stamp(at), message: { id: `m${++reply}`, model: "claude-opus-5-6", usage, stop_reason: more.end ? "end_turn" : "tool_use", content: [{ type: "text", text }] } };
    fs.appendFileSync(file, `${JSON.stringify(rec)}\n`);
  }
  const last = new Date(T0 + lines.at(-1)[0]);
  fs.utimesSync(file, last, last);
  if (meta) fs.writeFileSync(file.replace(/\.jsonl$/, ".meta.json"), JSON.stringify({ agentType: "builder", ...meta }));
}
const agentFile = (session, id) => path.join(project, session, "subagents", `agent-${id}.jsonl`);

const sessions = [{ id: "old", ended_at: stamp(-30 * HOUR) }, { id: "now", ended_at: null }];
transcript(path.join(project, "old.jsonl"), [[-40 * HOUR, "SECRETWORDS hello", { heard: true }], [-40 * HOUR + 60_000, "SECRETWORDS", { end: true }]]);
transcript(agentFile("old", "a1"), [[-39 * HOUR, "Go.", { heard: true }], [-39 * HOUR + 60_000, "Number: 3 of 9 | Rooms\nSECRETWORDS"], [-39 * HOUR + 30_000, "Written late.", { heard: true }], [-39 * HOUR + 90_000, "SECRETWORDS more."], [-38 * HOUR, "It is all SECRETWORDS now.", { end: true }]], { description: "Paint the rooms", finished: true });
transcript(agentFile("old", "a2"), [[-36 * HOUR, "Go.", { heard: true }], [-35 * HOUR, "SECRETWORDS half way."]], { description: "Cut off" });
transcript(path.join(project, "now.jsonl"), [[-HOUR, "Hello there.", { heard: true }], [-1000, "Fine.", { end: true }]]);
transcript(agentFile("now", "b1"), [[-2000, "Go.", { heard: true }], [-1000, "I begin."]], { description: "Build it" });

const world = createWorld();
const events = async (id) => (await (await world(`http://world/events${id ? `?object=${id}` : ""}`)).json()).events;
const points = async (id) => (await events(id)).filter((e) => e.payload.object).map((e) => e.payload.object.data);

/** Void as it starts: the same world and the same files on disk, everything else forgotten. */
async function start() {
  const things = createThings({ kernelUrl: "http://world", fetch: world });
  const crew = createCrew({ session: () => sessions.at(-1).ended_at ? null : sessions.at(-1).id, sessions: () => sessions, claudeDir: home, now: () => clock });
  things.keepPrivate("run");
  await things.define({ kind: "run", ...plugin.kinds.run });
  const keep = createKeep({ now: () => clock });
  const look = async () => { await things.sync(); await (await keep({ things, crew, agents: await crew.list() }))?.reading; };
  return { things, crew, look };
}

try {
  let v = await start();
  await v.look();

  // ---- The past: a true first point and a true last one, and nothing invented between ----
  let [first, last, ...more] = await points("run-a1");
  assert.deepEqual(more, []);
  assert.deepEqual(first, { title: "Paint the rooms", who: "agent", type: "builder", state: "working", started_at: stamp(-39 * HOUR), active_ms: 0, cost_usd: 0, as_of: stamp(-39 * HOUR) });
  assert.ok(last.cost_usd > 0);
  assert.deepEqual({ ...last, cost_usd: 0 }, {
    title: "Paint the rooms", who: "agent", type: "builder", state: "done", started_at: stamp(-39 * HOUR), ended_at: stamp(-38 * HOUR), as_of: stamp(-38 * HOUR),
    active_ms: 6.5 * 60_000, cost_usd: 0, numbers: { Rooms: "3 of 9" },
  });
  last = (await points("run-a2")).at(-1);
  assert.deepEqual([last.state, last.ended_at], ["failed", stamp(-35 * HOUR)], "who never said that it ended, ended with its last word");
  last = (await points("run-old")).at(-1);
  assert.deepEqual([last.who, last.state, last.started_at, last.ended_at], ["copilot", "done", stamp(-40 * HOUR), stamp(-30 * HOUR)]);
  assert.ok(!JSON.stringify(await events()).includes("SECRETWORDS"), "no words of a conversation");
  assert.ok(v.things.isPrivate("run"));

  // ---- What goes on now ----
  last = (await points("run-b1")).at(-1);
  assert.deepEqual([last.state, last.ended_at, last.as_of], ["working", undefined, undefined]);
  assert.equal((await points("run-now")).at(-1).who, "copilot");

  // ---- What ended more than a day ago is in the record alone, and is never written again ----
  await v.look();
  assert.deepEqual(v.things.list("run").map((t) => t.id).sort(), ["run-b1", "run-now"]);
  let head = (await events()).length;
  await v.look();
  v = await start();
  await v.look();
  await v.look();
  assert.deepEqual((await events()).slice(head).map((e) => [e.kind, e.object_id]).filter(([kind]) => kind !== "ontology.defined"), [], "nothing is written twice, also after a restart");

  // ---- A number is written at once, cost that only moves every five minutes ----
  const of = async () => (await points("run-b1")).length;
  let n = await of();
  transcript(agentFile("now", "b1"), [[100, "On it."]]);
  await v.look();
  assert.equal(await of(), n, "the cost moved, but not five minutes went by");
  clock += 6 * 60_000;
  transcript(agentFile("now", "b1"), [[6 * 60_000, "Still on it."]]);
  await v.look();
  assert.equal(await of(), (n += 1));
  transcript(agentFile("now", "b1"), [[6 * 60_000 + 1, "Number: 4 | Doors"]]);
  await v.look();
  assert.equal(await of(), (n += 1));
  assert.deepEqual((await points("run-b1")).at(-1).numbers, { Doors: "4" });

  // ---- Its task, and how far the results of that are ----
  await v.things.put({ id: "doors", kind: "task", data: { title: "Doors", state: "now", agent: "Build it", results: [{ text: "a", state: "shown" }, { text: "b", state: "open" }] } });
  await v.look();
  last = (await points("run-b1")).at(-1);
  assert.deepEqual([last.task, last.results], ["doors", { ready: 1, of: 2 }]);

  // ---- It ends, and wakes up again: one run goes on ----
  transcript(agentFile("now", "b1"), [[6 * 60_000 + 5, "All done here.", { end: true }]]);
  await v.look();
  last = (await points("run-b1")).at(-1);
  assert.deepEqual([last.state, last.ended_at, last.as_of], ["done", stamp(6 * 60_000 + 5), stamp(6 * 60_000 + 5)]);
  await v.things.remove("run-b1"); // as after a day
  await v.things.put({ id: "doors", kind: "task", data: { ...v.things.get("doors").data, results: [{ text: "a", state: "shown" }, { text: "b", state: "shown" }] } });
  head = (await events()).length;
  v = await start();
  await v.look();
  assert.equal(v.things.get("run-b1"), null, "the crew still lists it, but it is over and in the record");
  clock += 2 * DAY;
  transcript(agentFile("now", "b1"), [[2 * DAY + 7 * 60_000, "One more thing.", { heard: true }]]);
  await v.look();
  const all = await points("run-b1");
  assert.deepEqual([all.at(-1).state, all.at(-1).ended_at, all.at(-1).started_at], ["working", undefined, stamp(-2000)]);
  assert.equal(all.filter((p) => p.cost_usd === 0).length, 1, "it does not begin at nothing again");

  // ---- The copilot's session ends ----
  sessions.at(-1).ended_at = new Date(clock).toISOString();
  await v.look();
  last = (await points("run-now")).at(-1);
  assert.deepEqual([last.state, last.ended_at], ["done", sessions.at(-1).ended_at]);

  // ---- A world that does not answer is asked again, and is not taken for one that knows nothing ----
  const dead = createThings({ kernelUrl: "http://world", fetch: async (address, o) => (String(address).includes("object=") ? new Response("", { status: 500 }) : world(address, o)) });
  await assert.rejects(dead.last("run-a1"));
  console.log("ALL HISTORY TESTS PASSED");
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
