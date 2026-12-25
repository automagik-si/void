/**
 * A whole practice space, with the real kernel and the real bridge.
 * Needs a kernel binary: VOID_KERNEL_BIN, or kernel/target/release/void-kernel.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createKernel } from "./kernel.mjs";

const root = path.resolve(import.meta.dirname, "..");
const script = path.join(root, "scripts/practice-space.mjs");
const kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
assert.ok(fs.existsSync(kernelBin), "build void-kernel first");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "void-practice-"));
const dir = path.join(tmp, "space");
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const [port, kernelPort, otherPort] = [await freePort(), await freePort(), await freePort()];
const running = new Set();

function start(cmd, args) {
  const child = spawn(cmd, args, { env: { ...process.env, VOID_KERNEL_BIN: kernelBin }, stdio: ["ignore", "pipe", "pipe"] });
  running.add(child);
  child.err = "";
  child.stderr.on("data", (d) => (child.err += d));
  child.done = new Promise((resolve) => child.on("exit", (code) => { running.delete(child); resolve(code); }));
  return child;
}
async function space(...extra) {
  const child = start(process.execPath, [script, "--dir", dir, "--actor", "ada", "--actor", "bob", "--port", String(port), "--kernel-port", String(kernelPort), ...extra]);
  const line = await Promise.race([new Promise((r) => child.stdout.once("data", (d) => r(String(d)))), child.done.then(() => null)]);
  assert.ok(line, child.err);
  return { child, info: JSON.parse(line) };
}

const kernelUrl = `http://127.0.0.1:${kernelPort}`;
const world = createKernel({ url: kernelUrl, tokenFile: path.join(dir, "kernel", "void-kernel.token") });
const api = async (p, body) => (await world.fetch(kernelUrl + p, body ? { method: "POST", body: JSON.stringify(body) } : {})).json();
const events = async (since = 0) => (await api(`/events?since=${since}`)).events;

/** A small MCP client that signs in the way DIR/mcp-<actor>.json says. */
async function client(configFile, name) {
  const { url, headers } = JSON.parse(fs.readFileSync(configFile, "utf8")).mcpServers.void;
  const http = (method, body, extra = {}, target = url) =>
    fetch(target, { method, headers: { "Content-Type": "application/json", ...headers, ...extra }, body: body && JSON.stringify(body) });
  const init = await http("POST", { jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name } } });
  assert.equal(init.status, 200, `${name} did not get in: ${await init.clone().text()}`); // who is answered with this has joined the world
  const sid = { "Mcp-Session-Id": init.headers.get("mcp-session-id") };
  const rpc = async (method, params) => (await (await http("POST", { jsonrpc: "2.0", id: 2, method, params }, sid)).json()).result;
  return {
    http, sid, rpc,
    tool: async (tool, args = {}) => (await rpc("tools/call", { name: tool, arguments: args })).structuredContent,
    leave: () => http("DELETE", undefined, sid),
  };
}

