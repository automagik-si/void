import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GAP_CAP_MS, blank, createEstimates, estimate, fold, kindOf, progressOf, readLines } from "./estimate.mjs";

const MIN = 60_000;
const T0 = Date.parse("2026-01-01T00:00:00Z");
const stamp = (min) => new Date(T0 + min * MIN).toISOString();
const user = (min) => JSON.stringify({ type: "user", timestamp: stamp(min), message: { content: "go" } });
const said = (min, more = {}) => JSON.stringify({ type: "assistant", timestamp: stamp(min), message: { model: "claude-made-up-1", stop_reason: "tool_use", content: [{ type: "tool_use" }], ...more } });
const answer = (min) => said(min, { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] });

// ---- One transcript, line by line ----
const s = [user(0), said(2), "not json", JSON.stringify({ type: "attachment" }), said(62), answer(63)].reduce(fold, blank());
assert.equal(s.active, 2 * MIN + GAP_CAP_MS + MIN, "an hour of silence counts for five minutes");
assert.deepEqual([s.tools, s.model, s.ended], [2, "claude-made-up-1", true]);
assert.equal(fold(s, user(64)).ended, false, "asked again, it is not finished");
assert.equal(kindOf("plugin:Reviewer"), "reviewer");
assert.equal(kindOf(undefined), "");

// ---- The guess ----
const history = (kind, ...minutes) => minutes.map((m) => ({ kind, active: m * MIN }));
const spread = (kind, from, step, n) => history(kind, ...Array.from({ length: n }, (_, i) => from + i * step));
const quick = spread("scout", 1, 0.1, 20); // 1 to 2.9 min
const slow = spread("builder", 20, 1, 40); // 20 to 59 min
const both = [...quick, ...slow];
const at = (type, min, list = both) => estimate(list, { type, elapsed: min * MIN });

assert.equal(estimate([], { type: "scout", elapsed: 0 }), null);
assert.equal(at("scout", NaN), null);
assert.equal(at("scout", 0, quick.slice(0, 3)).words, "Too early to say");
assert.deepEqual([at("scout", 0).low_ms, at("scout", 0).high_ms, at("scout", 0).words], [1 * MIN, 3 * MIN, "1 to 3 min more"]);
assert.equal(at("plugin:scout", 0).words, "1 to 3 min more");
assert.equal(at("builder", 0).words, "20 to 60 min more", "its own kind, not all of them");
assert.equal(at("builder", 30).words, "3 to 30 min more", "only those still at work after 30 min count");
assert.match(at("builder", 30).why, /^From 29 earlier builder agents still at work after 30 min of work\./);
assert.equal(at("builder", 51).words, "Longer than most: 1 to 10 min more");
const past = at("builder", 58);
assert.deepEqual([past.words, past.low_ms, past.high_ms], ["Longer than most", null, null], "too few lasted this long for a number");
assert.equal(at("scout", 10).words, "Longer than most: 10 to 45 min more", "past its own kind, the others still say something");
assert.match(at("scout", 10).why, /agents of all kinds/);
assert.match(at("stranger", 0).why, /agents of all kinds/);
const wild = history("wild", 1, 2, 3, 5, 10, 60, 120, 240, 300, 400);
assert.deepEqual([at("wild", 0, wild).words, at("wild", 0, wild).high_ms], ["Too early to say", null]);
assert.equal(at("long", 0, spread("long", 62, 2, 20)).words, "1 to 2 h more");

// ---- With results, what is ready says how far the agent is ----
const got = (min, ready, of, list = both) => estimate(list, { type: "builder", elapsed: min * MIN, ready, of });
assert.deepEqual(got(30, 0, 4), at("builder", 30), "nothing ready says no more than before");
assert.deepEqual([got(20, 2, 4).words, got(20, 2, 4).low_ms, got(20, 2, 4).high_ms], ["10 to 45 min more", 10 * MIN, 45 * MIN]);
assert.equal(got(20, 2, 4).why, "2 of 4 results are ready after 20 min of work. From that pace; time spent waiting is not counted.");
assert.equal(got(30, 3, 4, []).words, "5 to 20 min more", "no earlier agent is needed for it");
assert.deepEqual(got(30, 1, 7), at("builder", 30), "a pace that says too little leaves the answer as it was");
assert.deepEqual(got(0, 1, 4), at("builder", 0), "no pace before a minute of work");
assert.deepEqual([got(30, 4, 4).words, got(30, 4, 4).low_ms, got(30, 4, 4).high_ms], ["All results are ready", null, null]);

