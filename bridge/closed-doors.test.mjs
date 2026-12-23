/**
 * Who gets to the world. The kernel answers only who has its secret (kernel/tests/crash.rs has every route of it), and
 * the bridge passes on only what the person's role allows. Here: every route of the real kernel, for every role.
 * Needs a kernel binary: VOID_KERNEL_BIN, or kernel/target/release/void-kernel.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createKernel } from "./kernel.mjs";
import { OPEN_ROLES } from "./roles.mjs";

const root = path.resolve(import.meta.dirname, "..");
const kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
assert.ok(fs.existsSync(kernelBin), "build void-kernel first");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-doors-")), state = path.join(dir, "state");
const tokenFile = path.join(state, "kernel", "void-kernel.token");
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const [port, kernelPort] = [await freePort(), await freePort()], here = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;

const roles = ["owner", "admin", ...OPEN_ROLES], cookie = (role) => ({ cookie: `void_session=${String(roles.indexOf(role)).repeat(32)}` });
fs.mkdirSync(state, { recursive: true });
fs.writeFileSync(path.join(state, "human_sessions.json"), JSON.stringify(Object.fromEntries(roles.map((role, i) => [String(i).repeat(32), { id: role, name: role, role, kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 }]))));

const running = [], said = [];
function start(cmd, args, env = {}) {
  const child = spawn(cmd, args, { env: { ...process.env, HOME: dir, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  child.text = "";
  for (const out of [child.stdout, child.stderr]) out.on("data", (d) => { child.text += d; said.push(String(d)); });
  child.done = new Promise((r) => child.on("exit", r));
  running.push(child);
  return child;
}
async function until(what, get) {
  for (const end = Date.now() + 60_000; Date.now() < end; await Bun.sleep(50)) { const v = await get().catch(() => null); if (v) return v; }
  assert.fail(`not in time: ${what}`);
}
const bridge = (url = kernelUrl, at = port, more = {}) => start(process.execPath, [path.join(import.meta.dirname, "void-bridge.mjs")], {
  CLAUDE_CONFIG_DIR: path.join(dir, ".claude"), HC_TERMINAL_SOCKET: path.join(dir, "no.sock"), VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(at), VOID_HTTPS_PORT: "0",
  VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: url, VOID_KERNEL_TOKEN_FILE: "", VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", ...more,
});
const ask = async (method, route, headers = {}, body = {}) => {
  const r = await fetch(here + route, { method, headers: { "content-type": "application/json", ...headers }, ...(method === "POST" && { body: JSON.stringify(body) }) });
  const text = await r.text();
  said.push(text);
  return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};

try {
  start(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(state, "kernel"), "--steward", "owner"]);
  await until("the kernel", async () => (await fetch(`${kernelUrl}/health`)).ok);
  bridge();
  await until("the bridge", async () => (await fetch(`${here}/health`)).ok);
  assert.equal(fs.statSync(tokenFile).mode & 0o777, 0o600);
  const secret = fs.readFileSync(tokenFile, "utf8"), inside = createKernel({ url: kernelUrl, tokenFile });

  // Every route the kernel has, read from its code, so that a new one cannot be forgotten here.
  const code = fs.readFileSync(path.join(root, "kernel/src/server.rs"), "utf8").split("#[cfg(test)]")[0];
  const routes = [...new Set([...code.matchAll(/\("(GET|POST)", "(\/[^"]*)"\)/g)].map((m) => `${m[1]} ${m[2]}`))];
  for (const known of ["POST /objects", "POST /governance/propose", "POST /governance/vote", "POST /peers/link", "POST /border/cross", "POST /ontology/define", "POST /history/forget", "POST /node/appearance", "GET /world"]) assert.ok(routes.includes(known), known);
  const body = {
    id: "n1", kind: "note", data: { title: "x" }, object_id: "n1", actor_id: "owner", author_id: "owner", author_name: "Owner", text: "x", registered_by: "owner", proposer: "owner", voter: "owner",
    title: "x", payload: { actor_id: "stranger" }, proposal_id: "p1", approve: true, peer_id: "elsewhere", name: "x", endpoint: "http://127.0.0.1:1", from_node: "elsewhere", display_name: "x", before: 1, theme_name: "x",
  };
  const read = ["GET /world", "GET /node", "GET /ontology", "GET /events"]; // and one thing by its name
  const head = async () => (await (await inside.fetch(`${kernelUrl}/events?last=1`)).json()).head_seq;
  await inside.fetch(`${kernelUrl}/objects`, { method: "POST", body: JSON.stringify({ id: "n1", kind: "note", actor_id: "owner", data: { title: "Mine" } }) });
  await until("the bridge has started the world", async () => { const a = await head(); await Bun.sleep(1500); return a === (await head()); });
  const world = async () => { const w = await (await inside.fetch(`${kernelUrl}/node`)).json(); return JSON.stringify([w.governance ?? w.constitution, w.peers, w.appearance]); };
  const before = [await head(), await world()];
  for (const role of [null, ...OPEN_ROLES, "admin"]) {
    for (const route of routes) {
      const [method, sub] = route.split(" "), { status } = await ask(method, `/api/kernel${sub}`, role ? cookie(role) : {}, body);
      const open = role && method === "GET" && (role === "admin" ? status !== 403 : read.includes(route));
      assert.equal(status, !role ? 401 : open ? (role === "admin" ? status : 200) : 403, `${role} ${route}`);
      if (role === "admin" && method === "GET") assert.notEqual(status, 401, route);
    }
    assert.equal((await ask("GET", "/api/kernel/objects/n1", role ? cookie(role) : {})).status, role ? 200 : 401);
    if (role && role !== "admin") {
      const governs = `return [world.propose({ title: "x", kind: "add_steward", payload: { actor_id: "stranger" }, proposer: "owner" }), world.linkPeer({ peer_id: "elsewhere", actor_id: "owner" }), world.upsertObject({ id: "n1", data: { title: "Theirs" } })];`;
      for (const [route, what] of [["/api/world/scripts", { code: governs }], ["/api/world/scripts/stop", { id: "x" }], ["/api/spaces/select", { slug: "x" }], ["/api/matrix/leave", { id: "x" }], ["/api/beings/reload", {}], ["/api/things/act", { id: "n1", name: "set", args: { title: "Theirs" } }],
        ...["move", "remove", "place", "measure"].map((what) => [`/api/canvas/${what}`, { id: "n1", x: 1, y: 1, h: 100 }])]) assert.equal((await ask("POST", route, cookie(role), what)).status, 403, `${role} ${route}`);
    }
  }
  assert.deepEqual([await head(), await world()], before, "nothing was written, governed or linked");

  // Who may, still can; and an admin does it under their own name, whatever the script says.
  assert.equal((await ask("POST", "/api/kernel/objects", cookie("owner"), { id: "n2", kind: "note", data: { title: "x" }, actor_id: "owner" })).status, 200);
  const script = (role) => ask("POST", "/api/world/scripts", cookie(role), { code: `return world.propose({ title: "x", kind: "add_steward", payload: { actor_id: "stranger" }, proposer: "owner" });` });
  const byAdmin = JSON.stringify((await script("admin")).json);
  assert.ok(!byAdmin.includes('"proposer":"owner"') && !byAdmin.includes('"enacted"'), byAdmin);
  assert.match(JSON.stringify((await script("owner")).json), /"enacted"/);

  // The secret is in no answer and no log.
  for (const route of ["/api/server", "/api/plugins", "/api/mcp/join-config", "/api/world/traces", "/telemetry", "/api/copilot", "/api/copilot/stats", "/health", "/people"]) await ask("GET", route, cookie("owner"));
  assert.ok(said.length > 100 && !said.join("").includes(secret));

  // A new secret, as after the file was thrown away: the bridge takes the new one by itself.
  running[0].kill();
  await running[0].done;
  fs.rmSync(tokenFile);
  start(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(state, "kernel")]);
  await until("the kernel again", async () => (await fetch(`${kernelUrl}/health`)).ok);
  assert.notEqual(fs.readFileSync(tokenFile, "utf8"), secret);
  assert.equal((await ask("GET", "/api/kernel/node", cookie("owner"))).status, 200);
  assert.equal(inside.now("/node").ok, true, "and so does a script's way");

  // What cannot be asked says why, in one sentence, and an older kernel is asked nothing.
  const old = [], log = [], older = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) { old.push([new URL(req.url).pathname, req.headers.get("authorization")]); return Response.json({ ok: true, objects: [] }); } });
  const other = (more) => createKernel({ url: kernelUrl, tokenFile, log: (line) => log.push(line), ...more });
  const early = other({ url: older.url.origin });
  for (let i = 0; i < 2; i++) assert.match((await (await early.fetch(`${older.url.origin}/world`)).json()).message, /older than the bridge.*restart it/);
  assert.deepEqual([old, log.length], [[["/health", null], ["/health", null]], 1], "it is not given the secret, and the log says it once");
  const wrong = path.join(dir, "wrong");
  fs.writeFileSync(wrong, "nothing");
  assert.match((await (await other({ tokenFile: wrong }).fetch(`${kernelUrl}/node`)).json()).message, /does not take the secret/);
  assert.match(other({ tokenFile: wrong }).now("/node").message, /does not take the secret/);
  assert.match((await (await other({ tokenFile: path.join(dir, "none") }).fetch(`${kernelUrl}/node`)).json()).message, /has no secret/);
  await assert.rejects(inside.fetch(`${older.url.origin}/world`), /not an address of this world/);
  const second = await freePort(), late = bridge(older.url.origin, second);
  await until("the bridge before an old kernel", async () => (await fetch(`http://127.0.0.1:${second}/health`)).ok);
  const answer = await (await fetch(`http://127.0.0.1:${second}/api/kernel/node`, { headers: cookie("owner") })).json();
  assert.deepEqual([answer.ok, answer.error], [false, "kernel_too_old"]);
  await until("its log", async () => /older than the bridge/.test(late.text));
  assert.equal(late.text.match(/older than the bridge/g).length, 1);
  older.stop(true);
  console.log("closed doors: ok");
} finally {
  for (const child of running) child.kill("SIGKILL");
  await Promise.all(running.map((c) => c.done));
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
