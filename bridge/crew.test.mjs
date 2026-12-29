import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { idleOf } from "../plugins/facts/facts.mjs";
import { COLORS, colorFor, createCrew, previewOf } from "./crew.mjs";

// ---- The preview address ----
const own = [7001, 7002];
assert.equal(previewOf("Look:\nPreview: http://127.0.0.1:5173/app\ndone", own), "http://127.0.0.1:5173/app");
assert.equal(previewOf("Preview: http://localhost:3000/a\n**Preview:** `http://localhost:3001/b`.", own), "http://localhost:3001/b", "the last one counts");
for (const bad of ["https://127.0.0.1:5173/", "http://127.0.0.1/", "http://10.0.0.1:5173/", "http://127.0.0.1.example.com:5173/", "http://127.0.0.1:5173@example.com:80/", "http://user@127.0.0.1:5173/", "http://127.0.0.1:7001/", "file:///etc/passwd"]) {
  assert.equal(previewOf(`Preview: ${bad}`, own), null, bad);
}
assert.equal(previewOf("I would write Preview: http://127.0.0.1:5173/ there", own), null, "only a line of its own");

// ---- Its colour ----
const worn = [];
for (let i = 0; i < COLORS.length; i++) worn.push(colorFor("agent", worn));
assert.equal(new Set(worn).size, COLORS.length, "nobody has the colour of another one");
assert.equal(colorFor("agent", []), worn[0], "the same one again");
assert.ok(COLORS.includes(colorFor("one too many", worn)));
{
  // After a restart everybody has the colour from before, whoever is read first, and a new one takes none of them.
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-colours-")), dir = path.join(at, "projects/p/s1/subagents"), colorsFile = path.join(at, "colours.json");
  fs.mkdirSync(dir, { recursive: true });
  const joins = (id, written) => { const file = path.join(dir, `agent-${id}.jsonl`); fs.writeFileSync(path.join(dir, `agent-${id}.meta.json`), "{}"); fs.writeFileSync(file, ""); fs.utimesSync(file, written, written); };
  const colours = async () => { const its = createCrew({ session: () => "s1", claudeDir: at, colorsFile }), list = await its.list(); its.close(); return Object.fromEntries(list.map((a) => [a.id, a.color])); };
  const now = Date.now() / 1000, same = ["aa", "aC"]; // both would like the same colour
  assert.equal(colorFor(same[0], []), colorFor(same[1], []));
  joins(same[0], now - 5); joins(same[1], now - 9);
  const before = await colours();
  assert.notEqual(before[same[0]], before[same[1]]);
  joins(same[1], now - 1); joins("newer", now); // now the other one is read first
  const after = await colours();
  assert.deepEqual([after[same[0]], after[same[1]]], [before[same[0]], before[same[1]]], "a restart changes nobody's colour");
  assert.equal(new Set(Object.values(after)).size, 3);
  for (const end of [".jsonl", ".meta.json"]) fs.rmSync(path.join(dir, `agent-${same[0]}${end}`));
  assert.equal((await colours())[same[1]], before[same[1]], "nor when the colour it liked best is free again");
  fs.writeFileSync(colorsFile, "not json");
  assert.equal(new Set(Object.values(await colours())).size, 2, "a broken file is no harm");
  fs.rmSync(at, { recursive: true, force: true });
}
assert.ok(!COLORS.some((c) => /^#d97757$/i.test(c)), "the clay is the copilot's");

// ---- A made-up session ----
const home = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-"));
const dir = path.join(home, "projects", "-made-up", "s1", "subagents");
fs.mkdirSync(dir, { recursive: true });
const T0 = Date.now(); // file times are real, so the clock starts now
let clock = T0;
const stamp = (s) => new Date(T0 + s * 1000).toISOString();
const meta = (id, more) => fs.writeFileSync(path.join(dir, `agent-${id}.meta.json`), JSON.stringify({ agentType: "builder", description: `Build ${id}`, ...more }));
const line = (id, rec) => fs.appendFileSync(path.join(dir, `agent-${id}.jsonl`), `${JSON.stringify(rec)}\n`);
const says = (s, content, more = {}) => ({ type: "assistant", timestamp: stamp(s), message: { model: "made-up-model", stop_reason: "tool_use", content, ...more } });
const hears = (s, content) => ({ type: "user", timestamp: stamp(s), message: { content } });
const use = (name, input, id = name) => ({ type: "tool_use", id, name, input });

let events = [];
const asked = [];
const estimates = { guess: (a) => { asked.push(a); return { low_ms: 1, high_ms: 2, words: "about a minute", why: "made up" }; }, refresh() {} };
const crew = createCrew({ session: () => "s1", claudeDir: home, ownPorts: own, estimates, onEvent: (e) => events.push(e), now: () => clock });
try {
  meta("aaa", { model: "asked-for" });
  line("aaa", hears(0, "Do the thing."));
  line("aaa", { type: "api-request-blob", text: 'Preview: http://127.0.0.1:1111/ "type":"assistant"' });
  line("aaa", says(1, [{ type: "text", text: "Starting.\nPreview: http://127.0.0.1:5173/x" }]));
  line("aaa", says(2, [use("TaskCreate", { subject: "Draw it" }, "c1")]));
  line("aaa", hears(3, [{ type: "tool_result", tool_use_id: "c1", content: "Task #7 created" }]));
  line("aaa", says(4, [use("TaskUpdate", { taskId: "7", status: "in_progress" }, "u1")]));
  line("aaa", says(5, [use("Bash", { command: "bun test", description: "Run the tests" })]));
  clock += 10_000;
  let [a] = await crew.list();
  assert.deepEqual({ ...a, estimate: a.estimate.words }, {
    id: "aaa", color: colorFor("aaa", []), title: "Build aaa", type: "builder", folder: null, model: "made-up-model", state: "working", started_at: stamp(0), ended_at: null, last_at: stamp(5), active_ms: 5000,
    doing: "Run the tests", tool_calls: 3, now: "", now_at: null, numbers: [], steps: [{ title: "Draw it", state: "active" }], step: "Draw it", tokens: null, cost_usd: null, preview_url: "http://127.0.0.1:5173/x", preview_at: stamp(1), checks: { run: 0, failed: 0, last_failed: false }, news: "6 ", estimate: "about a minute", report: null, files: [], tests: [],
    recent: [["say", 1, "Starting.", 1], ["other", 2, "Uses TaskCreate", 2], ["other", 3, "Uses TaskUpdate", 4], ["check", 4, "Run the tests", 5]].map(([kind, n, what, s]) => ({ n, at: stamp(s), kind, what })),
  });
  assert.deepEqual(asked.at(-1), { type: "builder", started_at: stamp(0), last_at: stamp(5), active_ms: Date.parse(stamp(5)) - Date.parse(stamp(0)) });
  assert.deepEqual(events, [{ type: "crew" }], "the event carries no words");
  await crew.list();
  assert.equal(events.length, 1, "nothing changed, nothing told");

  // Only what was added is read, and a line still being written waits.
  const file = path.join(dir, "agent-aaa.jsonl");
  const whole = JSON.stringify(says(20, [use("Read", { file_path: "/made/up/page.tsx" })]));
  fs.appendFileSync(file, whole.slice(0, 30));
  assert.equal((await crew.list())[0].tool_calls, 3);
  fs.appendFileSync(file, `${whole.slice(30)}\n`);
  assert.equal((await crew.list())[0].doing, "Reads page.tsx");
  const painted = (await crew.list())[0].color;
  const fd = fs.openSync(file, "r+");
  fs.writeSync(fd, "#".repeat(40), 0); // what was read before is not read again
  fs.closeSync(fd);
  assert.equal((await crew.list())[0].tool_calls, 4);

  clock += 6 * 60_000;
  assert.equal((await crew.list())[0].state, "quiet");

  // It hands back, and later is given more to do.
  line("aaa", says(400, [use("SubagentHandback", { message: "All built.\nPreview: http://localhost:5180/" })]));
  line("aaa", hears(401, [{ type: "tool_result", tool_use_id: "SubagentHandback", content: "ok" }]));
  meta("aaa", { finished: true });
  [a] = await crew.list();
  assert.deepEqual([a.state, a.ended_at, a.doing, a.report.split("\n")[0], a.preview_url, a.estimate], ["done", stamp(400), "", "All built.", "http://localhost:5180/", null]);
  line("aaa", hears(402, "One more thing."));
  [a] = await crew.list();
  assert.deepEqual([a.ended_at, a.report], [null, null], "the old mark of the end no longer counts");

  meta("bbb", {});
  line("bbb", says(10, [{ type: "text", text: "Here is the answer." }], { stop_reason: "end_turn" }));
  meta("ccc", { finished: true });
  line("ccc", { ...says(11, [{ type: "text", text: "API Error: limit" }], { stop_reason: "stop_sequence", model: "<synthetic>" }), isApiErrorMessage: true });
  const by = Object.fromEntries((await crew.list()).map((x) => [x.id, x]));
  assert.equal(by.aaa.color, painted, "it keeps its colour as others come");
  assert.equal(new Set(Object.values(by).map((x) => x.color)).size, 3);
  assert.deepEqual([by.bbb.state, by.bbb.report, by.ccc.state, by.ccc.model], ["done", "Here is the answer.", "failed", null]);

  // Many ended ones: only the last few are listed, and the older files are not even opened.
  for (let i = 0; i < 20; i++) {
    meta(`old${i}`, { finished: true });
    line(`old${i}`, says(-1000 - i, [{ type: "text", text: "ok" }], { stop_reason: "end_turn" }));
    fs.utimesSync(path.join(dir, `agent-old${i}.jsonl`), new Date(1000 + i), new Date(1000 + i));
  }
  assert.equal((await crew.list()).filter((x) => x.ended_at).length, 8);

  // ---- Only the owner ----
  const get = (human) => crew.handleHttp(new Request("http://x/api/crew"), new URL("http://x/api/crew"), { human });
  for (const human of [null, { role: "guest" }]) {
    const no = await get(human);
    assert.equal(no.status, 403);
    assert.equal((await no.json()).agents, undefined);
  }
  assert.ok((await (await get({ role: "owner" })).json()).agents.length);
  assert.equal(await crew.handleHttp(new Request("http://x/api/other"), new URL("http://x/api/other")), null);

  // What it has ready goes to the guess, unless it keeps steps of its own.
  meta("ddd", {});
  line("ddd", hears(500, "Go."));
  const counted = createCrew({ session: () => "s1", claudeDir: home, estimates, progress: (a) => ({ ready: 1, of: a.id === "ddd" ? 4 : 2 }), now: () => clock });
  asked.length = 0;
  await counted.list();
  counted.close();
  const of = (id) => asked.find((a) => a.started_at === stamp(id === "ddd" ? 500 : 1)); // aaa lost its first line above
  assert.deepEqual([of("ddd").ready, of("ddd").of, of("aaa").of], [1, 4, undefined]);

  const none = createCrew({ session: () => null, claudeDir: home });
  assert.deepEqual(await none.list(), []);
  console.log("crew ok");
} finally {
  crew.close();
  fs.rmSync(home, { recursive: true, force: true });
}

// ---- Checks: a command that runs tests counts once its answer is there. Reading a test file does not. ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-checks-"));
  const sub = path.join(at, "projects", "-made-up", "s1", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, "agent-c.meta.json"), JSON.stringify({ description: "Check it" }));
  const add = (rec) => fs.appendFileSync(path.join(sub, "agent-c.jsonl"), `${JSON.stringify(rec)}\n`);
  const bash = (id, command) => add(says(1, [use("Bash", { command }, id)]));
  const answered = (id, is_error) => add(hears(2, [{ type: "tool_result", tool_use_id: id, content: "", ...(is_error && { is_error }) }]));
  const its = createCrew({ session: () => "s1", claudeDir: at });
  const checks = async () => (await its.list())[0].checks;
  bash("a", "bun test");
  assert.deepEqual(await checks(), { run: 0, failed: 0, last_failed: false }, "still running");
  answered("a", true);
  assert.deepEqual(await checks(), { run: 1, failed: 1, last_failed: true });
  bash("b", "cd web/app && bun test && bunx tsc -p .");
  answered("b");
  assert.deepEqual(await checks(), { run: 2, failed: 1, last_failed: false });
  for (const [i, command] of ["cargo clippy", "TMPDIR=/x bun bridge/crew.test.mjs", "timeout 60 npm test", "bash /made/up/chk.sh .", "bun checks/faces.mjs"].entries()) {
    bash(`y${i}`, command);
    answered(`y${i}`);
  }
  for (const [i, command] of ["cat bridge/crew.test.mjs", "grep -n tsc package.json", "ls checks", "git commit -m 'bun test passes'"].entries()) {
    bash(`n${i}`, command);
    answered(`n${i}`, true);
  }
  assert.deepEqual(await checks(), { run: 7, failed: 1, last_failed: false });
  its.close();
  fs.rmSync(at, { recursive: true, force: true });
}

