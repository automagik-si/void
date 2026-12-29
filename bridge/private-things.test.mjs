/**
 * What is private stays with the owner: the real kernel and the real bridge, with the work board's two private kinds, a
 * visitor who is signed in and agents that are not the owner's copilot. Every way to a thing is tried.
 * Needs a kernel binary: VOID_KERNEL_BIN, or kernel/target/release/void-kernel.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
assert.ok(fs.existsSync(kernelBin), "build void-kernel first");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-private-"));
const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const [port, kernelPort] = [await freePort(), await freePort()];
const here = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;

const expiresAt = Date.now() + 600_000;
const person = (id, role) => ({ id, name: id, role, kind: "human", auth: "automagik-id", expiresAt });
fs.writeFileSync(path.join(dir, "human_sessions.json"), JSON.stringify({ ["a".repeat(32)]: person("owner", "owner"), ["b".repeat(32)]: person("visitor", "collaborator") }));
fs.writeFileSync(path.join(dir, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", messages: [{ id: "h1", from: "human", text: "words hush-7f3a", to: { id: "a1", title: "Agent hush-7f3a" } }], conversation_id: "s1" }));
const owner = { cookie: `void_session=${"a".repeat(32)}` }, visitor = { cookie: `void_session=${"b".repeat(32)}` };

// A crew of one, with a secret in its words, and an `hc` that knows one terminal.
const SECRET = "hush-7f3a";
const sub = path.join(dir, ".claude", "projects", "-made-up", "s1", "subagents");
fs.mkdirSync(sub, { recursive: true });
fs.writeFileSync(path.join(sub, "agent-a1.meta.json"), JSON.stringify({ description: `Agent ${SECRET}` }));
fs.writeFileSync(path.join(sub, "agent-a1.jsonl"), `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { stop_reason: "tool_use", content: [{ type: "text", text: SECRET }] } })}\n`);
const bin = path.join(dir, ".local", "bin");
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, "hc"), `#!/bin/sh\n[ "$1" = ls ] && echo '${JSON.stringify({ terminals: [{ address: "t01", name: `term ${SECRET}`, state: "live", status: "working", cwd: "/made/up/site" }] })}' && exit 0\nexit 1\n`, { mode: 0o755 });

const running = [];
async function until(what, get, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) {
    const v = await get().catch(() => null);
    if (v) return v;
  }
  assert.fail(`not in time: ${what}`);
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

async function client(address) {
  const post = (body, more = {}) => fetch(`${here}/mcp${address}`, { method: "POST", headers: { "Content-Type": "application/json", ...more }, body: JSON.stringify(body) });
  const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "check" } } });
  const sid = { "Mcp-Session-Id": init.headers.get("mcp-session-id") };
  return async (name, args) => (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } }, sid)).json()).result.structuredContent;
}

/** A page of somebody: everything its stream of events said. With `draws`, it says of each thing it is told of that it drew it, as a real page does. */
async function page(headers, draws = false) {
  const heard = { text: "" }, end = new AbortController(), faces = new Map(); // kind -> its face
  const stream = await fetch(`${here}/api/matrix/events`, { headers, signal: end.signal });
  let line = "";
  const drew = (chunk) => {
    const lines = (line + chunk).split("\n");
    line = lines.pop();
    for (const event of lines.filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6))).filter((e) => e.type === "things")) {
      for (const k of event.kinds ?? []) faces.set(k.kind, k.face?.hash);
      for (const t of event.changed) void fetch(`${here}/api/things/said`, { method: "POST", headers, body: JSON.stringify({ id: t.id, version: t.version, face: t.face?.hash ?? faces.get(t.kind) ?? "" }) }).catch(() => {});
    }
  };
  if (draws) for (const k of (await (await fetch(`${here}/api/things`, { headers })).json()).kinds) faces.set(k.kind, k.face?.hash);
  void (async () => { for await (const chunk of stream.body.pipeThrough(new TextDecoderStream())) { heard.text += chunk; if (draws) drew(chunk); } })().catch(() => {});
  heard.things = () => heard.text.split("\n").filter((l) => /"type":"(things|canvas)"/.test(l)).join("\n");
  heard.close = () => end.abort();
  return heard;
}

