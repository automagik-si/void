/**
 * Who may ask Void to do something: other websites may not, and everything needs a login unless listed here.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-access-"));
const sid = "accesstest00000000000000000000001";
const owner = { id: "owner", name: "Captain", role: "owner", kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 };
const guestSid = "accesstest00000000000000000000002";
const guest = { ...owner, id: "guest", name: "Guest", role: "collaborator" };
fs.writeFileSync(path.join(dir, "human_sessions.json"), JSON.stringify({ [sid]: owner, [guestSid]: guest }));

const kernel = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  fetch(req) {
    const url = new URL(req.url);
    return Response.json(url.pathname + url.search, { headers: { "Void-Guarded": "1" } });
  },
});
fs.writeFileSync(path.join(dir, "secret"), "s");
const log = path.join(dir, "bridge.log");
const begin = (port) => Bun.spawn([process.execPath, path.join(import.meta.dirname, "void-bridge.mjs")], {
  env: {
    ...process.env, VOID_STATE_DIR: dir, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0",
    VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: kernel.url.origin, VOID_KERNEL_TOKEN_FILE: path.join(dir, "secret"), VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1",
  },
  stdout: "ignore", stderr: Bun.file(log),
});
let port, here, proc;

const signedIn = { cookie: `void_session=${sid}` };
const evil = { origin: "https://evil.example" };
// text/plain is what a website can send without the browser asking Void first.
const send = (route, headers = {}, body = {}, method = "POST") =>
  fetch(here + route, { method, headers: { "content-type": "text/plain", ...headers }, body: method === "GET" ? undefined : JSON.stringify(body) });

try {
  // Void compares where a request comes from with its own address, so its port has to be known before it begins. From 32768 on the system
  // gives them to outgoing connections. One that is taken all the same is changed for another, and only the bridge itself says that it is there.
  const end = Date.now() + 60_000, said = () => fs.readFileSync(log, "utf8");
  for (let tries = 1; !proc; tries++) {
    port = 27000 + Math.floor(Math.random() * 5000);
    here = `http://127.0.0.1:${port}`;
    fs.writeFileSync(log, "");
    proc = begin(port);
    while (proc.exitCode === null && !said().includes(` on ${here}/matrix`)) {
      assert.ok(Date.now() < end, `the bridge did not start: ${said()}`);
      await Bun.sleep(50);
    }
    if (proc.exitCode === null) break;
    assert.ok(said().includes("EADDRINUSE") && tries < 20, `the bridge did not start: ${said()}`);
    proc = null;
  }

  // 1. Every route in the bridge needs a login, except these
  const open = [
    "/health", "/signin", "/api/sdk/void.d.ts", "/mcp", "/messenger", "/api/agent/mint-claim", "/api/agent/claim",
    "/api/matrix/world", "/api/matrix/walk", "/api/matrix/say", "/", "/matrix", // pages go to the sign-in
  ];
  const openUnder = ["/matrix/", "/ds/", "/vendor/", "/auth/", "/join/", "/.well-known/"];
  const source = fs.readFileSync(path.join(import.meta.dirname, "void-bridge.mjs"), "utf8");
  const routes = [...new Set([...source.matchAll(/url\.pathname(?:\.startsWith\(| === )"([^"]+)"/g)].map((m) => m[1]))]
    .concat("/api/voice/config", "/api/voice/transcribe", "/api/things", "/api/things/face", "/api/things/act", "/api/things/said", "/no-such-route")
    .filter((r) => !open.includes(r) && !openUnder.some((p) => r.startsWith(p)));
  assert.ok(routes.length > 40 && routes.includes("/api/copilot/message") && routes.includes("/chat"), `found ${routes.length}`);
  for (const route of routes) {
    for (const method of ["GET", "POST", "DELETE"]) assert.equal((await send(route, {}, {}, method)).status, 401, `${method} ${route}`);
  }
  for (const [route, status] of [["/health", 200], ["/signin", 200], ["/ds/fonts.css", 200], ["/matrix/pets.js", 200]]) {
    assert.equal((await send(route, {}, {}, "GET")).status, status, route);
  }
  for (const route of ["/matrix", "/messenger"]) {
    assert.equal((await fetch(here + route, { redirect: "manual" })).status, 302, `${route} goes to the sign-in`);
  }
  // Without a login: no messages, no walking as a person, no speaking as a person
  const world = await (await send("/api/matrix/world", {}, {}, "GET")).json();
  assert.deepEqual([world.messages, world.rooms, world.threads], [[], [], []]);
  assert.equal((await send("/api/matrix/walk", {}, { id: "owner", x: 1, y: 1 })).status, 401);
  assert.equal((await send("/api/matrix/say", {}, { sender_id: "owner", text: "hi" })).status, 401);
  assert.equal((await send("/api/copilot", signedIn, {}, "GET")).status, 200);
  const retired = {
    GET: ["/world", "/state", "/xr", "/xr/", "/void", "/ontology", "/api/metal", "/api/federation/mesh"],
    POST: ["/xr/pose", "/squad/spawn", "/api/matrix/squad",
      ...["link", "cross", "appearance", "messages", "objects", "governance"].map(name => "/api/federation/" + name)],
  };
  for (const [method, paths] of Object.entries(retired)) {
    for (const route of paths) {
      assert.equal((await send(route, signedIn, {}, method)).status, 404, route);
    }
  }
  const summary = await (await send("/telemetry", signedIn, {}, "GET")).json();
  assert.ok(summary.by_op);
  assert.equal("socket" in summary, false);
  const sent = await (await send("/chat", signedIn, { text: "Hello from Messenger" })).json();
  assert.equal(sent.message.sender_id, owner.id);
  const chat = await (await send("/chat", signedIn, {}, "GET")).json();
  assert.deepEqual(chat.messages, [sent.message]);
  assert.deepEqual(chat.people.map(person => person.id), [owner.id, guest.id]);
  const task = await (await send("/chat", signedIn, { channel: "plans", text: "/task Review notes" })).json();
  const plans = await (await send("/chat?channel=plans", signedIn, {}, "GET")).json();
  assert.deepEqual(plans.messages, [task.message]);
  assert.equal(task.task.title, "Review notes");
  assert.deepEqual(plans.tasks, [task.task]);

  // Only the owner talks to the copilot's agents, and only to one it has
  const forAgent = { text: "hello", agent: "a1b2" };
  const refused = await send("/api/copilot/message", { cookie: `void_session=${guestSid}` }, forAgent);
  assert.deepEqual([refused.status, (await refused.json()).error], [403, "owner_only"]);
  const unknown = await send("/api/copilot/message", signedIn, forAgent);
  assert.deepEqual([unknown.status, (await unknown.json()).error], [404, "no_such_agent"]);
  const gone = await send("/api/copilot/message", signedIn, { text: "hello", card: "not-there" });
  assert.deepEqual([gone.status, (await gone.json()).error], [404, "no_such_card"]);

  // 2. Scripts need a login, and run as the person who signed in
  const code = { code: "return world.me", author: "someone-else" };
  assert.equal((await send("/api/world/scripts", {}, code)).status, 401);
  assert.equal((await send("/api/world/scripts/stop", {}, { script_id: "x" })).status, 401);
  assert.equal((await (await send("/api/world/scripts", signedIn, code)).json()).result, "owner");
  assert.equal((await (await send("/api/world/scripts", { ...signedIn, origin: here }, code)).json()).result, "owner");

  // 3. The old runner, which had no sandbox at all, is gone
  assert.equal((await send("/run", signedIn, { code: "return 1" })).status, 404);

  // 4. Another website is refused whatever it asks for, signed in or not
  const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "void_script", arguments: { code: "return 1" } } };
  for (const headers of [evil, { ...evil, ...signedIn }, { origin: "null" }, { origin: "http://127.0.0.1:1" }]) {
    for (const route of ["/mcp", "/api/world/scripts", "/api/copilot/message", "/api/copilot/launch", "/api/matrix/say", "/chat"]) {
      assert.equal((await send(route, headers, call)).status, 403, `${route} ${JSON.stringify(headers)}`);
    }
    assert.equal((await send("/api/copilot", headers, {}, "DELETE")).status, 403);
    assert.equal((await send("/mcp", headers, {}, "GET")).status, 403);
    assert.equal((await send("/ws/hc/x", headers, {}, "GET")).status, 403);
  }

  // 5. ...also when it points its own domain at this computer
  assert.equal((await send("/mcp", { host: `evil.example:${port}`, origin: `http://evil.example:${port}` }, call)).status, 403);

  // 6. ...and it may not read the answers it can still ask for
  assert.equal((await send("/people", { ...evil, ...signedIn }, {}, "GET")).headers.get("access-control-allow-origin"), here);

  // 7. Agents on this computer keep working: they send no Origin
  const run = await (await send("/mcp", { accept: "application/json" }, call)).json();
  assert.match(JSON.stringify(run), /script_id/);

  // 8. Only signed-in callers reach the kernel. GET keeps the original query and encoded path.
  const events = "/events?object=a%2Fb&last=5&since=42";
  assert.equal((await send("/api/kernel" + events, {}, {}, "GET")).status, 401);
  for (const target of [events, "/objects/a%2Fb%2520c", "/events?object=a%20b&object=c+d"]) {
    const response = await send("/api/kernel" + target, signedIn, {}, "GET");
    assert.equal(await response.json(), target);
  }
  assert.equal(await (await send("/api/kernel/objects?last=5", signedIn)).json(), "/objects");

  console.log("access.test.mjs: all 8 suites passed");
} finally {
  kernel.stop(true);
  proc?.kill();
  await proc?.exited;
  fs.rmSync(dir, { recursive: true, force: true });
}