// ---- The terminal: what it says, hears and does, and what the person wrote ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-log-"));
  const sub = path.join(at, "projects", "-made-up", "s1", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, "agent-t.meta.json"), JSON.stringify({ description: "Talk" }));
  const file = path.join(sub, "agent-t.jsonl");
  const add = (rec) => fs.appendFileSync(file, `${JSON.stringify(rec)}\n`);
  const result = (s, id, content, is_error) => add(hears(s, [{ type: "tool_result", tool_use_id: id, content, is_error }]));
  const origin = { kind: "coordinator" };
  // The two shapes Claude Code writes: a record of its own, and while the agent works an attachment.
  const woken = (s, words) => add({ ...hears(s, `The coordinator sent a message while you were working:\n${words}\n\nAddress this before completing your current task.`), isMeta: true, origin });
  const queued = (s, words) => add({ type: "attachment", timestamp: stamp(s), attachment: { type: "queued_command", prompt: words, origin, isMeta: true } });
  let wrote = [];
  const its = createCrew({ session: () => "s1", claudeDir: at, wrote: (id) => (id === "t" ? wrote : []) });
  const get = async (route, role = "owner") => {
    const url = new URL(`http://x/api/crew/${route}`);
    const res = await its.handleHttp(new Request(url), url, { human: role && { role } });
    return { status: res.status, ...(await res.json()) };
  };
  const log = (after = "") => get(`t/log?after=${after}`);
  const lines = (entries) => entries.map((e) => [e.kind, e.tool ?? e.from ?? "", e.text, e.failed]);
  const wrote_at = (s, text) => wrote.push({ text, ts: stamp(s) });

  add(hears(0, "Do the thing."));
  add(says(1, [{ type: "text", text: "Looking first." }]));
  add(says(2, [use("Bash", { command: "cat secrets.env", description: "Read the settings" }, "b1")]));
  let first = await log();
  assert.deepEqual([first.status, first.reset, lines(first.entries)], [200, true, [["heard", "copilot", "Do the thing.", undefined], ["say", "", "Looking first.", undefined], ["tool", "Bash", "Read the settings", undefined]]]);
  assert.deepEqual(await log(first.at), { status: 200, ok: true, at: first.at, reset: false, entries: [], waiting: [] }, "nothing new");

  result(3, "b1", "TOKEN=made-up-secret", true);
  const next = await log(first.at);
  assert.deepEqual([next.reset, lines(next.entries), next.entries[0].n], [false, [["tool", "Bash", "Read the settings", true]], first.entries[2].n], "the same line, now with its end");
  assert.ok(!JSON.stringify([next, await log(), await its.list()]).match(/made-up-secret|cat secrets/), "neither the command nor what came back is in the stream");
  assert.deepEqual(await get(`t/log/${first.entries[2].n}`), { status: 200, ok: true, input: "cat secrets.env", output: "TOKEN=made-up-secret" });
  // Its terminal shows more: the command, and how what came back begins.
  assert.deepEqual((await get("t/log?after=&printed")).entries[2], { ...next.entries[0], command: "cat secrets.env", out: ["TOKEN=made-up-secret"], more: 0 });
  for (const route of ["t/log", "t/log?printed", `t/log/${first.entries[2].n}`]) for (const role of ["member", null]) {
    const no = await get(route, role);
    assert.deepEqual([no.status, no.ok, JSON.stringify(no).includes("made-up-secret")], [403, false, false], `${route} ${role}`);
  }
  assert.equal((await get("nobody/log")).status, 404);
  assert.equal((await get("t/log/999")).status, 404);

  add(says(4, [use("Read", { file_path: "/made/up/page.tsx" }, "r1")]));
  result(5, "r1", [{ type: "text", text: `start ${"y".repeat(50_000)} end` }, { type: "image" }]);
  const read = (await log(next.at)).entries[0];
  assert.deepEqual([read.text, read.failed], ["page.tsx", false]);
  const big = (await get(`t/log/${read.n}`)).output;
  const { out, more } = (await get(`t/log?after=${next.at}&printed`)).entries[0];
  assert.deepEqual([out.map((l) => l.length), out[0].slice(0, 7), more], [[400, 7], "start y", 0], "each line that it prints is cut short");
  assert.ok(big.length < 8100 && big.startsWith("start ") && big.endsWith("(image)") && big.includes("… cut …"), "a long output keeps both ends");

  wrote_at(6, "which  colour?");
  assert.deepEqual((await log()).waiting, [{ at: stamp(6), words: "which  colour?" }], "on its way");
  const before = (await log()).at;
  woken(7, "[Void · Owner → agent Talk (t)]: which colour?\n(Answer in one to three plain sentences, in their language: they read this in a small chat and do not code.)");
  let now = await log(before);
  assert.deepEqual([lines(now.entries), now.waiting], [[["heard", "you", "which  colour?", undefined]], []], "delivered, in the person's own words");
  add(says(8, [{ type: "text", text: "Blue." }]));
  queued(9, "Also check the tests.");
  add({ type: "attachment", timestamp: stamp(9), attachment: { type: "queued_command", prompt: "a task ended", origin: { kind: "task-notification" } } });
  add(says(10, [use("SendMessage", { to: "main", message: "Checking." }, "s1")]));
  add(says(11, [use("SubagentHandback", { message: "Tests pass." }, "h1")]));
  now = await log(now.at);
  assert.deepEqual(lines(now.entries), [["say", "", "Blue.", undefined], ["heard", "copilot", "Also check the tests.", undefined], ["say", "", "Checking.", undefined], ["say", "", "Tests pass.", undefined]]);
  wrote_at(30, "which colour?");
  assert.equal((await log()).waiting.length, 1, "the same words again count only once they arrive again");
  add(hears(31, [{ type: "text", text: "[Request interrupted by user]" }]));
  assert.deepEqual(lines((await log(now.at)).entries), [["note", "", "Stopped", true]]);

  // Only the last few hundred are kept, each cut short.
  for (let i = 0; i < 400; i++) add(says(40 + i, [{ type: "text", text: i === 399 ? "z".repeat(20_000) : `step ${i}` }]));
  const all = await log();
  assert.deepEqual([all.entries.length, all.entries[0].text], [300, "step 100"]);
  assert.ok(all.entries.at(-1).text.length < 8100);
  assert.equal((await get(`t/log/${first.entries[2].n}`)).status, 404, "an old line is let go");
  // Written anew, a position from before is worth nothing.
  fs.writeFileSync(file, "");
  add(hears(500, "Again."));
  const anew = await log(all.at);
  assert.deepEqual([anew.reset, anew.entries.length], [true, 1]);
  its.close();
  fs.rmSync(at, { recursive: true, force: true });
}

