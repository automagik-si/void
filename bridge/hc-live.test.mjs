/** The one stream of `hc`: begins with everything, tells each change, and says so when it is silent. `bun bridge/hc-live.test.mjs` */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createHcLive } from "./hc-live.mjs";
import { hcTerminalStates } from "./matrix-backend.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(is, what) { for (const end = Date.now() + 3000; Date.now() < end; await wait(5)) if (is()) return; assert.fail(`not in time: ${what}`); }
const children = [];
const start = () => { const c = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill() { c.stdout.end(); c.emit("close"); } }); children.push(c); return c; };
const say = (o) => children.at(-1).stdout.write(`${JSON.stringify(o)}\n`), event = (terminal, type, data) => say({ jsonrpc: "2.0", method: "event", params: { terminal, type, data, seq: 1 } });
const heard = [], seen = { beats: 0, away: 0, all: [] };
const live = createHcLive({ start, silentMs: 80, againMs: 10, onChange: (t, b) => heard.push([(t ?? b).address, t ? t.status?.state ?? null : "gone", b?.status?.state ?? null]), onAll: (all) => seen.all.push(all.length), onBeat: () => seen.beats++, onAway: () => seen.away++ });
const took = () => heard.splice(0);

assert.equal(live.all(), null, "nothing is known before it says something");
say({ seq: 1, terminals: [{ address: "t1", state: "live", name: "lead", argv: ["a", "secret"], status: { state: "working" } }, { address: "t2", state: "exited" }] });
await until(() => live.all(), "the beginning");
assert.deepEqual([took(), seen.all], [[["t1", "working", null]], [1]]);
assert.ok(!JSON.stringify(live.all()).includes("secret"), "how a program was started is not kept");
event("t1", "status", { status: { state: "blocked", kind: "permission", msg: "approve Bash: ls" }, status_ms: 5 });
event("t1", "turn", { state: "blocked", turn: 3 });
event("ryzen/t9", "created", { address: "ryzen/t9", state: "live", name: "far", status: null });
event("ryzen/t9", "finished", { exit_code: 0 });
event("t5", "title", { title: "of one that is not known" });
await until(() => heard.length === 4, "the changes");
assert.deepEqual(took(), [["t1", "blocked", "working"], ["t1", "blocked", "blocked"], ["ryzen/t9", null, null], ["ryzen/t9", "gone", null]]);
assert.deepEqual([live.get("t1").turn, live.get("t1").status.msg, live.get("t1").name, live.get("ryzen/t9"), live.all().length], [3, "approve Bash: ls", "lead", null, 1]);
// Claude Code goes on saying "working" after its turn, with other words: since when that is so, only who heard it knows
const app = "claude-code", over = (n) => ({ status: { app, state: "working", msg: `${n} shell${n > 1 ? "s" : ""} still running` }, status_ms: 5 }), from = Date.now();
event("t1", "status", over(2));
await until(() => live.get("t1").over_ms >= from, "the end of its turn");
const at = live.get("t1").over_ms;
await wait(5);
event("t1", "status", over(1));
event("t1", "title", { title: "x" });
await until(() => live.get("t1").title === "x", "the title");
assert.equal(live.get("t1").over_ms, at, "one of them ended, and its turn is as long over");
event("t1", "status", { status: { app, state: "working", msg: "Waiting for a message" }, status_ms: 5 });
await until(() => live.get("t1").over_ms === null, "another turn");
event("t1", "status", { status: { state: "blocked", kind: "permission", msg: "approve Bash: ls" }, status_ms: 5 });
await until(() => live.get("t1").status.state === "blocked", "as before");
took();
// After a gap everything comes again: what is not in it is gone
say({ method: "missed", params: { seq: 9, terminals: [{ address: "t4", state: "live", status: { state: "idle" } }] } });
await until(() => heard.length === 2, "the new whole");
assert.deepEqual(took(), [["t1", "gone", "blocked"], ["t4", "idle", null]]);
say({ method: "heartbeat", params: {} });
await until(() => seen.beats === 1, "a sign of life");
// Silent: it is started anew, and until it speaks nothing is known
await until(() => children.length === 2, "a new stream");
assert.deepEqual([seen.away, live.all(), live.get("t4")], [1, null, null]);
say({ seq: 1, terminals: [{ address: "t4", state: "live", status: { state: "idle" } }] });
await until(() => live.get("t4"), "it is back");
live.close();
const n = children.length;
await wait(60);
assert.equal(children.length, n, "closed is closed");
// How the board hears of them, from the stream as from `hc ls`
const states = (...rows) => hcTerminalStates({ terminals: rows.map((r, i) => ({ address: `t${i}`, ...r })) }).map((t) => [t.state, t.stands ?? null]);
assert.equal(hcTerminalStates({ terminals: [{ address: "t1", status: "idle", status_ms: 1234 }] })[0].since, 1234, "and since when");
assert.deepEqual(states({ status: "working" }, { status: "blocked" }, { status: { state: "blocked" } }, { status: { state: "error" } }, { status: null }, { status: { state: "done" } }, { status: { state: "done" }, records: { a: { state: "working" } } }),
  [["working", null], ["idle", "blocked"], ["idle", "blocked"], ["idle", "error"], ["idle", null], ["done", null], ["working", null]]);