// Which results an agent has: those of the unfinished tasks that name it, by id or title.
const task = (agent, state, ...states) => ({ data: { agent, state, results: states.map((s) => ({ state: s })) } });
const tasks = [task("a1", "now", "shown", "open"), task(["t9", { id: "Build it", as: "B" }], "you", "checked"), task("a1", "done", "open"), task("other", "now", "open"), task("a1", "now")];
assert.deepEqual(progressOf(tasks, { id: "a1", title: "Build it" }), { ready: 2, of: 3 });
assert.equal(progressOf(tasks, { id: "zz", title: "None" }), null);

// ---- Records on disk, and the cache ----
const home = fs.mkdtempSync(path.join(os.tmpdir(), "void-estimate-"));
const projectsDir = path.join(home, "projects"), cacheFile = path.join(home, "state", "estimates.json");
const folder = path.join(projectsDir, "-made-up-project", "session-1", "subagents");
fs.mkdirSync(folder, { recursive: true });
const file = (id, ext) => path.join(folder, `agent-${id}.${ext}`);
const agent = (id, lines, meta = {}) => {
  fs.writeFileSync(file(id, "meta.json"), JSON.stringify({ agentType: "builder", description: "secret words", ...meta }));
  fs.writeFileSync(file(id, "jsonl"), lines.map((l) => `${l}\n`).join(""));
};
for (let i = 0; i < 10; i++) agent(`done${i}`, [user(0), said(1), ...Array.from({ length: 9 }, (_, k) => said(2 + k * 2)), answer(20 + i)], i % 2 ? { finished: true } : {});
agent("running", [user(0), said(1)]);
agent("cut", [user(0), said(1, { stop_reason: "stop_sequence" })].map((l) => l.replace('"type":"assistant"', '"type":"assistant","isApiErrorMessage":true')), { finished: true });

const read = [];
await readLines(file("running", "jsonl"), 0, (l) => read.push(l));
assert.equal(read.length, 2);
const big = path.join(home, "big.jsonl");
fs.writeFileSync(big, `${"x".repeat(700_000)}\nshort\nhalf`);
const lines = [];
const stopped = await readLines(big, 0, (l) => lines.push(l.length));
assert.deepEqual([lines, stopped], [[700_000, 5], 700_007], "long lines come whole, a half line waits");

const later = Date.now() + 60 * MIN; // long after the files were written
const estimates = createEstimates({ projectsDir, cacheFile, now: () => later });
assert.equal(estimates.guess({ type: "builder", started_at: later }), null, "nothing read yet");
await Promise.all([estimates.refresh(), estimates.refresh()]);
const worked = (min, more = {}) => ({ type: "builder", started_at: later - min * MIN, last_at: later, ...more });
assert.match(estimates.guess(worked(0)).why, /^From 10 earlier builder agents/, "the running and the cut off one do not count");
assert.equal(estimates.guess(worked(0)).words, "20 to 30 min more");
assert.equal(estimates.guess(worked(600, { active_ms: 0 })).words, "20 to 30 min more", "working time beats the clock");
assert.equal(estimates.guess({ type: "builder", started_at: new Date(later).toISOString() }).words, "20 to 30 min more");
assert.equal(
  estimates.guess({ type: "builder", started_at: later - 600 * MIN, last_at: later - 590 * MIN }).words,
  estimates.guess(worked(15)).words,
  "ten working minutes and a long silence count as fifteen",
);

const cache = fs.readFileSync(cacheFile, "utf8");
assert.doesNotMatch(cache, /secret|made-up-project|session-1|running|done\d/, "numbers only");
assert.match(createEstimates({ projectsDir, cacheFile }).guess(worked(0))?.words ?? "not loaded yet", /not loaded yet/);

// Only what was added is read; what Claude Code deletes is remembered.
const offsets = () => Object.values(JSON.parse(fs.readFileSync(cacheFile, "utf8")).agents).map((a) => [a.offset, a.tools]);
fs.appendFileSync(file("running", "jsonl"), `${said(3)}\n${answer(30)}\n`);
for (let i = 0; i < 5; i++) fs.rmSync(file(`done${i}`, "meta.json"));
const again = createEstimates({ projectsDir, cacheFile, now: () => later });
await again.refresh();
assert.match(again.guess(worked(0)).why, /^From 11 earlier builder agents/);
assert.ok(offsets().some(([offset, tools]) => offset === fs.statSync(file("running", "jsonl")).size && tools === 2), "added lines are counted once");

// A cache that cannot be read is made again.
fs.writeFileSync(cacheFile, "{");
const fresh = createEstimates({ projectsDir, cacheFile, now: () => later });
await fresh.refresh();
assert.equal(fresh.guess(worked(0)).why, "Only 6 finished agents on record.", "from the disk alone, the deleted ones are gone");
fs.rmSync(home, { recursive: true, force: true });
console.log("estimate ok");