// ---- What an agent says about its own card ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-own-"));
  const sub = path.join(at, "projects", "-made-up", "s1", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, "agent-o.meta.json"), JSON.stringify({ description: "Own words" }));
  const add = (rec) => fs.appendFileSync(path.join(sub, "agent-o.jsonl"), `${JSON.stringify(rec)}\n`);
  const its = createCrew({ session: () => "s1", claudeDir: at });
  const say = (s, text, more) => add(says(s, [{ type: "text", text }], more));
  const card = async () => (await its.list())[0];
  const now = async () => { const a = await card(); return [a.now, a.now_at]; };

  say(1, "Let me look around first.");
  assert.deepEqual(await now(), ["Let me look around first.", stamp(1)], "the found sentence has its time too");
  say(2, "**Now:** Reading the old pages, so nothing gets lost.\nI will open them one by one.");
  assert.deepEqual(await now(), ["Reading the old pages, so nothing gets lost.", stamp(2)]);
  say(3, "The first one is open now.");
  say(4, "Ok.");
  say(5, "The second one is open now.");
  assert.deepEqual(await now(), ["Reading the old pages, so nothing gets lost.", stamp(2)], "two readable messages do not take over");
  say(6, "The third one is open now.");
  assert.deepEqual(await now(), ["The third one is open now.", stamp(6)], "the third does");

  // Refused whole: too long, technical, a secret, an address, or only shown as an example.
  say(7, "Now: Checking that the pages still open.");
  for (const bad of [`${"word ".repeat(40)}end`, "Running git status on the branch.", "Editing bridge/crew.mjs for you.", "Trying token: abcdef12345 on it.", "Asking someone@example.com about it.", "…", ""]) say(8, `Now: ${bad}`);
  say(8, "```\nNow: This is only an example.\n```");
  say(8, "I would write Now: something there.");
  assert.equal((await card()).now, "Checking that the pages still open.");

  say(9, "Now: Counting what was read.\nNumber: 12 of 40 | pages read\nNumber: 3 | pages left out");
  say(10, "Number: 15 of 40 | Pages read\nNumber: 1 | broken links");
  assert.deepEqual((await card()).numbers, [{ value: "15 of 40", label: "Pages read" }, { value: "3", label: "pages left out" }, { value: "1", label: "broken links" }]);
  say(11, "Number: 2 | pictures");
  assert.deepEqual((await card()).numbers.map((n) => n.label), ["Pages read", "broken links", "pictures"], "the one said longest ago goes");
  say(12, "Number: - | broken links\nNumber: - | never said");
  say(12, `Number: ${"9".repeat(17)} | too long\nNumber: 1 | ${"a".repeat(29)}\nNumber: 1 | two | three\nNumber: 5\nNumber: 1 | src/pages\nNumber: hunter2 | password\nNumber: … | …`);
  assert.deepEqual((await card()).numbers, [{ value: "15 of 40", label: "Pages read" }, { value: "2", label: "pictures" }]);

  // The lines are for the card: they are not chat, nor part of its report.
  const url = new URL("http://x/api/crew/o/log");
  const { entries } = await (await its.handleHttp(new Request(url), url, { human: { role: "owner" } })).json();
  assert.ok(entries.every((e) => !/^\W*(?:Number:|Now: (?!This))/m.test(e.text)), "no own line in the panel");
  assert.ok((await card()).recent.every((one) => !/^(?:Number:|Now: (?!This))/.test(one.what)));

  // Its last words count at once, whatever it said before them.
  say(20, "Now: Writing the summary for you.");
  say(21, "All forty pages were read and two need work.", { stop_reason: "end_turn" });
  assert.deepEqual(await now(), ["All forty pages were read and two need work.", stamp(21)]);
  add(hears(22, "Once more."));
  add(says(23, [use("SubagentHandback", { message: "Now: Done, and the list is ready for you.\nBoth were fixed as asked." })]));
  const a = await card();
  assert.deepEqual([a.now, a.report], ["Done, and the list is ready for you.", "Both were fixed as asked."]);
  its.close();
  fs.rmSync(at, { recursive: true, force: true });
}

