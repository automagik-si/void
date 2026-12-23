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
assert.deepEqual(states({ status: "working" }, { status: "blocked" }, { status: { state: "blocked" } }, { status: { state: "error" } }, { status: null }, { status: { state: "done" } }, { status: { state: "done" }, records: { a: { state: "working" } } }),
  [["working", null], ["idle", "blocked"], ["idle", "blocked"], ["idle", "error"], ["idle", null], ["done", null], ["working", null]]);
console.log("hc-live.test.mjs: all passed");
process.exit(0);
