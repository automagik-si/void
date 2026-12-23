import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCrew, previewOf } from "./crew.mjs";

// ---- The preview address ----
const own = [7001, 7002];
assert.equal(previewOf("Look:\nPreview: http://127.0.0.1:5173/app\ndone", own), "http://127.0.0.1:5173/app");
assert.equal(previewOf("Preview: http://localhost:3000/a\n**Preview:** `http://localhost:3001/b`.", own), "http://localhost:3001/b", "the last one counts");
for (const bad of ["https://127.0.0.1:5173/", "http://127.0.0.1/", "http://10.0.0.1:5173/", "http://127.0.0.1.example.com:5173/", "http://127.0.0.1:5173@example.com:80/", "http://user@127.0.0.1:5173/", "http://127.0.0.1:7001/", "file:///etc/passwd"]) {
  assert.equal(previewOf(`Preview: ${bad}`, own), null, bad);
}
assert.equal(previewOf("I would write Preview: http://127.0.0.1:5173/ there", own), null, "only a line of its own");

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
    id: "aaa", title: "Build aaa", type: "builder", model: "made-up-model", state: "working", started_at: stamp(0), ended_at: null, last_at: stamp(5),
    doing: "Run the tests", tool_calls: 3, steps: [{ title: "Draw it", state: "active" }], preview_url: "http://127.0.0.1:5173/x", checks: { run: 0, failed: 0, last_failed: false }, talk: [], estimate: "about a minute", report: null,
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
  assert.equal((await crew.list())[0].doing, "Reading page.tsx");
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

// ---- Talk: what reached it by SendMessage, what it said after, and what the person wrote ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-crew-talk-"));
  const sub = path.join(at, "projects", "-made-up", "s1", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, "agent-t.meta.json"), JSON.stringify({ description: "Talk" }));
  const add = (rec) => fs.appendFileSync(path.join(sub, "agent-t.jsonl"), `${JSON.stringify(rec)}\n`);
  const origin = { kind: "coordinator" };
  // The two shapes Claude Code writes: a record of its own, and while the agent works an attachment.
  const woken = (s, words) => add({ ...hears(s, `The coordinator sent a message while you were working:\n${words}\n\nAddress this before completing your current task.`), isMeta: true, origin });
  const queued = (s, words) => add({ type: "attachment", timestamp: stamp(s), attachment: { type: "queued_command", prompt: words, origin, isMeta: true } });
  let wrote = [];
  const its = createCrew({ session: () => "s1", claudeDir: at, wrote: (id) => (id === "t" ? wrote : []) });
  const agent = async () => (await its.list())[0];
  const wrote_at = (s, text) => wrote.push({ text, ts: stamp(s) });

  add(hears(0, "Do the thing."));
  add(says(1, [{ type: "text", text: "All done." }], { stop_reason: "end_turn" }));
  assert.equal((await agent()).state, "done");
  wrote_at(2, "which  colour?");
  assert.deepEqual((await agent()).talk, [{ at: stamp(2), words: "which  colour?", said: "", from: "you", delivered: false }], "on its way");
  woken(3, "which colour?");
  let a = await agent();
  assert.deepEqual([a.state, a.report], ["working", null], "a message wakes an ended agent");
  assert.deepEqual(a.talk, [{ at: stamp(3), words: "which  colour?", said: "", from: "you", delivered: true }]);
  add(says(4, [{ type: "text", text: "Blue." }]));
  assert.equal((await agent()).talk[0].said, "Blue.");
  queued(5, "Also check the tests.");
  add({ type: "attachment", timestamp: stamp(5), attachment: { type: "queued_command", prompt: "a task ended", origin: { kind: "task-notification" } } });
  add(says(6, [{ type: "text", text: "Checking." }]));
  for (let i = 0; i < 5; i++) add(says(7 + i, [{ type: "text", text: `step ${i}` }]));
  add(says(20, [use("SubagentHandback", { message: "Tests pass." })]));
  a = await agent();
  assert.deepEqual(a.talk.map((t) => [t.from, t.words, t.said]), [["you", "which  colour?", "Blue."], ["copilot", "Also check the tests.", "Checking.\n\nstep 4\n\nTests pass."]]);

  // Only the last few, each cut short. The same words again count only once they arrive again.
  wrote_at(30, "which colour?");
  assert.deepEqual((await agent()).talk.at(-1), { at: stamp(30), words: "which colour?", said: "", from: "you", delivered: false });
  for (let i = 0; i < 8; i++) queued(40 + i, `${i} ${"x".repeat(9000)}`);
  a = await agent();
  assert.equal(a.talk.length, 5);
  assert.ok(a.talk.every((t) => t.words.length <= 2000));
  its.close();
  fs.rmSync(at, { recursive: true, force: true });
}