// ---- A large transcript opens at once ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-big-"));
  const sub = path.join(at, "projects", "-made-up", "s1", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, "agent-big.meta.json"), JSON.stringify({ description: "Big" }));
  const file = path.join(sub, "agent-big.jsonl");
  const fd = fs.openSync(file, "w");
  for (let i = 0, size = 0; size < 20 * 1024 * 1024; i++) {
    size += fs.writeSync(fd, [says(i, [use("Bash", { command: `echo ${i}` }, `b${i}`)]), hears(i, [{ type: "tool_result", tool_use_id: `b${i}`, content: "o".repeat(4000) }]), says(i, [{ type: "text", text: `made ${i}` }])].map((r) => `${JSON.stringify(r)}\n`).join(""));
  }
  fs.closeSync(fd);
  const its = createCrew({ session: () => "s1", claudeDir: at });
  const url = new URL("http://x/api/crew/big/log");
  const open = async () => {
    const from = performance.now();
    const body = await (await its.handleHttp(new Request(url), url, { human: { role: "owner" } })).json();
    return [performance.now() - from, body.entries.length];
  };
  const [cold, count] = await open();
  const [warm] = await open();
  console.log(`a ${Math.round(fs.statSync(file).size / 1024 / 1024)} MB transcript: first open ${Math.round(cold)} ms, again ${Math.round(warm)} ms`);
  assert.deepEqual([count, cold < 2000, warm < 200], [300, true, true]);
  its.close();
  fs.rmSync(at, { recursive: true, force: true });
}