try {
  running.push(spawn(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(dir, "kernel")], { stdio: "ignore" }));
  await until("the kernel", async () => (await fetch(`${kernelUrl}/health`)).ok);
  running.push(spawn(process.execPath, [path.join(import.meta.dirname, "void-bridge.mjs")], {
    env: {
      ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, ".claude"), PATH: `${bin}:${process.env.PATH}`, HC_TERMINAL_SOCKET: path.join(dir, "no.sock"),
      VOID_STATE_DIR: dir, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0",
      VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: kernelUrl, VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_MCP_REQUIRE_AUTH: "0",
    },
    stdio: "ignore",
  }));
  await until("the bridge", async () => (await fetch(`${here}/health`)).ok);
  const get = async (route, headers) => (await fetch(here + route, { headers })).json();
  const send = async (route, headers, body) => {
    const r = await fetch(here + route, { method: "POST", headers, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  await until("the board", async () => (await get("/api/things", owner)).things.some((t) => t.id === "work"));

  const mine = await page(owner, true), theirs = await page(visitor);
  const copilot = await client("?actor=copilot-claude&role=copilot"), guest = await client("?actor=somebody");
  await copilot("void_view", { op: "thing_put", params: { id: "work", place: { x: 0, y: 0 } } });
  const put = await copilot("void_view", { op: "thing_put", params: { things: [
    { id: "t-agent", kind: "task", data: { title: `Task ${SECRET}`, state: "now", agent: "a1" } },
    { id: "t-term", kind: "task", data: { title: `Other ${SECRET}`, state: "now", agent: ["t01", "a1"] }, place: { x: 900, y: 0 } },
  ] } });
  assert.equal(put.ok, true, JSON.stringify(put));
  // Something anybody may see, so that a silent stream is not mistaken for a private one.
  await copilot("void_view", { op: "thing_put", params: { id: "sign", kind: "note", data: { title: "Welcome" }, place: { x: -900, y: 0 } } });

  // The owner has it all: the things, what is live about them, their faces and cards.
  const all = await until("live", async () => { const l = await get("/api/things", owner); return l.live["t-term"] && l.live["t-agent"] && l; });
  assert.deepEqual([all.live["t-term"].agents.map((a) => a.id), all.live["t-term"].agents[0].project, all.live["t-agent"].agents[0].id], [["t01", "a1"], "site", "a1"]);
  const boardFace = all.kinds.find((k) => k.kind === "board").face.hash;
  assert.match((await get(`/api/things/face?hash=${boardFace}`, owner)).code, /Being worked on/);
  await until("the owner's stream", async () => mine.things().includes(SECRET));
  await until("the public thing on the visitor's stream", async () => theirs.things().includes("Welcome"));
  // A change and a removal of something private reach the visitor in no way.
  await copilot("void_view", { op: "thing_put", params: { id: "t-agent", data: { note: SECRET } } });
  await copilot("void_view", { op: "thing_put", params: { id: "t-term", data: { state: "done" } } });
  await copilot("void_view", { op: "thing_remove", params: { id: "t-term" } });
  await copilot("void_view", { op: "thing_put", params: { id: "t-term", kind: "task", data: { title: `Back ${SECRET}`, state: "next" }, place: { x: 900, y: 0 } } });
  await copilot("void_view", { op: "thing_put", params: { id: "sign", data: { title: "Still welcome" } } });
  await until("the visitor hears the last public change", async () => theirs.things().includes("Still welcome"));

  const nothing = (what, value) => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    for (const word of [SECRET, "t-agent", "t-term", '"task"', '"board"', "Work board"]) assert.ok(!text.includes(word), `${what} says ${word}: ${text.slice(Math.max(0, text.indexOf(word) - 200), text.indexOf(word) + 100)}`);
  };
  nothing("the visitor's event stream", theirs.things());
  const list = await get("/api/things", visitor);
  assert.deepEqual([list.things.map((t) => t.id), list.live], [["sign"], {}]);
  nothing("the list of things", list);
  assert.equal((await get(`/api/things/face?hash=${boardFace}`, visitor)).code, undefined, "a private face");
  for (const [from, id, name] of [["work", "work", "x"], ["work", "t-agent", "x"], ["sign", "t-agent", "x"]]) {
    assert.equal((await send("/api/things/act", visitor, { from, id, name })).error, "owner_only", `${from} ${id}`);
  }
  // The kernel, by every read the proxy gives.
  for (const route of ["world", "node", "events?since=0", "events?object=t-term", "events?last=50", "ontology", "objects/work", "objects/t-agent", "objects/t%2Dterm"]) {
    const answer = await get(`/api/kernel/${route}`, visitor);
    // An asked-for name may be said back; nothing about it may.
    nothing(`/api/kernel/${route}`, answer);
  }
  assert.equal((await get("/api/kernel/objects/sign", visitor)).object.data.title, "Still welcome");
  assert.equal((await get("/api/kernel/objects/t-agent", owner)).object.data.state, "now", "the owner reads it");
  assert.equal((await send("/api/kernel/claim", visitor, { object_id: "t-agent", actor_id: "visitor", grant_ephemeral: true })).status, 403);
  assert.equal((await send("/api/kernel/objects", visitor, { id: "t-agent", data: {} })).status, 403);
  // The canvas: no card of a private thing, and nothing done to one.
  const cards = (await get("/api/canvas", visitor)).cards;
  assert.deepEqual(cards.map((c) => c.id), ["sign"]);
  assert.equal((await get("/api/canvas", owner)).cards.length, 4, "each task has its card, also while the board lists it");
  for (const route of ["remove", "move", "measure"]) assert.equal((await send(`/api/canvas/${route}`, visitor, { id: "work", x: 1, y: 1, h: 100 })).status, 403, route);

  // Scripts: another agent's reads none of it, writes none of it and opens no kind. A visitor runs none.
  const code = `return [world.node(), world.upsertObject({ id: "t-agent", data: { title: "x" } }), world.upsertObject({ id: "new", kind: "task", data: { title: "x", state: "now" } }), world.defineType({ kind: "task", private: false }), world.defineType({ kind: "board" })];`;
  assert.equal((await send("/api/world/scripts", visitor, { code })).status, 403);
  for (const [who, out] of [["another agent's script", await guest("void_script", { code })]]) {
    assert.equal(out.ok, true, JSON.stringify(out));
    const [node, ...writes] = out.result;
    assert.ok(node.objects.some((o) => o.id === "sign"), who);
    assert.doesNotMatch(JSON.stringify(node), new RegExp(`${SECRET}|t-agent|t-term|"task"|"board"`), who);
    assert.deepEqual(writes.map((w) => w.error), ["not_yours", "not_yours", "not_yours", "not_yours"], who);
  }
  const trusted = await copilot("void_script", { code: `return world.node().objects.map((o) => o.id);` });
  assert.ok(trusted.result.includes("t-agent"), "the copilot's own script reads it");

  // Another agent's MCP reads.
  for (const [op, params] of [["thing_get", {}], ["thing_get", { id: "t-agent" }], ["thing_get", { kind: "task" }], ["canvas", {}], ["canvas", { id: "work" }], ["canvas_remove", { id: "work" }], ["canvas_move", { id: "sign", beside: "work" }], ["canvas_draw", { patches: [{ op: "add", path: "/card", value: "work" }, { op: "add", path: "/title", value: "x" }] }]]) {
    const out = await guest("void_view", { op, params });
    assert.doesNotMatch(JSON.stringify(out), new RegExp(`${SECRET}|Work board|"Work"`), `${op} ${JSON.stringify(params)}`);
  }
  assert.equal((await guest("void_view", { op: "thing_get", params: { id: "t-agent" } })).error, "not_found");
  for (const op of ["whatsapp", "whatsapp_send", "whatsapp_follow"]) assert.equal((await guest("void_view", { op, params: { text: "x" } })).error, "not_your_copilot", op);
  assert.deepEqual((await copilot("void_view", { op: "whatsapp" })).chats, []);
  nothing("void_sense", await guest("void_sense", { scope: "world" }));
  const board = await copilot("void_view", { op: "thing_get", params: { kind: "task" } });
  assert.equal(board.things.find((t) => t.id === "t-agent").live.agents[0].id, "a1");
  assert.ok(Array.isArray(board.shown_by[0].live.stale));
  // What things were: the owner's faces see it for their own thing and what it shows, a visitor nothing private in any way.
  await copilot("void_view", { op: "thing_put", params: { id: "window", kind: "note", data: { title: "Window", shows: ["task", "note"] } } });
  const past = (q, who) => get(`/api/things/history?${q}`, who);
  const its = (d) => d.points.map((p) => p.data.title);
  assert.deepEqual(its(await past("from=work&id=t-term&fields=title", owner)), [`Other ${SECRET}`, `Other ${SECRET}`, `Back ${SECRET}`], "also from before it was taken away");
  assert.ok((await past("from=work&kind=task", owner)).points.length >= 5);
  assert.deepEqual((await past("from=t-agent&id=t-agent&since=-600000&step=60000000&fields=note", owner)).points.map((p) => p.data), [{ note: SECRET }]);
  for (const q of ["from=work&kind=board", "from=work&kind=run", "from=t-agent&kind=task", "from=t-agent&id=t-term", "from=sign&id=work"]) assert.equal((await past(q, owner)).error, "not_yours", q);
  for (const q of ["from=work", "from=work&kind=task&id=t-term", "from=work&kind=task&since=soon", "from=work&kind=task&step=-1", "from=work&kind=task&fields=a%26b"]) assert.equal((await past(q, owner)).error, "bad_question", q);
  assert.deepEqual(its(await past("from=window&kind=note", visitor)), ["Welcome", "Still welcome", "Window"]);
  for (const q of ["from=work&kind=task", "from=work&id=work", "from=t-agent&id=t-agent", "from=window&kind=task", "from=window&id=t-agent", "from=window&id=t-term", "from=window&id=work", "from=sign&id=t-agent"]) {
    const answer = await past(q, visitor);
    nothing(q, answer);
    assert.ok(!answer.points?.length, q);
  }
  for (const q of ["kind=task", "object=t-agent", "kind=note,task"]) assert.equal((await fetch(`${here}/api/kernel/history?${q}`, { headers: visitor })).status, 403, q);
  assert.equal((await guest("void_view", { op: "history", params: { kind: "task" } })).ok, false, "another agent");
  const told = await copilot("void_view", { op: "history", params: { id: "t-agent", since: "2020-01-01", fields: ["note"] } });
  assert.deepEqual([told.points.map((p) => p.data), told.more], [[{}, { note: SECRET }], false]);
  // The Void chat is for everybody who is signed in. The agents, and what is said with them, are the owner's.
  const say = (who, headers, body) => send("/api/matrix/say", headers, { room: "void", thread: "room:void", account_id: who, authenticated: true, operator_mode: "self", ...body });
  assert.equal((await say("visitor", visitor, { text: "Hello from the visitor" })).ok, true);
  await say("owner", owner, { text: "Hello from the owner" });
  await guest("void_talk", { action: "say", room: "void", text: "Hello from an agent" });
  await copilot("void_talk", { action: "say", room: "void", text: "Hello from the copilot" });
  await copilot("void_talk", { action: "say", text: `Only for you: ${SECRET}` });
  await guest("void_talk", { action: "say", to: "owner", text: `Between us: ${SECRET}` });
  await say("owner", owner, { thread: "dm:owner:visitor", text: "For the visitor alone" });
  await until("the owner hears all of it", async () => mine.text.includes("Between us") && mine.text.includes("For the visitor alone"));
  await until("the visitor hears the last words for them", async () => theirs.text.includes("For the visitor alone"));
  const HELLOS = ["visitor", "the owner", "an agent", "the copilot"];
  const later = await page(visitor); // somebody who opens the page now
  await until("a new page", async () => later.text.includes('"type":"init"'));
  const room = await get("/api/matrix/world?room=void&thread=room:void", visitor);
  for (const [what, text] of [["the stream", theirs.text], ["a new page", later.text], ["the history", JSON.stringify(room)]]) {
    for (const words of HELLOS) assert.ok(text.includes(`Hello from ${words === "visitor" ? "the visitor" : words}`), `${what} has the words of ${words}`);
    for (const word of [SECRET, "copilot_", '"seats"', "server_join", "paired_agents", '"kind":"agent"', "active_conversation"]) assert.ok(!text.includes(word), `${what} says ${word}: ${text.slice(Math.max(0, text.indexOf(word) - 200), text.indexOf(word) + 100)}`);
  }
  const dm = await get("/api/matrix/world?room=void&thread=dm:owner:somebody", visitor);
  assert.deepEqual(dm.messages, [], "a conversation of others");
  assert.equal((await get("/api/matrix/world?room=void&thread=dm:owner:visitor", visitor)).messages.length, 1);
  const asVisitor = await get("/api/copilot", visitor);
  assert.deepEqual([asVisitor.guest, asVisitor.paired, asVisitor.activity, asVisitor.history], [true, null, null, []]);
  nothing("the visitor's copilot", asVisitor);
  assert.equal((await get("/api/copilot", owner)).paired.messages[0].to.id, "a1", "the owner has it");
  for (const [method, route] of [["GET", "copilot/stats"], ["GET", "copilot/status"], ["GET", "crew"], ["GET", "crew/a1/log"], ["GET", "matrix/ui/clients"], ["POST", "copilot/message"], ["POST", "copilot/launch"], ["POST", "copilot/cancel"], ["POST", "copilot"], ["DELETE", "copilot"], ["POST", "matrix/ui"]]) {
    const r = await fetch(`${here}/api/${route}`, { method, headers: visitor, body: method === "POST" ? JSON.stringify({ text: "hi", op: "read_ui_state" }) : undefined });
    assert.deepEqual([route, r.status], [route, 403]);
  }
  later.close();
  // What the person chose: their copilot writes it, the world refuses what cannot be, nobody else knows of it.
  const choose = (data, who = copilot) => who("void_view", { op: "thing_put", params: { id: "settings", data } });
  assert.equal((await choose({ quiet_after_minutes: 20 })).ok, true);
  assert.match((await choose({ history_days: 0 })).message, /history_days: must be 1 or more/);
  assert.match((await choose({ histroy_days: 9 })).message, /histroy_days: not allowed/);
  assert.equal((await choose({ quiet_after_minutes: 1 }, guest)).ok, false);
  assert.deepEqual((await copilot("void_view", { op: "thing_get", params: { id: "settings" } })).data, { title: "Settings", quiet_after_minutes: 20 });
  const choices = (await copilot("void_view", { op: "thing_get", params: { kind: "settings" } })).schema.properties;
  assert.ok(Object.entries(choices).every(([name, c]) => ["title", "finished_card_minutes"].includes(name) || (c.description && "default" in c)));
  assert.doesNotMatch(JSON.stringify([await get("/api/things", visitor), await get("/api/kernel/world", visitor), await get("/api/kernel/ontology", visitor), await guest("void_view", { op: "thing_get", params: {} })]), /settings|quiet_after/i);
  // One who chose what is not there any more can still choose the rest.
  assert.equal((await choose({ finished_card_minutes: 20 })).ok, true);
  assert.equal((await choose({ run_every_minutes: 9 })).ok, true);
  // How long Void remembers is applied to the real record, and only for the owner.
  assert.equal((await send("/api/kernel/history/forget", visitor, { before: Date.now() })).status, 403);
  assert.equal((await get("/api/kernel/events", owner)).first_seq, 1);
  assert.equal((await choose({ history_days: 30 })).ok, true);
  assert.equal((await get("/api/kernel/events", owner)).first_seq, 1, "nothing here is a month old");
  assert.equal((await choose({ history_days: null })).ok, true);
  // Whether the owner is happy with something only their own press says: no tool, no script, no guest, no face.
  await copilot("void_view", { op: "thing_put", params: { id: "t-agent", data: { state: "done", report: "It is there." } } });
  // A proof: the bridge keeps the picture, only the owner gets it, and no script writes one.
  const picture = path.join(dir, "seen.png"), hand = (params, who = copilot) => who("void_view", { op: "proof", params: { id: "t-agent", label: "How it looks", ...params } });
  fs.writeFileSync(picture, Buffer.from("89504e470d0a1a0a00", "hex"));
  assert.equal((await send("/api/things/act", owner, { id: "t-agent", name: "verdict", args: { happy: true } })).error, "not_now", "without a proof nobody is asked");
  assert.equal((await hand({ file: picture }, guest)).ok, false);
  const { image } = (await hand({ file: picture })).proof[0], fetched = (headers) => fetch(`${here}/api/things/proof/${image}`, { headers });
  assert.deepEqual([(await fetched(owner)).status, (await fetched(owner)).headers.get("content-type"), (await fetched(visitor)).status, (await fetched({})).ok], [200, "image/png", 404, false]);
  assert.equal((await hand({ label: "This Void", url: "/matrix" })).ok, true, "a page of this Void");
  assert.equal((await hand({ label: "Nothing", url: "/healthz" })).ok, false, "and one it does not have");
  assert.equal((await hand({ label: "Mine", url: "http://127.0.0.1:1/" })).error, "bad_proof");
  assert.equal((await copilot("void_script", { code: `return world.upsertObject({ id: "t-agent", data: { title: "x", state: "done", proof: [] } });` })).result.error, "results_by_void_view");
  const says = { id: "t-agent", data: { title: "x", verdicts: [{ happy: true, at: new Date().toISOString() }] } }, happy = { id: "t-agent", name: "verdict", args: { happy: true } };
  assert.equal((await copilot("void_view", { op: "thing_put", params: says })).error, "not_yours_to_say");
  assert.equal((await copilot("void_script", { code: `return world.upsertObject(${JSON.stringify(says)});` })).result.error, "not_yours_to_say");
  assert.equal((await send("/api/things/act", visitor, happy)).error, "owner_only");
  assert.equal((await send("/api/things/act", {}, happy)).ok, false, "nobody signed in");
  assert.equal((await send("/api/things/act", owner, { ...happy, from: "t-agent" })).error, "not_for_a_face");
  const answers = async () => (await get("/api/kernel/objects/t-agent", owner)).object.data.verdicts?.map((v) => [v.happy, v.words]);
  assert.equal(await answers(), undefined);
  assert.equal((await send("/api/things/act", owner, happy)).ok, true);
  assert.deepEqual(await answers(), [[true, undefined]]);
  assert.equal((await copilot("void_script", { code: `return world.upsertObject({ id: "t-agent", data: { title: "x", state: "now" } });` })).result.error, "not_yours_to_say", "nor takes it away");
  // The world gives the keys of what it keeps in an order of its own. That is no reason to write again.
  const written = async () => (await get("/api/kernel/events?last=1", owner)).head_seq;
  // One write is still owed for that verdict: the history keeps it with the agent's run, at its next beat (10 s).
  await until("the run keeps the verdict", async () => (await get("/api/kernel/objects/run-a1", owner)).object.data.verdicts?.length, 60_000);
  await Bun.sleep(1500);
  const seq = await written();
  await Bun.sleep(11_000); // longer than a beat, or what a beat writes again could go unseen
  assert.equal(await written(), seq, "nothing is written while nothing happens");
  // Only the owner switches what Void has.
  assert.equal((await send("/api/plugins/toggle", visitor, { id: "work-board" })).status, 403);
  assert.equal((await get("/api/plugins", owner)).plugins.find((p) => p.id === "work-board").enabled, true);
  assert.equal((await send("/api/plugins/toggle", owner, { id: "work-board", enabled: false })).ok, true);
  mine.close();
  theirs.close();
  console.log("private things: ok");
} finally {
  await stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
