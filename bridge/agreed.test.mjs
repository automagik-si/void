/**
 * A setting that deletes for good counts only after the owner's own press (agreed.mjs). First the rule by itself, then the real kernel
 * and the real bridge with a record of forty days ago: whoever writes the setting, and however often Void starts, nothing goes before.
 * Needs a kernel binary: VOID_KERNEL_BIN, or kernel/target/release/void-kernel.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createAgreed } from "./agreed.mjs";
import { CHOICES, settingOf, settings } from "./settings.mjs";
import { createThings } from "./things.mjs";

const root = path.resolve(import.meta.dirname, ".."), kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel"), DAY = 86_400_000;
assert.ok(fs.existsSync(kernelBin), "build void-kernel first");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-agreed-"));

// ---- The rule is in the setting itself ----
const marked = Object.keys(CHOICES).filter((name) => CHOICES[name].deletes);
assert.deepEqual(marked, ["history_days", "world_history_days"]);
for (const [name, { description, deletes, default: standard }] of Object.entries(CHOICES)) {
  assert.equal(Boolean(deletes), /delet|for good|forget|remember/i.test(description), `${name}: what deletes says so to the copilot, and is marked`);
  if (!deletes) continue;
  assert.equal(standard, null, `${name}: nobody said anything, so nothing goes`);
  assert.match(description, /press/, `${name}: the copilot reads that it only asks`);
  const { ask, goes, stays } = deletes(30);
  assert.ok(/30 days\?$/.test(ask) && /\{day\}.*goes for good/.test(goes) && /30 days/.test(stays), name);
}
assert.match(CHOICES.world_history_days.deletes(1).goes, /for everybody in it/);
assert.ok(!Object.values(settings.kinds.settings.schema.properties).some((c) => "deletes" in c), "the world's own schema stays one the kernel knows");
assert.equal(createThings({ kernelUrl: "http://world" }).setting("history_days"), null, "whoever forgot to ask for the press deletes nothing");

{
  let clock = Date.parse("2026-12-23T15:00:00Z"), keeper = false, broken = false;
  const file = path.join(dir, "agreed.json"), told = [], wish = {}, changes = [];
  const make = () => createAgreed({ file, now: () => clock, applies: (name) => name !== "world_history_days" || keeper, wish: (name) => wish[name] ?? null, change: async (data) => { if (broken) return { ok: false, message: "off" }; changes.push(data); Object.assign(wish, data); return { ok: true }; }, tell: (t) => told.push(t) });
  let a = make();
  const names = () => a.stand().asks.map((q) => [q.name, q.days]), press = (more) => a.press({ name: "history_days", days: 30, before: clock - 30 * DAY + 1000, yes: true, ...more });
  assert.deepEqual([a.of("history_days", null), names()], [null, []]);
  wish.history_days = 30;
  assert.deepEqual([a.of("history_days", 30), names()], [null, [["history_days", 30]]], "the first number is a question");
  for (const bad of [{ days: 7 }, { days: undefined }, { yes: "yes" }, { yes: undefined }, { name: "run_every_minutes" }, { name: "constructor" }, { name: undefined }, { before: undefined }, { before: "x" }, { before: clock - 30 * DAY - 1 }]) assert.equal((await press(bad)).ok, false, JSON.stringify(bad));
  assert.deepEqual([a.of("history_days", 30), names().length], [null, 1], "none of these is the press");
  clock += 400 * DAY;
  a = make();
  assert.deepEqual([a.of("history_days", 30), names().length], [null, 1], "neither time nor a start answers it");
  assert.equal((await press()).ok, true);
  assert.deepEqual([a.of("history_days", 30), names(), make().of("history_days", 30)], [30, [], 30]);
  assert.equal((await press()).status, 409, "pressed twice");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  wish.history_days = 7;
  assert.deepEqual([a.of("history_days", 7), names()], [30, [["history_days", 7]]], "shorter is a question, and what was agreed goes on");
  assert.equal((await press({ days: 7, before: clock - 7 * DAY + 1000, yes: false })).ok, true);
  assert.deepEqual([changes.at(-1), a.of("history_days", 30), names()], [{ history_days: 30 }, 30, []], "No puts back what holds");
  wish.history_days = 90;
  assert.deepEqual([a.of("history_days", 90), names()], [90, []], "longer needs no press");
  wish.history_days = 30;
  assert.deepEqual([a.of("history_days", 30), names().length], [90, 1], "and from there shorter is a question again");
  wish.history_days = null;
  assert.deepEqual([a.of("history_days", null), names()], [null, []], "for ever needs none, either");
  wish.history_days = 90;
  assert.deepEqual([a.of("history_days", 90), names().length], [null, 1]);
  broken = true;
  assert.equal((await press({ days: 90, before: clock - 90 * DAY + 1000, yes: false })).ok, false);
  assert.equal(names().length, 1, "a No that could not be written still stands as a question");
  Object.assign(wish, { history_days: null, world_history_days: 30 });
  assert.deepEqual([names(), a.of("world_history_days", 30)], [[], null], "who keeps no world is not asked about one, and it does not count");
  keeper = true;
  assert.deepEqual(names(), [["world_history_days", 30]]);
  assert.match(told.join("\n"), /said Yes[^\n]*\n[^\n]*said No/);
  fs.writeFileSync(file, "half a wor");
  assert.equal(make().of("history_days", 30), null, "a file that cannot be read agrees to nothing");
  fs.writeFileSync(file, JSON.stringify({ history_days: "1", world_history_days: -5 }));
  assert.deepEqual([make().of("history_days", 1), make().of("world_history_days", 1)], [null, null]);
  fs.rmSync(file);
}
console.log("1. the rule: ok");

// ---- The real one ----
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const [port, kernelPort] = [await freePort(), await freePort()], here = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`, state = path.join(dir, "state");
fs.mkdirSync(state);
const who = (id, role) => ({ id, name: id, role, kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 });
fs.writeFileSync(path.join(state, "human_sessions.json"), JSON.stringify({ ["a".repeat(32)]: who("owner", "owner"), ["b".repeat(32)]: who("bob", "admin"), ["c".repeat(32)]: who("eve", "collaborator") }));
fs.writeFileSync(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", messages: [] }));
const running = [], token = () => fs.readFileSync(path.join(state, "kernel/void-kernel.token"), "utf8").trim();
async function start(cmd, args, url, env) {
  const c = spawn(cmd, args, { env, stdio: "ignore" });
  c.done = new Promise((r) => c.on("exit", r));
  running.push(c);
  for (const end = Date.now() + 60_000; !(await fetch(`${url}/health`).catch(() => null))?.ok;) { assert.ok(c.exitCode === null && Date.now() < end, "it did not start"); await Bun.sleep(50); }
}
const stop = async () => { for (const c of running.splice(0).reverse()) { c.kill("SIGKILL"); await c.done; } };
const up = async () => {
  await start(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(state, "kernel")], kernelUrl, process.env);
  await start(process.execPath, [path.join(import.meta.dirname, "void-bridge.mjs")], here, { ...process.env, HOME: dir, PATH: "/usr/bin:/bin", VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_SPACES_DIR: path.join(dir, "spaces"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_PUBLIC_ORIGIN: "", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: kernelUrl, VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1" });
};
const again = async () => { await stop(); await up(); };
const call = async (sid, method, route, body, more) => { const r = await fetch(here + route, { method, headers: { "content-type": "application/json", origin: here, ...(sid && { cookie: `void_session=${sid.repeat(32)}` }), ...more }, body: body && JSON.stringify(body) }), text = await r.text(); let d = {}; try { d = JSON.parse(text); } catch {} return { ...d, code: r.status, text }; };
const op = async (name, params) => (await (await fetch(`${here}/mcp?actor=copilot-claude&role=copilot`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "void_view", arguments: { op: name, params } } }) })).json()).result?.structuredContent;
const choose = (data) => op("thing_put", { id: "settings", data }), asks = async () => (await call("a", "GET", "/api/agree")).asks;
const first = async () => (await (await fetch(`${kernelUrl}/events?last=1`, { headers: { authorization: `Bearer ${token()}` } })).json()).first_seq;
const until = async (what, get) => { for (const end = Date.now() + 25_000; Date.now() < end; await Bun.sleep(100)) if (await get().catch(() => false)) return; assert.fail(`not in time: ${what}`); };
const press = (sid, more, headers) => call(sid, "POST", "/api/agree", { name: "history_days", days: 30, before: Date.now() - 30 * DAY + 60_000, yes: true, ...more }, headers);
try {
  await up();
  await until("the settings are there", async () => (await op("thing_get", { id: "settings" })).ok);
  // What is chosen by asking: one word of two, or a number within its limits. Anything else is refused, and changes nothing.
  assert.equal((await choose({ copilot_renews: "when asked", session_tokens: 300_000 })).ok, true);
  for (const wrong of [{ copilot_renews: "never" }, { session_tokens: 50_000 }]) assert.equal((await choose(wrong)).ok, false, JSON.stringify(wrong));
  assert.deepEqual([undefined, "never", "when asked"].map((copilot_renews) => settingOf({ copilot_renews }, "copilot_renews")), ["by itself", "by itself", "when asked"]);
  assert.equal((await choose({ copilot_renews: null, session_tokens: null })).ok, true);
  assert.deepEqual(Object.keys((await op("thing_get", { id: "settings" })).data), ["title"], "and back to how it was");
  assert.equal((await op("thing_put", { id: "old-note", kind: "note", data: { text: "from forty days ago" } })).ok, true);
  await stop();
  const log = path.join(state, "kernel/void-kernel-log.jsonl");
  fs.writeFileSync(log, fs.readFileSync(log, "utf8").replace(/"occurred_at_ms":(\d+)/g, (_, ms) => `"occurred_at_ms":${ms - 40 * DAY}`));
  await up();

  // Whoever writes it, by whatever way, and whatever starts anew: it is a question.
  const put = await choose({ history_days: 30 });
  assert.equal(put.ok, true, JSON.stringify(put));
  await again();
  assert.equal(await first(), 1, "nothing goes before the press, also not at a start");
  assert.match(put.note, /press/, "the copilot hears that it only asked");
  assert.match((await op("thing_get", { id: "settings" })).waits, /history_days/, "and reads it later");
  const [q, ...more] = await asks();
  assert.deepEqual([q.name, q.days, more], ["history_days", 30, []]);
  assert.match(q.goes, /^Everything Void remembers from before \{day\} goes for good/);

  // Nobody else sees it or presses it.
  for (const sid of ["b", "c", null]) for (const r of [await call(sid, "GET", "/api/agree"), await press(sid)]) assert.ok(r.code >= 400 && !/remembers|history_days/.test(r.text), `not the owner: ${sid} ${r.text}`);
  assert.ok((await press("a", {}, { origin: "https://evil.example" })).code >= 400);
  for (const wrong of [{ days: 7 }, { before: undefined }, { before: Date.now() - 31 * DAY }, { yes: undefined }]) assert.equal((await press("a", wrong)).ok, false, JSON.stringify(wrong));
  assert.equal((await op("agree", { name: "history_days", days: 30, yes: true }))?.ok ?? false, false, "no tool presses it");
  await again();
  assert.deepEqual([await first(), (await asks()).length], [1, 1]);

  // No: it is as before. A way past the tools is a question just the same.
  assert.equal((await press("a", { yes: false })).ok, true);
  assert.deepEqual([await asks(), (await op("thing_get", { id: "settings" })).data.history_days], [[], undefined]);
  const direct = await call("a", "POST", "/api/kernel/objects", { id: "settings", kind: "settings", data: { title: "Settings", history_days: 30 }, actor_id: "owner" });
  assert.equal(direct.code, 200, direct.text);
  await until("the question", async () => (await asks()).length === 1);

  // Yes: it goes now, and what stands stays.
  assert.equal((await press("a")).ok, true);
  await until("what is old is gone", async () => (await first()) > 1);
  assert.equal((await op("thing_get", { id: "old-note" })).data.text, "from forty days ago");
  assert.deepEqual([await asks(), (await press("a")).code], [[], 409]);
  assert.equal((await choose({ history_days: null })).ok, true);
  assert.deepEqual(await asks(), []);
  // This space keeps no world: it is not asked about one, and its copilot hears why nothing happens.
  assert.match((await choose({ world_history_days: 30 })).note, /world/);
  assert.deepEqual(await asks(), []);
  console.log("2. in a real Void: ok");
} finally {
  await stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
