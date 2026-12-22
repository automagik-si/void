/**
 * Who may ask Void to do something: other websites may not, and running a script needs a login.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-access-"));
const port = 27000 + Math.floor(Math.random() * 10000);
const here = `http://127.0.0.1:${port}`;
const sid = "accesstest00000000000000000000001";
const owner = { id: "owner", name: "Captain", role: "owner", kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 };
fs.writeFileSync(path.join(dir, "human_sessions.json"), JSON.stringify({ [sid]: owner }));

const proc = Bun.spawn([process.execPath, path.join(import.meta.dirname, "void-bridge.mjs")], {
  env: {
    ...process.env, VOID_STATE_DIR: dir, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0",
    VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: "http://127.0.0.1:1", VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1",
  },
  stdout: "ignore", stderr: "ignore",
});

const signedIn = { cookie: `void_session=${sid}` };
const evil = { origin: "https://evil.example" };
// text/plain is what a website can send without the browser asking Void first.
const send = (route, headers = {}, body = {}, method = "POST") =>
  fetch(here + route, { method, headers: { "content-type": "text/plain", ...headers }, body: method === "GET" ? undefined : JSON.stringify(body) });

try {
  const end = Date.now() + 10_000;
  while (!(await fetch(`${here}/health`).catch(() => null))?.ok) {
    assert.ok(Date.now() < end, "the bridge did not start");
    await Bun.sleep(50);
  }

  // 1. Scripts need a login, and run as the person who signed in
  const code = { code: "return world.me", author: "someone-else" };
  assert.equal((await send("/api/world/scripts", {}, code)).status, 401);
  assert.equal((await send("/api/world/scripts/stop", {}, { script_id: "x" })).status, 401);
  assert.equal((await (await send("/api/world/scripts", signedIn, code)).json()).result, "owner");
  assert.equal((await (await send("/api/world/scripts", { ...signedIn, origin: here }, code)).json()).result, "owner");

  // 2. The old runner, which had no sandbox at all, is gone
  assert.equal((await send("/run", signedIn, { code: "return 1" })).status, 404);

  // 3. Another website is refused whatever it asks for, signed in or not
  const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "void_script", arguments: { code: "return 1" } } };
  for (const headers of [evil, { ...evil, ...signedIn }, { origin: "null" }, { origin: "http://127.0.0.1:1" }]) {
    for (const route of ["/mcp", "/api/world/scripts", "/api/copilot/message", "/api/copilot/launch", "/api/matrix/say", "/chat"]) {
      assert.equal((await send(route, headers, call)).status, 403, `${route} ${JSON.stringify(headers)}`);
    }
    assert.equal((await send("/api/copilot", headers, {}, "DELETE")).status, 403);
    assert.equal((await send("/mcp", headers, {}, "GET")).status, 403);
    assert.equal((await send("/ws/hc/x", headers, {}, "GET")).status, 403);
  }

  // 4. ...also when it points its own domain at this computer
  assert.equal((await send("/mcp", { host: `evil.example:${port}`, origin: `http://evil.example:${port}` }, call)).status, 403);

  // 5. ...and it may not read the answers it can still ask for
  assert.equal((await send("/people", evil, {}, "GET")).headers.get("access-control-allow-origin"), here);

  // 6. Agents on this computer keep working: they send no Origin
  const run = await (await send("/mcp", { accept: "application/json" }, call)).json();
  assert.match(JSON.stringify(run), /script_id/);

  console.log("access.test.mjs: all 6 suites passed");
} finally {
  proc.kill();
  await proc.exited;
  fs.rmSync(dir, { recursive: true, force: true });
}
