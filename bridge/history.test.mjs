/** What Void remembers of the work: plugins/history, from made-up transcripts to the record of the world. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createKernel } from "./kernel.mjs";
import plugin, { createDays, createKeep } from "../plugins/history/plugin.mjs";
import { createWork } from "../plugins/history/work.mjs";
import { createWorld } from "../web/app/checks/world.mjs";
import { createCrew } from "./crew.mjs";
import { createPluginHost } from "./plugins.mjs";
import { createForget, settingOf } from "./settings.mjs";

/** The owner said Yes to every number: how that comes about is in agreed.test.mjs. */
const agreed = { of: (_, days) => days, waiting: () => null };
import { createThings } from "./things.mjs";

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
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

const world = createWorld(() => clock);
const events = async (id) => (await (await world(`http://world/events${id ? `?object=${id}` : ""}`)).json()).events;
const points = async (id) => (await events(id)).filter((e) => e.payload.object).map((e) => e.payload.object.data);

/** Void as it starts: the same world and the same files on disk, everything else forgotten. */
async function start() {
  const things = createThings({ kernelUrl: "http://world", fetch: world, agreed, now: () => clock });
  const crew = createCrew({ session: () => sessions.at(-1).ended_at ? null : sessions.at(-1).id, sessions: () => sessions, claudeDir: home, setting: things.setting, now: () => clock });
  things.keepPrivate("run");
  await things.define({ kind: "run", ...plugin.kinds.run });
  const keep = createKeep({ now: () => clock });
  const look = async () => { clock += 10_000; await things.sync(); await (await keep({ things, crew, agents: await crew.list() }))?.reading; };
  return { things, crew, look };
}

