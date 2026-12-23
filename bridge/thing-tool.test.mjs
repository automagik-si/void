/**
 * Things, whole: the real kernel and the real bridge. A copilot makes them over MCP, nobody else may, what others write
 * into the world shows up on an open page, and all of it is there again after both have started again.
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
const kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
assert.ok(fs.existsSync(kernelBin), "build void-kernel first");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-thing-tool-"));
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const [port, kernelPort] = [await freePort(), await freePort()];
const here = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;

const expiresAt = Date.now() + 600_000;
const person = (id, role) => ({ id, name: id, role, kind: "human", auth: "automagik-id", expiresAt });
fs.writeFileSync(path.join(dir, "human_sessions.json"), JSON.stringify({ ["a".repeat(32)]: person("owner", "owner"), ["b".repeat(32)]: person("visitor", "collaborator") }));
// This is about things by themselves: what Void brings along stays out of this world.
fs.writeFileSync(path.join(dir, "plugins.json"), JSON.stringify({ "work-board": { enabled: false }, charts: { enabled: false } }));
// The owner's copilot, as Void keeps it while one is paired.
fs.writeFileSync(path.join(dir, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", messages: [] }));
const owner = { cookie: `void_session=${"a".repeat(32)}` }, visitor = { cookie: `void_session=${"b".repeat(32)}` };

const running = [];
async function until(what, get, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) {
    const v = await get().catch(() => null);
    if (v) return v;
  }
  assert.fail(`not in time: ${what}`);
}
async function start() {
  running.push(spawn(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(dir, "kernel")], { stdio: "ignore" }));
  await until("the kernel", async () => (await fetch(`${kernelUrl}/health`)).ok);
  running.push(spawn(process.execPath, [path.join(import.meta.dirname, "void-bridge.mjs")], {
    env: {
      ...process.env, HOME: dir, VOID_STATE_DIR: dir, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0",
      VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: kernelUrl, VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_MCP_REQUIRE_AUTH: "0",
    },
    stdio: "ignore",
  }));
  await until("the bridge", async () => (await fetch(`${here}/health`)).ok);
}
async function stop() {
  // One that ended by itself gives no second "exit": waiting for it would never end, with Bun spinning and the error unsaid.
  await Promise.all(running.splice(0).map((child) => new Promise((done) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      console.log(`${path.basename(child.spawnargs[0])} ${child.spawnargs[1]} had ended by itself: ${child.signalCode ?? child.exitCode}`);
      return done();
    }
    child.on("exit", done);
    child.kill("SIGKILL");
  })));
}

/** An MCP client. Returns how to call a tool. */
async function client(address, headers = {}) {
  const post = (body, more = {}) => fetch(`${here}/mcp${address}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers, ...more }, body: JSON.stringify(body) });
  const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "check" } } });
  assert.equal(init.status, 200);
  const sid = { "Mcp-Session-Id": init.headers.get("mcp-session-id") };
  return async (name, args) => (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } }, sid)).json()).result.structuredContent;
}
const view = (call) => (op, params) => call("void_view", { op, params });

/** A page: it hears what changes and says of every thing that it drew it. */
async function page() {
  const events = [], stop = new AbortController();
  const stream = await fetch(`${here}/api/matrix/events`, { headers: owner, signal: stop.signal });
  void (async () => {
    let buffer = "";
    for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer += chunk).split("\n");
      buffer = lines.pop();
      for (const line of lines) if (line.startsWith("data: ")) {
        const e = JSON.parse(line.slice(6));
        if (e.type !== "things") continue;
        events.push(e);
        for (const t of e.changed) await fetch(`${here}/api/things/said`, { method: "POST", headers: owner, body: JSON.stringify({ id: t.id, face: t.face?.hash ?? "", version: t.version }) });
      }
    }
  })().catch(() => {});
  return { events, close: () => stop.abort() };
}

const face = (words) => `export default function Face() { return <p>${words}</p>; }`;
try {
  await start();
  const copilot = view(await client("?actor=copilot-claude&role=copilot"));

  // Nobody but the owner's copilot, whatever they call themselves.
  const guest = await client("?actor=somebody");
  const claim = await (await fetch(`${here}/api/agent/mint-claim`, { method: "POST", body: JSON.stringify({ agent_id: "copilot-claude" }) })).json();
  const { token } = await (await fetch(`${here}/api/agent/claim`, { method: "POST", body: JSON.stringify({ code: claim.code }) })).json();
  const withToken = await client("", { Authorization: `Bearer ${token}` });
  for (const [who, call] of [["a guest", guest], ["an agent with a token under the copilot's name", withToken]]) {
    for (const [op, params] of [["thing_put", { id: "x", kind: "note" }], ["kind_define", { kind: "note", face: face("x") }], ["thing_remove", { id: "x" }]]) {
      assert.equal((await view(call)(op, params)).error, "not_your_copilot", `${who}: ${op}`);
    }
  }
  // Nor round the side: a script gives no face, and a visiting person does not write into the world.
  const script = await guest("void_script", { code: `return [world.upsertObject({ id: "x", kind: "note", data: { face: "f" } }), world.defineType({ kind: "note", face: "f" })];` });
  assert.deepEqual(script.result?.map((r) => r.error), ["face_needs_void_view", "face_needs_void_view"], JSON.stringify(script));
  for (const route of ["objects", "objects/remove", "ontology/define"]) {
    assert.equal((await fetch(`${here}/api/kernel/${route}`, { method: "POST", headers: visitor, body: JSON.stringify({ id: "x", kind: "note" }) })).status, 403, route);
  }
  assert.deepEqual((await copilot("thing_get", {})).things.map((t) => t.id), ["settings"]);

  // Results of a task, under the board's own schema: one changes at a time, and Void writes the times.
  const { default: board } = await import("../plugins/work-board/plugin.mjs");
  assert.equal((await copilot("kind_define", { kind: "task", schema: board.kinds.task.schema })).ok, true);
  const lie = "2001-01-01T00:00:00.000Z";
  const results = [{ text: "You can sign in", state: "open", shown_at: lie }, { text: "Old links still work", state: "checked", checked_at: lie }];
  assert.equal((await copilot("thing_put", { id: "job", kind: "task", data: { title: "Sign-in", state: "now", results } })).ok, true);
  const read = async () => (await copilot("thing_get", { id: "job" })).data.results;
  let [first, second] = await read();
  assert.deepEqual([first.shown_at, first.checked_at], [undefined, undefined]);
  assert.ok(second.checked_at > "2026" && second.shown_at > "2026", "not the caller's times");
  const shown = await copilot("result", { id: "job", n: 1, state: "shown" });
  assert.deepEqual([shown.ok, shown.results.map((r) => r.state), shown.results[1]], [true, ["shown", "checked"], second], JSON.stringify(shown));
  assert.ok(shown.results[0].shown_at > "2026" && !shown.results[0].checked_at);
  const ticked = await copilot("result", { id: "job", n: 1, state: "checked" });
  assert.equal(ticked.results[0].shown_at, shown.results[0].shown_at);
  assert.ok(ticked.results[0].checked_at > "2026");
  const back = await copilot("result", { id: "job", n: 1, state: "open", note: "The button does nothing." });
  assert.deepEqual(back.results[0], { text: "You can sign in", state: "open", note: "The button does nothing." });
  assert.equal((await copilot("result", { id: "job", n: 1, state: "shown" })).results[0].note, undefined, "an old note goes");
  for (const [params, why] of [[{ n: 3, state: "shown" }, "bad_n"], [{ n: 0, state: "shown" }, "bad_n"], [{ n: 1, state: "finished" }, "refused"], [{ n: 1, state: "open", note: "x".repeat(201) }, "refused"]]) {
    const out = await copilot("result", { id: "job", ...params });
    assert.ok(!out.ok && (why === "refused" || out.error === why), JSON.stringify([params, out]));
  }
  const many = Array.from({ length: 9 }, (_, i) => ({ text: `Result ${i}`, state: "open" }));
  assert.equal((await copilot("thing_put", { id: "job", data: { results: many } })).ok, false, "at most 8");
  assert.equal((await copilot("thing_put", { id: "job", data: { results: [{ text: "x".repeat(141), state: "open" }] } })).ok, false);
  assert.equal((await view(guest)("result", { id: "job", n: 1, state: "checked" })).error, "not_your_copilot");
  // A script, even the copilot's, may keep the results as they are but never change them.
  const run = async (code) => (await client("?actor=copilot-claude&role=copilot"))("void_script", { code });
  const now = await read();
  const rewrite = (list) => `return world.upsertObject({ id: "job", kind: "task", data: ${JSON.stringify({ title: "Sign-in", state: "now", results: list })} });`;
  assert.equal((await run(rewrite(now.map((r) => ({ ...r, state: "checked" }))))).result.error, "results_by_void_view");
  assert.equal((await run(rewrite(now))).result.ok, true);
  assert.deepEqual(await read(), now);
  await copilot("thing_remove", { id: "job" });

  const screen = await page();
  const kind = await copilot("kind_define", { kind: "note", face: face("any note") });
  assert.equal(kind.ok, true, JSON.stringify(kind));
  const made = await copilot("thing_put", { id: "tea", kind: "note", data: { title: "Tea" }, face: face("steep it") });
  assert.deepEqual([made.ok, made.drawn, made.card?.id], [true, true, "tea"], JSON.stringify(made));
  await copilot("thing_put", { id: "plain", kind: "note", data: { title: "Plain" } });

  // Written by somebody else: it shows up on the open page by itself.
  const world = createKernel({ url: kernelUrl, tokenFile: path.join(dir, "kernel", "void-kernel.token") });
  const write = (body) => world.fetch(`${kernelUrl}/objects`, { method: "POST", body: JSON.stringify({ actor_id: "owner", ...body }) });
  await write({ id: "late", kind: "note", data: { title: "Late" } });
  await until("what was written into the kernel", async () => screen.events.some((e) => e.changed.some((t) => t.id === "late")), 8000);
  await write({ id: "late", data: { title: "Later" } });
  await until("its change", async () => screen.events.some((e) => e.changed.some((t) => t.data.title === "Later")), 8000);
  screen.close();

  await stop();
  await start();
  const again = view(await client("?actor=copilot-claude&role=copilot"));
  const tea = await again("thing_get", { id: "tea" });
  assert.deepEqual([tea.data, tea.face], [{ title: "Tea" }, face("steep it")]);
  assert.equal((await again("thing_get", { kind: "note" })).face, face("any note"));
  assert.equal((await again("thing_get", { id: "late" })).data.title, "Later");
  const cards = (await again("canvas", {})).cards.map((c) => c.id);
  assert.deepEqual(cards.sort(), ["plain", "tea"]);
  const drawn = await (await fetch(`${here}/api/things`, { headers: owner })).json();
  const of = (id) => drawn.things.find((t) => t.id === id);
  assert.deepEqual([of("tea").face.by, of("plain").face, drawn.kinds.find((k) => k.kind === "note").face.by], ["agent", null, "agent"]);
  for (const [hash, words] of [[of("tea").face.hash, /steep it/], [drawn.kinds.find((k) => k.kind === "note").face.hash, /any note/]]) {
    assert.match((await (await fetch(`${here}/api/things/face?hash=${hash}`, { headers: owner })).json()).code, words);
  }
  console.log("thing-tool.test.mjs: ok");
} finally {
  await stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