// ---- What a card draws from: acts, files and checks, in words a person reads ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-acts-"));
  const sub = path.join(at, "projects", "-made-up", "s1", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, "agent-c.meta.json"), JSON.stringify({ description: "Card" }));
  const add = (rec) => fs.appendFileSync(path.join(sub, "agent-c.jsonl"), `${JSON.stringify(rec)}\n`);
  const its = createCrew({ session: () => "s1", claudeDir: at });
  const agent = async () => (await its.list())[0];
  let n = 0;
  const call = (name, input, failed, answered = true) => {
    const id = `k${++n}`;
    add(says(n, [use(name, input, id)]));
    if (answered) add(hears(n, [{ type: "tool_result", tool_use_id: id, content: "out", is_error: failed }]));
    return agent();
  };
  const bash = async (command, description) => (await call("Bash", { command, description })).doing;

  add(hears(0, "Do the thing."));
  for (const [command, words] of [
    ["cd /made/up/place && export A=1; bun bridge/crew.test.mjs 2>&1 | tail -3", "Tests crew"],
    ["cd web/app && TMPDIR=/made/up timeout 90 bun run build", "Builds the page"],
    ["set -e\ncd /made/up/place\ngrep -n doing crew.mjs", "Runs grep doing"],
    ["X=$(date) timeout 5 /usr/local/bin/tool /made/up/folder/notes.txt", "Runs tool notes.txt"],
    ["curl -s -H 'Authorization: Bearer abc123' https://host.example.com/x", "Runs curl"],
    ["cd /made/up/place", "Runs a command"],
  ]) assert.equal(await bash(command), words, command);
  assert.equal(await bash("true", "Send token=abc123 to someone@example.com at 10.1.2.3:80 from /made/up/place/notes.md in ~/made sk-abcdefghijkl"), "Send … to an address at an address from notes.md in a folder …");
  add(says(20, [{ type: "text", text: "## The **cause** is in `web/app/src/crew.tsx`: see http://127.0.0.1:9/x\nmore" }]));
  assert.deepEqual((await agent()).recent.at(-1), { n: 8, at: stamp(20), kind: "say", what: "The cause is in crew.tsx: see an address" });

  await call("Read", { file_path: "/made/up/things.ts" });
  await call("Edit", { file_path: "/made/up/a/crew.tsx", old_string: "one\ntwo\nthree", new_string: "one\n2\n2b\nthree" });
  await call("Write", { file_path: "/made/up/new.md", content: "a\nb\nc\n" });
  await call("Edit", { file_path: "/made/up/a/crew.tsx", old_string: "x", new_string: "y" });
  await call("Edit", { file_path: "/made/up/no.ts", old_string: "x", new_string: "y" }, true);
  let a = await call("Edit", { file_path: "/made/up/later.ts", old_string: "x", new_string: "y" }, false, false);
  assert.deepEqual(a.files, [{ name: "new.md", added: 3, removed: 0, at: stamp(10) }, { name: "crew.tsx", added: 3, removed: 2, at: stamp(11) }], "only what was done, newest last, by name");
  assert.deepEqual(a.recent.slice(-3).map((r) => [r.kind, r.what, r.failed]), [["write", "Edits crew.tsx", undefined], ["write", "Edits no.ts", true], ["write", "Edits later.ts", undefined]]);

  await call("Bash", { command: "bun bridge/crew.test.mjs" }, true);
  a = await call("Bash", { command: "cd web/app && bunx tsc -p .", description: "Check the types" });
  assert.deepEqual(a.tests.slice(-2).map((t) => [t.what, t.ok]), [["Tests crew", false], ["Check the types", true]]);
  for (let i = 0; i < 20; i++) {
    await call("Edit", { file_path: `/made/up/f${i}.ts`, old_string: "x", new_string: "y" });
    a = await call("Bash", { command: "bun test" });
  }
  assert.deepEqual([a.recent.length, a.files.length, a.tests.length, a.files.at(-1).name], [12, 12, 8, "f19.ts"]);
  assert.ok(a.recent.every((r, i) => !i || r.n > a.recent[i - 1].n) && a.recent.every((r) => r.what.length <= 90));
  assert.ok(!JSON.stringify(a).includes("/made/up"), "no folder reaches the list");
  its.close();
  fs.rmSync(at, { recursive: true, force: true });
}