try {
  let v = await start();
  await v.look();

  // ---- The past: a true first point and a true last one, and nothing invented between ----
  let [first, last, ...more] = await points("run-a1");
  assert.deepEqual(more, []);
  assert.deepEqual(first, { title: "Paint the rooms", who: "agent", type: "builder", project: "Other", state: "working", started_at: stamp(-39 * HOUR), active_ms: 0, cost_usd: 0, as_of: T0 - 39 * HOUR });
  assert.ok(last.cost_usd > 0);
  assert.deepEqual({ ...last, cost_usd: 0 }, {
    title: "Paint the rooms", who: "agent", type: "builder", project: "Other", state: "done", started_at: stamp(-39 * HOUR), ended_at: stamp(-38 * HOUR), as_of: T0 - 38 * HOUR,
    active_ms: 6.5 * 60_000, cost_usd: 0, numbers: { Rooms: "3 of 9" },
  });
  last = (await points("run-a2")).at(-1);
  assert.deepEqual([last.state, last.ended_at], ["failed", stamp(-35 * HOUR)], "who never said that it ended, ended with its last word");
  last = (await points("run-old")).at(-1);
  assert.deepEqual([last.who, last.state, last.started_at, last.ended_at], ["copilot", "done", stamp(-40 * HOUR), stamp(-30 * HOUR)]);
  assert.ok(!JSON.stringify(await events()).includes("SECRETWORDS"), "no words of a conversation");
  assert.ok(v.things.isPrivate("run"));

  const chart = await v.things.tool("history", { kind: "run", until: T0 - 30 * HOUR, fields: ["state"] }, "the copilot");
  assert.deepEqual([chart.points.map((p) => [p.id, p.at - T0]), chart.from], [[["run-old", -40 * HOUR], ["run-a1", -39 * HOUR], ["run-a1", -38 * HOUR], ["run-a2", -36 * HOUR], ["run-a2", -35 * HOUR], ["run-old", -30 * HOUR]], T0 - 40 * HOUR], "in a chart it stands when it was, not when it was written");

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

  // ---- Unless the person chose other times ----
  await v.things.put({ id: "settings", kind: "settings", data: { run_every_minutes: 1, quiet_after_minutes: 2 } });
  clock += 61_000;
  transcript(agentFile("now", "b1"), [[7 * 60_000, "More."]]);
  await v.look();
  assert.equal(await of(), (n += 1));
  clock += 121_000;
  await v.look();
  assert.deepEqual([await of(), (await points("run-b1")).at(-1).state], [(n += 1), "quiet"]);
  await v.things.remove("settings");
  assert.deepEqual(["history_days", "quiet_after_minutes"].map(v.things.setting), [null, 5]);
  assert.deepEqual([0, "7", 7.5, 40_000, 7].map((history_days) => settingOf({ history_days }, "history_days")), [null, null, null, null, 7]);

  // ---- Its task, and how far the results of that are ----
  await v.things.put({ id: "doors", kind: "task", data: { title: "Doors", state: "now", agent: "Build it", results: [{ text: "a", state: "shown" }, { text: "b", state: "open" }] } });
  await v.look();
  last = (await points("run-b1")).at(-1);
  assert.deepEqual([last.task, last.results], ["doors", { ready: 1, of: 2 }]);
  head = (await events()).length;
  await v.look();
  assert.equal((await events()).length, head, "the same again is not written, in whatever order the world gives it back");
  const said = { happy: false, at: stamp(9 * 60_000) };
  await v.things.put({ id: "doors", kind: "task", data: { ...v.things.get("doors").data, verdicts: [{ ...said, words: "SECRETWORDS are missing" }] } });
  await v.look();
  assert.deepEqual((await points("run-b1")).at(-1).verdicts, [said], "that the person was happy or not, and never their words");

  // ---- It ends, and wakes up again: one run goes on ----
  transcript(agentFile("now", "b1"), [[10 * 60_000, "All done here.", { end: true }]]);
  await v.look();
  last = (await points("run-b1")).at(-1);
  assert.deepEqual([last.state, last.ended_at, last.as_of], ["done", stamp(10 * 60_000), T0 + 10 * 60_000]);
  await v.things.remove("run-b1"); // as after a day
  await v.things.put({ id: "doors", kind: "task", data: { ...v.things.get("doors").data, results: [{ text: "a", state: "shown" }, { text: "b", state: "shown" }] } });
  head = (await events()).length;
  v = await start();
  await v.look();
  assert.equal(v.things.get("run-b1"), null, "the crew still lists it, but it is over and in the record");
  clock += 2 * DAY;
  transcript(agentFile("now", "b1"), [[2 * DAY + 11 * 60_000, "One more thing.", { heard: true }]]);
  await v.look();
  const all = await points("run-b1");
  assert.deepEqual([all.at(-1).state, all.at(-1).ended_at, all.at(-1).started_at], ["working", undefined, stamp(-2000)]);
  assert.equal(all.filter((p) => p.cost_usd === 0).length, 1, "it does not begin at nothing again");

  // ---- The copilot's session ends ----
  sessions.at(-1).ended_at = new Date(clock).toISOString();
  await v.look();
  last = (await points("run-now")).at(-1);
  assert.deepEqual([last.state, last.ended_at], ["done", sessions.at(-1).ended_at]);

  // ---- The person wants no more than three days remembered ----
  const forget = createForget({ now: () => clock }), kept = async () => (await events())[0]?.seq;
  await forget(v);
  assert.equal(await kept(), 1, "for ever, when nothing is said");
  const allOf = v.things.list("run").length, before = (await events()).length;
  await v.things.put({ id: "settings", kind: "settings", data: { history_days: 3 } });
  const older = (await v.things.tool("history", { kind: "run" }, "the copilot")).points.filter((p) => p.at < clock - 3 * DAY).map((p) => p.id);
  assert.equal(new Set(older).size, older.length, "a chart shows only how each stood three days ago, whatever was written later");
  await forget(v);
  assert.equal(await kept(), 1, "all of it was written in the last three days");
  clock += 3 * DAY + 1;
  for (const [id, until] of [["visit-old", clock - 3 * DAY - 1], ["visit-late", clock - DAY], ["visit-now", undefined]]) await v.things.put({ id, kind: "visit", data: { name: "Ben", person: "world-ben", share: "x", may: "see", from: 1, ...(until && { until }) } });
  await v.things.put({ id: "late", kind: "task", data: { title: "Late", state: "now" } });
  await forget(v);
  assert.deepEqual(v.things.list("visit").map((t) => t.id).sort(), ["visit-late", "visit-now"], "who was here goes, too");
  assert.deepEqual([await kept(), v.things.list("run").length], [before + 2, allOf], "what is older is gone, and the world stays as it is");
  clock += 3 * DAY + 1;
  await v.things.put({ id: "settings", kind: "settings", data: {} });
  await forget(v);
  assert.equal(await kept(), before + 2, "for ever again");
  // A Void that comes back from a copy: what is over its time is gone before the first answer, also from the world itself, and the younger stays.
  const copied = createWorld(() => clock), then = createThings({ kernelUrl: "http://world", fetch: copied });
  await then.define({ kind: "visit" }); await then.define({ kind: "settings" });
  for (const [id, until] of [["visit-old", clock - 2 * DAY], ["visit-young", clock - DAY / 2]]) await then.put({ id, kind: "visit", data: { name: "Ben", person: "world-ben", share: "x", may: "see", from: until - 1000, until } });
  await then.put({ id: "settings", kind: "settings", data: { history_days: 1 } });
  const inIt = async () => (await (await copied("http://world/world")).json()).objects.filter((t) => t.kind === "visit").map((t) => t.id);
  assert.deepEqual(await inIt(), ["visit-old", "visit-young"], "the copy holds both");
  const back = createThings({ kernelUrl: "http://world", fetch: copied, agreed, first: createForget({ now: () => clock }) });
  assert.ok((await back.load()).ok);
  assert.deepEqual([back.list("visit").map((t) => t.id), await inIt()], [["visit-young"], ["visit-young"]]);
  // Another Void that starts now takes nothing in that is older than what may be remembered.
  const fresh = createWorld(() => clock), things = createThings({ kernelUrl: "http://world", fetch: fresh, agreed });
  await things.define({ kind: "run", ...plugin.kinds.run });
  await things.define({ kind: "settings" });
  await things.put({ id: "settings", kind: "settings", data: { history_days: 1 } });
  const crew = createCrew({ session: () => null, sessions: () => sessions, claudeDir: home, now: () => clock });
  const read = [], looking = { copilot: async () => null, past: (skip) => crew.past(async (id, at) => { const no = await skip(id, at); if (!no) read.push(id); return no; }) };
  const listed = { id: "z9", title: "Long over", state: "done", started_at: stamp(0), last_at: stamp(0), ended_at: stamp(0), active_ms: 1, tokens: 1, cost_usd: 1 };
  await (await createKeep({ now: () => clock })({ things, crew: looking, agents: [listed] }))?.reading;
  assert.deepEqual(read, [], "their files are not even opened");
  assert.deepEqual(things.list("run"), []);

  // ---- A world that does not answer is asked again, and is not taken for one that knows nothing ----
  const dead = createThings({ kernelUrl: "http://world", fetch: async (address, o) => (String(address).includes("object=") ? new Response("", { status: 500 }) : world(address, o)) });
  await assert.rejects(dead.last("run-a1"));
  // ---- A world that gives back something else than it was given: nothing runs away ----
  let odd = 0;
  const strange = createWorld(() => clock), changing = async (address, o) => new Response((await (await strange(address, o)).text()).replaceAll('"who":"agent"', () => `"who":"agent","odd":${++odd}`));
  const it = createThings({ kernelUrl: "http://world", fetch: changing });
  await it.define({ kind: "run", ...plugin.kinds.run });
  const busy = { id: "c1", title: "Busy", state: "working", started_at: stamp(0), last_at: stamp(0), ended_at: null, active_ms: 1, tokens: 1, cost_usd: 1 };
  const nobody = { copilot: async () => null, async *past() {} }, again = createKeep({ now: () => clock });
  for (let i = 0; i < 100; i++, clock += 100) await again({ things: it, crew: nobody, agents: [busy] });
  assert.equal((await (await strange("http://world/events?object=run-c1")).json()).events.length, 3, "a start, its state, and one more in ten seconds");

  // ---- What every project took, from the records of all of them ----
  {
    const root = path.join(home, "all", "projects"), repos = path.join(home, "repos"), file = path.join(home, "work.json"), ledgers = path.join(home, "ledgers");
    const noon = new Date(clock).setHours(12, 0, 0, 0), day = (n) => { const d = new Date(noon + n * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=a", "-c", "user.email=a@example.invalid", ...args], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: new Date(noon).toISOString() } });
    for (const name of ["red-barn", "mill-app"]) { fs.mkdirSync(path.join(repos, name), { recursive: true }); git(path.join(repos, name), "init", "-q"); }
    fs.mkdirSync(path.join(ledgers, "red-barn.git"), { recursive: true });
    git(path.join(ledgers, "red-barn.git"), "init", "-q", "--bare");
    for (let i = 0, before = []; i < 3; i++) {
      const [ledger, put] = [path.join(ledgers, "red-barn.git"), (...args) => String(git(path.join(ledgers, "red-barn.git"), ...args)).trim()];
      const receipt = put("commit-tree", put("hash-object", "-t", "tree", "-w", "/dev/null"), ...before, "-m", `n${i}`);
      git(ledger, "update-ref", "refs/arca/ledger", receipt);
      before = ["-p", receipt];
    }
    git(path.join(repos, "red-barn"), "commit", "-q", "--allow-empty", "-m", "a");
    git(path.join(repos, "red-barn"), "worktree", "add", "-q", path.join(home, "elsewhere"));
    const rec = (at, id, tokens, more = {}) => ({ type: "assistant", timestamp: new Date(at).toISOString(), message: { id, model: "claude-opus-5-6", usage: { input_tokens: 0, output_tokens: tokens }, content: [{ type: "text", text: "SECRETWORDS" }], ...more } });
    const asks = (at) => ({ type: "user", timestamp: new Date(at).toISOString(), message: { content: "SECRETWORDS" } });
    const write = (name, cwd, records) => { const f = path.join(root, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, records.map((r) => `${JSON.stringify({ ...r, cwd })}\n`).join("")); fs.utimesSync(f, noon / 1000, noon / 1000); };
    const M = 60_000, end = { stop_reason: "end_turn" };
    write("a/lead.jsonl", path.join(repos, "red-barn"), [asks(noon), rec(noon + 2 * M, "x1", 50_000), rec(noon + 2 * M, "x1", 100_000, end), asks(noon + 6 * M), rec(noon + 9 * M, "x2", 100_000, end)]);
    write("a/lead/subagents/agent-h1.jsonl", path.join(home, "elsewhere"), [asks(noon + M), rec(noon + 31 * M, "x3", 50_000)]);
    write("b/other.jsonl", path.join(repos, "mill-app", "src"), [asks(noon - DAY), rec(noon - DAY + 4 * M, "x4", 50_000, end)]);
    write("c/gone.jsonl", path.join(home, "gone"), [asks(noon), rec(noon + M, "x5", 50_000, end)]);
    write("d/known.jsonl", path.join(home, "gone"), [asks(noon), rec(noon + M, "x6", 50_000, end)]);
    clock = noon + HOUR;
    let work = createWork({ file, ledgers, now: () => clock, rest: 0 });
    const its = createThings({ kernelUrl: "http://world", fetch: createWorld(() => clock), now: () => clock });
    for (const kind of ["run", "work"]) await its.define({ kind, ...plugin.kinds[kind] });
    await its.define({ kind: "settings" });
    await its.define({ kind: "task", schema: { type: "object" } });
    await its.put({ id: "t", kind: "task", data: { title: "T", project: "Red Barn" } });
    await its.put({ id: "run-known", kind: "run", data: { title: "K", who: "agent", state: "working", started_at: stamp(0), project: "Red Barn" } });
    const days = () => createDays({ work: () => work, now: () => clock })({ things: its, crew: { root } });
    const of = (n, name) => its.get(`work-${day(n)}`)?.data.projects.find((p) => p.name === name);
    await days();
    const barn = of(0, "Red Barn");
    assert.equal(barn.active_ms, (2 + 3 + 5 + 1) * M, "a silence counts five minutes, waiting for an answer none; a worktree and a run Void knows are its own");
    assert.deepEqual([barn.cost_usd, barn.runs, barn.landed], [6, 3, 3], "a reply that is written twice is paid once");
    assert.equal(barn.slots.reduce((a, b) => a + b), 11);
    assert.equal(barn.slots[24], 11);
    assert.equal(of(0, "Other").active_ms, M, "what no source places");
    assert.equal(of(-1, "Other").active_ms, 4 * M, "a repository no project is named after");
    assert.equal(its.get(`work-${day(0)}`).data.clock_ms, 9 * M, "who works side by side shares the clock");
    assert.ok(![fs.readFileSync(file, "utf8"), JSON.stringify(its.list("work"))].some((t) => t.includes("SECRETWORDS")), "no words, also not on the disk");
    const colour = barn.tone;

    // Its name is said, and more is written: only what is new is read, also after a restart.
    await its.put({ id: "settings", kind: "settings", data: { projects: { Flour: ["mill-app"] } } });
    fs.renameSync(path.join(repos, "mill-app"), path.join(repos, "moved"));
    fs.writeFileSync(path.join(root, "a/lead.jsonl"), fs.readFileSync(path.join(root, "a/lead.jsonl"), "utf8").replaceAll('"output_tokens":100000', '"output_tokens":999999'));
    write("a/lead.jsonl", path.join(repos, "red-barn"), [asks(noon + 20 * M), rec(noon + 21 * M, "x7", 50_000, end)]);
    work = createWork({ file, ledgers, now: () => clock, rest: 0 });
    await its.remove("t");
    await days();
    assert.equal(of(0, "Red Barn").cost_usd, 7);
    assert.equal(of(0, "Red Barn").active_ms, 12 * M);
    assert.equal(of(0, "Red Barn").tone, colour);
    assert.deepEqual([of(-1, "Other"), of(-1, "Flour").active_ms], [undefined, 4 * M]);
    const { points: written } = await its.tool("history", { kind: "work" }, "the copilot"), n = written.length;
    assert.ok(written.every((p) => p.at <= clock));
    await days();
    assert.equal((await its.tool("history", { kind: "work" }, "the copilot")).points.length, n, "the same again is not written");
    assert.ok(its.isPrivate("work"));

    // ---- A run from before Void knew projects, with the waiting in its time: one more point puts it right ----
    const old = { title: "Paint", who: "agent", state: "done", started_at: new Date(noon).toISOString(), ended_at: new Date(noon + 9 * M).toISOString(), active_ms: 9 * M, cost_usd: 1, as_of: noon + 9 * M };
    await its.put({ id: "run-p1", kind: "run", data: old });
    const now = { id: "p1", title: "Paint", type: null, folder: path.join(repos, "red-barn"), state: "done", started_at: old.started_at, ended_at: old.ended_at, active_ms: 5 * M, cost_usd: 1, tokens: {} };
    let asked = 0;
    const keep = createKeep({ now: () => clock, work: () => work }), look = async () => (await keep({ things: its, crew: { copilot: async () => null, async *past(skip) { if (!(await skip("p1", noon + 9 * M))) { asked++; yield now; } } }, agents: [] })).reading;
    await look();
    const p1 = async () => (await its.tool("history", { id: "run-p1" }, "the copilot")).points.map((p) => [p.at - noon, p.data.active_ms, p.data.project]);
    assert.deepEqual(await p1(), [[9 * M, 9 * M, undefined], [9 * M, 5 * M, "Red Barn"]]);
    clock += 2 * HOUR;
    await look();
    assert.equal(asked, 1, "once");
  }

  // ---- The real kernel, and the plugin where it lives: what is written once stays as it is ----
  const kernelBin = process.env.VOID_KERNEL_BIN || path.join(import.meta.dirname, "../kernel/target/release/void-kernel");
  assert.ok(fs.existsSync(kernelBin), "build void-kernel first");
  const at = `127.0.0.1:${await freePort()}`, kernelUrl = `http://${at}`, T = Date.now();
  const kernelDir = path.join(home, "kernel");
  const inside = createKernel({ url: kernelUrl, tokenFile: path.join(kernelDir, "void-kernel.token") }).fetch;
  const wake = async () => {
    const child = spawn(kernelBin, ["serve", "--bind", at, "--state-dir", kernelDir], { stdio: "ignore" });
    while (!(await fetch(`${kernelUrl}/health`).catch(() => null))) await Bun.sleep(20);
    return child;
  };
  let kernel = await wake();
  try {
    const real = createThings({ kernelUrl, fetch: inside, agreed }), host = await createPluginHost({ pluginsDir: path.join(import.meta.dirname, "../plugins"), stateDir: home });
    await real.define({ kind: "task", schema: { type: "object" } });
    await real.put({ id: "t1", kind: "task", data: { title: "T", state: "now", agent: "d1", results: [{ text: "x", state: "open" }, { text: "y", state: "shown" }] } });
    const one = { id: "d1", title: "Zo\u00eb \u{1f6aa} \"quoted\"", type: null, state: "working", started_at: new Date(T - HOUR).toISOString(), last_at: new Date(T).toISOString(), ended_at: null, active_ms: 1234, tokens: 1, cost_usd: 8.3247, numbers: [{ label: "Rooms", value: "3 of 9" }, { label: "Doors", value: "2" }] };
    const crowd = [one, { ...one, id: "d2", cost_usd: null, numbers: [] }, { ...one, id: "d3", state: "done", cost_usd: 0.3, ended_at: new Date(T - HOUR / 2).toISOString() }];
    let looked = 0;
    await host.bring({ things: real, beat: 100, crew: { ...nobody, list: async () => { looked++; await Bun.sleep(10); return structuredClone(crowd); } } });
    const until = Date.now() + 7000; // longer than the pause between two writes
    while (Date.now() < until) await Bun.sleep(100);
    const { events: kept } = await (await inside(`${kernelUrl}/events?since=0`)).json();
    assert.ok(looked > 20);
    assert.deepEqual(kept.filter((e) => e.payload.object?.kind === "run").map((e) => e.object_id).sort(), ["run-d1", "run-d1", "run-d2", "run-d2", "run-d3", "run-d3"], "a start and how it stands, once each");
    const { points: drawn } = await real.tool("history", { id: "run-d3", fields: ["state"] }, "the copilot");
    assert.deepEqual(drawn.map((p) => [T - p.at, p.data.state]), [[HOUR, "working"], [HOUR / 2, "done"]], "at the times it was so");

    // All of it was ten days ago. The person wants a week: it goes by itself, and the world stays.
    const stood = (await real.tool("thing_get", {}, "the copilot")).things.length, seq = kept.at(-1).seq;
    const over = new Promise((done) => kernel.once("exit", done));
    kernel.kill();
    await over;
    const log = path.join(kernelDir, "void-kernel-log.jsonl");
    fs.writeFileSync(log, fs.readFileSync(log, "utf8").replace(/"occurred_at_ms":(\d+)/g, (_, ms) => `"occurred_at_ms":${ms - 10 * DAY}`));
    kernel = await wake();
    const firstSeq = async () => (await (await inside(`${kernelUrl}/events?last=1`)).json()).first_seq;
    assert.equal(await firstSeq(), 1);
    await real.tool("thing_put", { id: "settings", data: { history_days: 7 } }, "the copilot");
    for (let i = 0; i < 50 && (await firstSeq()) === 1; i++) await Bun.sleep(100);
    assert.equal(await firstSeq(), seq + 1);
    assert.equal((await real.tool("thing_get", {}, "the copilot")).things.length, stood);
    assert.ok(!fs.readFileSync(log, "utf8").includes('"seq":1,'), "it is gone from the disk");
  } finally { kernel.kill(); }
  console.log("ALL HISTORY TESTS PASSED");
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