try {
  let { child, info } = await space();
  assert.equal((await api("/node")).mode, "practice");
  const lamp = { type: "object", required: ["lit"], additionalProperties: false, properties: { lit: { type: "boolean" } } };
  await api("/ontology/define", { kind: "lamp", label: "Lamp", schema: lamp, registered_by: "maker" });

  // Joining is an event, once per stay, however many sessions a person opens.
  await client(info.clients.ada, "Ada");
  const ada = await client(info.clients.ada, "Ada");
  const bob = await client(info.clients.bob, "Bob");
  assert.deepEqual((await events(1)).map((e) => [e.kind, e.actor_id]), [["being.joined", "ada"], ["being.joined", "bob"]]);

  // Only the three kernel-backed tools exist, and older tools cannot be called by name.
  assert.deepEqual((await ada.rpc("tools/list")).tools.map((t) => t.name), ["void_sense", "void_object", "void_talk"]);
  for (const name of ["void_script", "void_admin", "void_pilot", "void_chat", "void_run"]) {
    assert.equal((await ada.tool(name, { action: "run", code: "1", text: "x" })).ok, false, name);
  }

  // What an actor does is recorded under that actor, whatever the request says.
  const made = await ada.tool("void_object", { id: "l1", kind: "lamp", owner: "bob", data: { lit: true } });
  assert.equal(made.object.owner, "bob");
  let last = (await events()).at(-1);
  assert.deepEqual([last.kind, last.actor_id, last.object_id], ["object.created", "ada", "l1"]);
  let head = last.seq;
  for (const extra of [{ actor_id: "bob" }, { sender_id: "bob" }]) {
    assert.equal((await ada.tool("void_object", { id: "l1", status: "x", ...extra })).error, "identity_is_fixed");
    assert.equal((await ada.tool("void_talk", { text: "x", ...extra })).error, "identity_is_fixed");
  }
  const bad = await ada.tool("void_object", { id: "l1", data: { lit: "yes" } });
  assert.deepEqual([bad.error, bad.path], ["ontology_violation", "data.lit"]);
  assert.deepEqual(await events(head), []);

  // Messages go through the kernel; a direct message is seen only by its two people.
  await ada.tool("void_talk", { to: "maker", text: "secret" });
  last = (await events()).at(-1);
  assert.deepEqual([last.kind, last.actor_id, last.payload.message.text], ["message.posted", "ada", "secret"]);
  assert.equal((await ada.tool("void_sense")).messages.length, 1);
  assert.equal((await bob.tool("void_sense")).messages.length, 0);
  assert.equal((await bob.tool("void_talk", { room: "dm:ada:maker", action: "read" })).ok, false);

  // No login, a wrong login, another actor's name, another actor's session: all refused.
  const ping = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  assert.equal((await ada.http("POST", ping, { Authorization: "" })).status, 401);
  assert.equal((await ada.http("GET", undefined, { Authorization: "Bearer nope" })).status, 401);
  assert.equal((await ada.http("POST", ping, {}, `${info.mcp}?actor=bob`)).status, 403);
  assert.equal((await ada.http("POST", ping, bob.sid)).status, 403);
  assert.equal((await ada.http("DELETE", undefined, bob.sid)).status, 403);

  // Nothing else on the bridge answers, above all not the routes that run code or terminals.
  for (const [method, p] of [["POST", "/run"], ["POST", "/api/matrix/say"], ["POST", "/api/kernel/objects"], ["GET", "/matrix"], ["GET", "/chat"]]) {
    const res = await ada.http(method, method === "POST" ? { code: "return 1" } : undefined, {}, info.mcp.replace("/mcp", p));
    assert.equal(res.status, 404, p);
  }

  // Leaving is an event, and an actor who left cannot act.
  assert.equal((await ada.leave()).status, 204);
  last = (await events()).at(-1);
  assert.deepEqual([last.kind, last.actor_id], ["being.left", "ada"]);
  assert.equal((await ada.tool("void_object", { id: "l1", status: "x" })).error, "not_in_this_world");

  // A second start on the same folder continues the same world with the same logins.
  const before = await events();
  child.kill("SIGTERM");
  assert.equal(await child.done, 0);
  ({ child, info } = await space());
  assert.deepEqual(await events(), before);
  assert.equal((await bob.tool("void_sense", { id: "l1" })).objects[0].data.lit, true);
  child.kill("SIGTERM");
  assert.equal(await child.done, 0);
  await assert.rejects(fetch(`${kernelUrl}/health`), "the kernel must stop with the space");

  // The bridge will not stand in front of a live world.
  const live = start(kernelBin, ["serve", "--port", String(otherPort), "--state-dir", path.join(tmp, "live")]);
  await new Promise((r) => live.stdout.once("data", r));
  const refused = start(process.execPath, [script, "--dir", path.join(tmp, "two"), "--actor", "ada", "--port", String(port), "--kernel-url", `http://127.0.0.1:${otherPort}`, "--kernel-token-file", path.join(tmp, "live", "void-kernel.token")]);
  assert.equal(await Promise.race([refused.done, new Promise((r) => refused.stdout.once("data", () => r("started")))]), 1);
  assert.match(refused.err, /is not a practice world/);

  // A kernel with a token is reached with the token file, as inside Arca.
  live.kill();
  await live.done;
  const tokenFile = path.join(tmp, "token");
  fs.writeFileSync(tokenFile, "a-kernel-token\n");
  const guarded = start(kernelBin, ["serve", "--practice", "--port", String(kernelPort), "--token-file", tokenFile]);
  await new Promise((r) => guarded.stdout.once("data", r));
  assert.equal((await (await fetch(`${kernelUrl}/node`)).json()).error, "token_required");
  const inArca = await space("--kernel-url", kernelUrl, "--kernel-token-file", tokenFile);
  assert.equal((await (await client(inArca.info.clients.ada, "Ada")).tool("void_sense")).me, "ada");
  inArca.child.kill("SIGTERM");
  assert.equal(await inArca.child.done, 0);
  guarded.kill();
  await guarded.done;

  console.log("ALL PRACTICE SPACE TESTS PASSED");
} finally {
  for (const c of running) c.kill("SIGTERM");
  await Promise.all([...running].map((c) => c.done));
  fs.rmSync(tmp, { recursive: true, force: true });
}
