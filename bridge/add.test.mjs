/**
 * Adding a device or a person: what the network says to the owner's page, and to nobody else (plugins/add). The real bridge, with a made-up `tailscale`.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { network } from "../plugins/add/network.mjs";

const peer = (name, UserID, more) => ({ DNSName: `${name}.tail.example.`, HostName: name, UserID, OS: "linux", Online: true, ...more });
const STATUS = { BackendState: "Running", Self: peer("here", 1), User: { 1: { ID: 1, LoginName: "ada@example.test", DisplayName: "Ada" }, 2: { ID: 2, LoginName: "bob@example.test", DisplayName: "Bob Stone" }, 3: { ID: 3, LoginName: "tagged-devices", DisplayName: "Tagged Devices" }, 4: { ID: 4, LoginName: "abe@example.test" } },
  Peer: { a: peer("rack", 3, { Tags: ["tag:server"] }), b: peer("shed", 1, { Online: false }), c: peer("attic", 1), d: peer("bobs", 2), e: peer("phone", 1, { OS: "android" }), f: peer("mini", 1, { OS: "macOS" }) } };
const says = await network(async () => JSON.stringify(STATUS));
assert.deepEqual(says, { ok: true, known: true, people: [{ name: "abe@example.test", login: "abe@example.test" }, { name: "Bob Stone", login: "bob@example.test" }],
  computers: [{ name: "attic", on: true }, { name: "mini", on: true }, { name: "rack", on: true }, { name: "shed", on: false }] }, "not the owner, no tag, nobody else's computer, no phone");
for (const status of ["", "{}", "nonsense", JSON.stringify({ ...STATUS, BackendState: "Stopped" })]) assert.equal((await network(async () => status)).known, false);
assert.equal((await network(async () => { throw new Error("no tailscale"); })).known, false);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-add-test-")), state = path.join(dir, "state"), bin = path.join(dir, "bin");
for (const d of [state, bin]) fs.mkdirSync(d);
const who = (id, role) => ({ id, name: id, role, kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 });
fs.writeFileSync(path.join(state, "human_sessions.json"), JSON.stringify({ ["a".repeat(32)]: who("owner", "owner"), ["b".repeat(32)]: who("bob", "admin"), ["c".repeat(32)]: who("eve", "collaborator") }));
fs.writeFileSync(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", messages: [] }));
fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify(STATUS));
fs.writeFileSync(path.join(bin, "tailscale"), `#!/bin/sh\n[ "$1 $2" = "status --json" ] && cat ${dir}/status.json\n`, { mode: 0o755 });
const port = await new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); }), here = `http://127.0.0.1:${port}`;
const bridge = spawn(process.execPath, [path.join(import.meta.dirname, "void-bridge.mjs")], { stdio: "ignore", env: { ...process.env, HOME: dir, PATH: `${bin}:${process.env.PATH}`, VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_PUBLIC_ORIGIN: "", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: "http://127.0.0.1:1", VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_AWAY_ORIGIN: "", VOID_AWAY_LOGIN: "", VOID_AWAY_DEVICES: "" } });
try {
  for (const end = Date.now() + 60_000; !(await fetch(`${here}/health`).catch(() => null))?.ok;) { assert.ok(bridge.exitCode === null && Date.now() < end, "the bridge did not start"); await Bun.sleep(50); }
  const page = (sid, more) => ({ "content-type": "application/json", origin: here, ...(sid && { cookie: `void_session=${sid.repeat(32)}` }), ...more });
  const get = async (sid, route = "/api/add/network", more) => { const r = await fetch(here + route, { headers: page(sid, more) }), text = await r.text(); return { status: r.status, text, headers: r.headers }; };
  const told = await get("a");
  assert.deepEqual(JSON.parse(told.text), says);
  assert.equal(told.headers.get("cache-control"), "no-store");
  for (const sid of ["b", "c", null]) { const r = await get(sid); assert.ok(r.status >= 400 && !/bob@|attic/.test(r.text), `not the owner: ${sid}`); }
  assert.notEqual((await get("a", undefined, { origin: "https://evil.example" })).headers.get("access-control-allow-origin") ?? "", "https://evil.example", "another website's page cannot read it");
  const op = async (actor, name, params) => (await (await fetch(`${here}/mcp?${actor}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "void_view", arguments: { op: name, params } } }) })).json()).result?.structuredContent;
  // ---- Asked by the copilot, opened by the owner's press ----
  const COPILOT = "actor=copilot-claude&role=copilot", post = async (sid, body, more) => { const r = await fetch(`${here}/api/add`, { method: "POST", headers: page(sid, more), body: JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  for (const [name, params] of [["add_device", {}], ["add_person", { who: "Bob" }]]) assert.equal((await op("actor=somebody", name, params)).ok, false, `${name} by another agent`);
  assert.deepEqual(JSON.parse((await get("a", "/api/add")).text), { ok: true, asks: [] });
  for (const params of [{}, { who: " " }, { who: "x".repeat(101) }, { who: "Bob", days: 365 }]) assert.match((await op(COPILOT, "add_person", params)).error, /^bad_/, JSON.stringify(params));
  const bob = await op(COPILOT, "add_person", { who: " Bob  Stone", days: 30, role: "admin" });
  assert.ok(bob.ok, JSON.stringify(bob));
  assert.ok(!/bob@example/.test(JSON.stringify(bob)), "an agent gets no name of the network");
  assert.equal((await op(COPILOT, "add_person", { who: "Bob Stone" })).id, bob.id, "asked again");
  assert.deepEqual(JSON.parse((await get("a", "/api/add")).text).asks, [{ id: bob.id, what: "person", who: "Bob Stone", days: 7 }], "never what they may do");
  for (const sid of ["b", "c", null]) assert.ok((await get(sid, "/api/add")).status >= 400 && (await post(sid, { id: bob.id, yes: true })).status >= 400, `not the owner: ${sid}`);
  assert.ok((await post("a", { id: bob.id, yes: true }, { origin: "https://evil.example" })).status >= 400);
  assert.equal((await post("a", { id: bob.id })).ok, false, "neither yes nor no");
  assert.equal((await post("a", { id: bob.id, yes: true })).ok, true);
  assert.equal((await post("a", { id: bob.id, yes: true })).status, 409, "pressed twice");
  assert.deepEqual(JSON.parse((await get("a", "/api/people")).text).people ?? [], [], "and nobody is invited by it");
  assert.ok(!fs.readdirSync(state, { recursive: true, withFileTypes: true }).some((f) => f.isFile() && /attic|bob@example/.test(fs.readFileSync(path.join(f.parentPath, f.name), "utf8"))), "nothing of it is kept");
  await fetch(`${here}/api/plugins/toggle`, { method: "POST", headers: page("a"), body: JSON.stringify({ id: "add", enabled: false }) });
  assert.equal((await get("a")).status, 404, "turned off");
  console.log("add.test.mjs: ok");
} finally {
  await new Promise((done) => { bridge.on("exit", done); bridge.kill("SIGKILL"); });
  fs.rmSync(dir, { recursive: true, force: true });
}