// ---- What it used, and what that would cost ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-cost-"));
  const sub = path.join(at, "projects", "-made-up", "s1", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, "agent-c.meta.json"), JSON.stringify({ description: "Cost" }));
  const its = createCrew({ session: () => "s1", claudeDir: at });
  const agent = async () => (await its.list())[0];
  const usage = (input, five, hour, read, output, more = {}) => ({
    input_tokens: input, cache_creation_input_tokens: five + hour, cache_read_input_tokens: read, output_tokens: output,
    cache_creation: { ephemeral_5m_input_tokens: five, ephemeral_1h_input_tokens: hour }, speed: "standard", inference_geo: "global", ...more,
  });
  let s = 0;
  const reply = (id, model, u) => fs.appendFileSync(path.join(sub, "agent-c.jsonl"), `${JSON.stringify(says(++s, [{ type: "text", text: "so" }], { id, model, usage: u }))}\n`);
  reply("m1", "claude-opus-5-6", usage(1_000_000, 0, 0, 0, 1));
  reply("m1", "claude-opus-5-6", usage(1_000_000, 1_000_000, 1_000_000, 1_000_000, 1_000_000)); // the same reply, further on
  let a = await agent();
  assert.deepEqual([a.tokens, a.cost_usd], [{ written: 1_000_000, read: 3_000_000, reused: 1_000_000 }, 4 + 5 + 8 + 0.2 + 20], "one reply counts once, with its last count");
  const listed = async (role) => (await (await its.handleHttp(new Request("http://x/api/crew"), new URL("http://x/api/crew"), { human: { role } })).json()).agents[0];
  assert.deepEqual([(await listed("owner")).cost_usd, "cost_usd" in (await listed("admin")), (await listed("admin")).tokens.written], [37.2, false, 1_000_000], "what it cost is the owner's alone");
  reply("m2", "claude-sonnet-5-6", usage(0, 0, 0, 0, 1_000_000)); // it can change model
  assert.equal((await agent()).cost_usd, 37.2 + 10);
  reply("m3", "claude-haiku-5-5-20261001", usage(50_000, 0, 0, 50_000, 1_000_000));
  assert.equal((await agent()).cost_usd, 47.7055, "a small prompt has the small price");
  reply("m4", "claude-haiku-5-5", usage(50_000, 0, 0, 50_001, 0));
  assert.equal((await agent()).cost_usd, 47.733, "one token more, the other price");
  reply("m5", "claude-made-up-9", usage(10, 0, 0, 0, 10));
  a = await agent();
  assert.deepEqual([a.cost_usd, a.tokens.written], [null, 3_000_010], "a model without a price: no guess, but its tokens");
  fs.writeFileSync(path.join(sub, "agent-c.jsonl"), "");
  reply("f", "claude-opus-5-6", usage(10, 0, 0, 0, 10, { speed: "fast" }));
  assert.equal((await agent()).cost_usd, null, "another speed has another price");
  its.close();
  fs.rmSync(at, { recursive: true, force: true });
}