// Who only listens is not at work: its turn is over, one thing runs beneath it, and an overseer there holds op wait open
{
  const job = (title) => ({ app, state: "working", title }), one = { a: job("Run the tests") }, two = { ...one, b: job("Listen in Void") }, done = { status: { app, state: "done" }, status_ms: 7 };
  const row = (t, waits) => { const { state, stands: is, since } = hcTerminalStates({ terminals: [{ address: "t1", ...t }] }, (a) => (a === "t1" ? waits : null))[0]; return [state, is ?? null, since ?? null]; };
  for (const [t, waits, is, what] of [
    [{ ...done, records: one }, "open", ["done", "listens", 7], "whatever the agent called it"],
    [{ ...over(1), records: one, over_ms: 9 }, "open", ["done", "listens", 9], "the word alone says working"],
    [{ ...over(1), records: one }, "open", ["done", "listens", null], "nobody heard when its turn ended, and nobody says when it began to work"],
    [{ ...done, records: one }, null, ["working", null, 7], "tests of its own: nobody there listens"],
    [{ ...over(1), records: one }, null, ["working", null, 5], "the same, said in the other way"],
    [{ ...done, records: two }, "open", ["working", null, 7], "it listens, and something else runs"],
    [{ ...over(2), records: one }, "open", ["working", null, 5], "also when not each of them has a record"],
    [{ ...done, records: one }, "unclear", ["done", "background", 7], "Void just began, and does not know yet who listens"],
    [{ ...done, records: two }, "unclear", ["working", null, 7], "at most one of two is a listening"],
    [{ ...done, records: {} }, "open", ["done", null, 7], "nothing runs beneath it"],
    [{ status: { app, state: "working" }, status_ms: 5, records: one }, "open", ["working", null, 5], "it is in a turn, and its listening goes on"],
    [{ status: { app, state: "working", msg: "Say that 1 shell still running is fine" }, status_ms: 5, records: one }, "open", ["working", null, 5], "words of the agent"],
    [{ status: { app: "other", state: "working" }, status_ms: 5 }, "open", ["idle", "unsaid", null], "a program that does not say what runs beneath it"],
    [{ status: { app: "other", state: "working" }, status_ms: 5 }, null, ["working", null, 5], "and does not listen"],
    [{ status: "working" }, "open", ["idle", "unsaid", null], "nor does `hc ls`"],
    [{ status: { app, state: "blocked", kind: "question" }, status_ms: 5, records: one }, "open", ["idle", "blocked", 5], "a question comes first"],
  ]) assert.deepEqual(row(t, waits), is, what);
}
console.log("hc-live.test.mjs: all passed");
process.exit(0);