// ---- Now: what it is doing, in its own words, for somebody who does not code ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-now-"));
  const sub = path.join(at, "projects", "-made-up", "s1", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, "agent-n.meta.json"), JSON.stringify({ description: "Now" }));
  const its = createCrew({ session: () => "s1", claudeDir: at });
  let s = 0;
  const now = async (text) => {
    fs.appendFileSync(path.join(sub, "agent-n.jsonl"), `${JSON.stringify(says(++s, [{ type: "text", text }]))}\n`);
    return (await its.list())[0].now;
  };
  assert.equal(await now("I am reading how the sign-in works today. Then I change it."), "I am reading how the sign-in works today.");
  for (const technical of ["Run `bun test` now.", "Now crew.mjs and the rest of it.", "I read page3.txt (21 lines).", "Look in web/app for the button.", "git status is clean now.", "Let me use readLog for that.", "Token is sk-abcdefghijklmnop, keep it.", "Done.", "```\nI would say this to anybody.\n```", "See http://127.0.0.1:5/x for the page."]) {
    assert.equal(await now(technical), "I am reading how the sign-in works today.", `kept: ${technical}`);
  }
  assert.equal(await now("## Result\nI edited `a.ts` first. **The button works again**, on every screen:\n- one"), "The button works again, on every screen.");
  assert.equal((await now(`The page ${"is very long ".repeat(30)}now.`)).length, 140);
  its.close();
  fs.rmSync(at, { recursive: true, force: true });
}

// ---- Its turn is over and a command it started still runs: it is at work until that ends. With real processes, as Claude Code starts them ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-runs-")), sub = path.join(at, "projects", "-made-up", "s1", "subagents"), tasks = path.join(at, "tasks"), alive = [];
  for (const d of [sub, tasks]) fs.mkdirSync(d, { recursive: true });
  let time = T0, look;
  const crewOf = (more) => createCrew({ session: () => "s1", claudeDir: at, now: () => time, ...more });
  const its = crewOf(), asked = crewOf({ runs: (ids) => look(ids) });
  const begins = async (id) => {
    const out = fs.openSync(path.join(tasks, `${id}.output`), "a"), child = spawn("bash", ["-c", "echo it runs; read -t 60 < <(sleep 60)"], { stdio: ["ignore", out, out], detached: true });
    fs.closeSync(out); alive.push(child);
    while (!fs.statSync(path.join(tasks, `${id}.output`)).size) await Bun.sleep(5);
    return child;
  };
  const killed = (child) => new Promise((done) => { child.once("exit", done); process.kill(-child.pid, "SIGKILL"); });
  const tell = (agent, ...recs) => fs.appendFileSync(path.join(sub, `agent-${agent}.jsonl`), recs.map((r) => `${JSON.stringify(r)}\n`).join(""));
  const over = (s, text = "I answer when they are well.") => says(s, [{ type: "text", text }], { stop_reason: "end_turn" });
  /** One that started this command, which got this id, and ended its turn. */
  const helper = (agent, id, command, { name = "Bash", result = { backgroundTaskId: id } } = {}) => {
    fs.writeFileSync(path.join(sub, `agent-${agent}.meta.json`), JSON.stringify({ description: agent, finished: true }));
    tell(agent, hears(0, "Do it."), says(1, [use(name, { command, description: "Paint the fence", run_in_background: true }, `${agent}1`)]), { ...hears(2, [{ type: "tool_result", tool_use_id: `${agent}1`, content: "Command running in background" }]), toolUseResult: result }, over(3));
  };
  const how = async (agent, from = its) => { const a = (await from.list()).find((x) => x.id === agent); return a && [a.state, a.ended_at, a.now, idleOf({ data: { agent } }, { agents: [a], terminals: [] })?.why ?? null]; };
  const DONE = ["done", stamp(3), "I answer when they are well.", "Its agent finished"], TESTS = ["working", null, "Its tests are still running.", null];
  try {
    helper("tests", "b1", "cd web/app && bun test src"); const one = await begins("b1");
    assert.deepEqual(await how("tests"), TESTS, "its tests run, so nobody says that it finished");
    time += 3 * 3_600_000;
    assert.deepEqual(await how("tests"), TESTS, "for as long as they run");
    await killed(one);
    assert.deepEqual(await how("tests"), DONE, "killed, and it does not go on: it finished, and when that was");
    helper("build", "b2", "bun run build"); const two = await begins("b2");
    assert.equal((await how("build"))[2], "Its build is still running.");
    // Claude Code says that it ended, and wakes the helper. What the command left running is nobody's work
    tell("build", { ...hears(9, "x"), message: { content: "<task-notification>\n<task-id>b2</task-id>\n<status>completed</status>\n</task-notification>" } });
    assert.deepEqual((await how("build")).slice(0, 2), ["quiet", null], "it goes on");
    tell("build", over(10));
    assert.deepEqual(await how("build"), ["done", stamp(10), "I answer when they are well.", "Its agent finished"]);
    await killed(two);
    // Whatever nobody can name counts as well, and its silence is said as of everybody
    time = T0 + 5000;
    helper("other", "b3", "./harbour.sh"); const three = await begins("b3");
    assert.deepEqual(await how("other"), ["working", null, "Something it started still runs.", null], "the name it gave the command says nothing");
    time += 6 * 60_000;
    assert.deepEqual(await how("other"), ["quiet", null, "Something it started still runs.", null]);
    for (let i = 0; i < 9; i++) { helper(`later${i}`, `c${i}`, "bun test"); fs.utimesSync(path.join(sub, `agent-later${i}.jsonl`), Date.now() / 1000 + 9, Date.now() / 1000 + 9); }
    assert.equal((await how("other"))?.[0], "quiet", "also when many others finished since");
    assert.equal((await how("later1"))[3], "Its agent finished", "nothing runs under that name");
    await killed(three);
    assert.equal(await how("other"), undefined, "over, and one of the older ones");
    for (let i = 2; i < 9; i++) for (const end of [".jsonl", ".meta.json"]) fs.rmSync(path.join(sub, `agent-later${i}${end}`));
    // Somebody stopped it
    helper("stopped", "b4", "bun test"); const four = await begins("b4");
    tell("stopped", hears(4, [{ type: "text", text: "[Request interrupted by user]" }]));
    assert.deepEqual([(await how("stopped"))[0], (await how("stopped"))[3]], ["failed", "Its agent stopped"]);
    await killed(four);
    // One that only listens is not at work, and what nobody can know raises no alarm
    look = async (ids) => new Map(ids.map((id) => [id, { listens: true }]));
    assert.deepEqual(await how("later1", asked), DONE, "it only listens");
    look = async (ids) => new Map(ids.map((id) => [id, { listens: false }]));
    assert.deepEqual(await how("later1", asked), DONE, "between two waits it is still the same listening");
    const nobody = crewOf({ runs: async () => null });
    assert.deepEqual(await how("later1", nobody), ["quiet", null, "I answer when they are well.", null], "nobody can tell on this computer");
    nobody.close();
    // A watch has no file, but an end: Claude Code ends it then, and wakes the helper
    helper("watch", "m1", "tail -f log", { name: "Monitor", result: { taskId: "m1", timeoutMs: 1_800_000, persistent: false } });
    time = T0 + 60_000;
    tell("watch", { ...hears(4, "x"), message: { content: "<task-notification>\n<task-id>m1</task-id>\n<event>a line</event>\n</task-notification>" } }, over(5));
    assert.deepEqual((await how("watch")).slice(0, 2), ["quiet", null], "one line of it is not its end");
    time = T0 + 1_803_000;
    assert.equal((await how("watch"))[3], "Its agent finished");
  } finally {
    for (const c of alive) try { process.kill(-c.pid, "SIGKILL"); } catch {}
    its.close(); asked.close();
    fs.rmSync(at, { recursive: true, force: true });
  }
}

// ---- The first agent of a session: there is no folder yet, and it is still seen within three seconds ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-first-"));
  let seen = null;
  const its = createCrew({ session: () => "s9", claudeDir: at, onEvent: () => { seen?.(); } });
  await its.list();
  its.watch();
  const sub = path.join(at, "projects", "-made-up", "s9", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  const heard = new Promise((done) => { seen = () => done(true); });
  fs.writeFileSync(path.join(sub, "agent-f.meta.json"), JSON.stringify({ description: "First" }));
  fs.writeFileSync(path.join(sub, "agent-f.jsonl"), `${JSON.stringify(says(1, [{ type: "text", text: "Here." }]))}\n`);
  assert.equal(await Promise.race([heard, Bun.sleep(3000).then(() => false)]), true, "it was not seen in time");
  its.close();
  fs.rmSync(at, { recursive: true, force: true });
}
console.log("ALL CREW TESTS PASSED");
