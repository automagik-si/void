/** Your computers, and one more by asking (plugins/computers): the copilot proposes, only the owner's press does it. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createPairing } from "../plugins/computers/pairing.mjs";

const tick = () => new Promise((done) => setTimeout(done, 5));

// ---- What is asked, and what a press does ----
{
  let machines = [{ id: "a1", name: "attic", state: "connected", target: "ada@attic" }, { id: "b2", name: "boat", state: "unreachable", since_ms: 5, target: "boat", why: "ssh: connect to host 100.64.0.12 port 22" }];
  let answer = { ok: true }, open = null;
  const did = [], told = [], news = [];
  const pairing = createPairing({
    tell: (t) => told.push(t), changed: () => news.push(1),
    hc: async (args) => {
      if (args.join(" ") === "machine ls --json") return { ok: true, out: JSON.stringify({ machines }) };
      if (args[0] === "ls") return { ok: true, out: JSON.stringify({ machines, terminals: [
        { address: "t1", agent: "claude", state: "live", status: "working" }, { address: "t2", agent: null, state: "live", status: "idle" },
        { address: "attic/t1", agent: "claude", state: "live", status: "working" }, { address: "attic/t2", agent: "codex", state: "live", status: "blocked" }, { address: "attic/t3", agent: "claude", state: "live", status: "idle" }, { address: "attic/t4", agent: "claude", state: "exited", status: "idle" }, { address: "attic/t5", state: "live", status: "idle" },
      ] }) };
      did.push(args);
      if (open) await open;
      return answer;
    },
  });
  assert.deepEqual((await pairing.stand()).computers, [
    { name: "This computer", here: true, state: "connected", works: 1, waits: 0 },
    { id: "a1", name: "attic", state: "connected", works: 1, waits: 2 },
    { id: "b2", name: "boat", state: "unreachable", since: 5, works: 0, waits: 0 },
  ]);
  for (const target of [undefined, "", 7, "-oProxyCommand=x", "--via", "a b", "x;rm", "$(x)", "ada@-x", "x\ny", "x".repeat(300)]) for (const name of [undefined, "vps"]) assert.equal((await pairing.add({ target, name })).ok, false, `${target}`);
  for (const name of ["-x", "a/b", "a b", ""]) assert.equal((await pairing.add({ target: "vps", name })).ok, false, `named ${name}`);
  assert.equal((await pairing.add({ target: "ada@attic" })).error, "there_already");
  assert.equal((await pairing.add({ target: "vps", name: "boat" })).error, "there_already");
  const asked = await pairing.add({ target: "ada@vps:2222", name: "vps" });
  assert.ok(asked.ok && /Nothing is done yet/.test(asked.message));
  assert.equal((await pairing.add({ target: "ada@vps:2222", name: "vps" })).id, asked.id, "asked twice, there once");
  assert.deepEqual(did, [], "asking does nothing");
  assert.ok(news.length);
  assert.deepEqual((await pairing.stand()).asks, [{ id: asked.id, what: "add", target: "ada@vps:2222", name: "vps", state: "asked" }]);

  // A press, and a second one while the first is still being done.
  let go; open = new Promise((done) => { go = done; });
  assert.equal(pairing.press({ id: asked.id, yes: true }).ok, true);
  assert.equal(pairing.press({ id: asked.id, yes: true }).ok, false, "pressed twice");
  assert.equal((await pairing.add({ target: "ada@vps:2222", name: "vps" })).id, asked.id);
  assert.deepEqual((await pairing.stand()).asks.map((a) => a.state), ["doing"], "asked again meanwhile");
  go(); open = null; await tick();
  assert.deepEqual(did.splice(0), [["machine", "add", "--json", "--name=vps", "--", "ada@vps:2222"]], "one time, as one argument, and nothing is put there");
  assert.deepEqual((await pairing.stand()).asks, []);
  assert.match(told.pop(), /vps is added/);
  assert.equal(pairing.press({ id: asked.id, yes: true }).ok, false, "it is over");

  // No.
  const second = await pairing.add({ target: "vps" });
  assert.equal(second.ok && pairing.press({ id: second.id, yes: false }).ok, true);
  assert.deepEqual([did.length, (await pairing.stand()).asks.length], [0, 0]);
  assert.match(told.pop(), /No/);
  for (const bad of [{}, { id: second.id }, { id: "x", yes: true }, null]) assert.equal(pairing.press(bad).ok, false);
  const third = await pairing.add({ target: "vps" });
  for (const yes of [undefined, "true", 1]) assert.equal(pairing.press({ id: third.id, yes }).ok, false, "neither yes nor no");

  // What is missing, in plain words, and one can press again.
  for (const [kind, message, words] of [
    ["unreachable", "cannot reach vps: Host key verification failed.", /has not met vps yet.*ssh vps/], ["unreachable", "cannot reach vps: ada@vps: Permission denied (publickey).", /does not let Void's computer in/],
    ["unreachable", "cannot reach vps: ssh: Could not resolve hostname vps: Name or service not known", /Nobody knows/], ["unreachable", "cannot reach vps: ssh: connect to host vps port 22: Connection timed out", /does not answer/],
    ["hc_missing", "hc is not installed on vps", /hc is not on vps yet.*own computer, type “hc machine add vps”/], ["too_long", "", /took too long/], ["odd", "something of its own", /something of its own/],
  ]) {
    answer = { ok: false, kind, message };
    assert.equal(pairing.press({ id: third.id, yes: true }).ok, true, kind);
    await tick();
    const [one] = (await pairing.stand()).asks;
    assert.equal(one.state, "failed");
    assert.match(one.why, words);
    assert.match(told.pop(), words);
  }
  did.length = 0;
  answer = { ok: true };
  pairing.press({ id: third.id, yes: true }); await tick();
  assert.equal((await pairing.stand()).asks.length, 0);
  did.length = 0;

  // Away with one: the computer that was meant, and no other one that has its name by then.
  assert.equal((await pairing.remove({ name: "cellar" })).error, "not_there");
  assert.equal((await pairing.remove({ name: "This computer" })).ok, false);
  const gone = await pairing.remove({ name: "boat" });
  assert.deepEqual((await pairing.stand()).asks, [{ id: gone.id, what: "remove", name: "boat", state: "asked" }]);
  machines = [machines[0], { ...machines[1], id: "c3" }];
  pairing.press({ id: gone.id, yes: true }); await tick();
  assert.deepEqual(did, [], "another computer has that name now");
  assert.equal((await pairing.stand()).asks.length, 0);
  machines[1].id = "b2";
  const again = await pairing.remove({ name: "boat" });
  pairing.press({ id: again.id, yes: true }); await tick();
  assert.deepEqual(did.splice(0), [["machine", "rm", "--json", "--", "boat"]]);
  // From the list the owner does it alone, without anybody asking.
  assert.equal((await pairing.take("a1")).ok, true); await tick();
  assert.deepEqual(did.splice(0), [["machine", "rm", "--json", "--", "attic"]]);
  assert.equal((await pairing.take("zz")).ok, false);
}
{
  const silent = createPairing({ hc: async () => ({ ok: false, kind: "no_hc", message: "" }) });
  assert.equal((await silent.stand()).ok, false);
  assert.equal((await silent.add({ target: "vps" })).ok, false);
}

// ---- The real bridge: the copilot asks, the owner's page presses, and nobody else does either ----
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-pairing-")), state = path.join(dir, "state"), bin = path.join(dir, ".local/bin"), log = path.join(dir, "hc.log"), list = path.join(dir, "machines.json");
const port = await new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port: p } = s.address(); s.close(() => done(p)); }); }), here = `http://127.0.0.1:${port}`;
const who = (id, role) => ({ id, name: id, role, kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 });
fs.mkdirSync(state, { recursive: true });
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(state, "human_sessions.json"), JSON.stringify({ ["a".repeat(32)]: who("owner", "owner"), ["b".repeat(32)]: who("bob", "admin"), ["c".repeat(32)]: who("cy", "collaborator") }));
fs.writeFileSync(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", messages: [] }));
fs.writeFileSync(list, '{"machines":[]}');
fs.writeFileSync(log, "");
fs.writeFileSync(path.join(bin, "hc"), `#!/bin/sh
case "$1 $2" in
  "machine ls") cat ${list} ;;
  "machine add") echo "$*" >> ${log}; echo '{"machines":[{"id":"v1","name":"vps","state":"connected","target":"vps"}]}' > ${list}.new; mv ${list}.new ${list}; echo '{}' ;;
  "machine rm") echo "$*" >> ${log}; echo '{"machines":[]}' > ${list}.new; mv ${list}.new ${list}; echo '{}' ;;
  ls*) echo '{"machines":[],"terminals":[]}' ;;
  *) exit 1 ;;
esac\n`, { mode: 0o755 });
const bridge = spawn(process.execPath, [path.join(import.meta.dirname, "void-bridge.mjs")], {
  env: { ...process.env, HOME: dir, PATH: `${bin}:${process.env.PATH}`, HC_TERMINAL_SOCKET: path.join(dir, "no.sock"), VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_PUBLIC_ORIGIN: "", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: "http://127.0.0.1:1", VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_MCP_REQUIRE_AUTH: "0", VOID_AWAY_ORIGIN: "", VOID_AWAY_LOGIN: "" },
  stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"],
});
try {
  for (const end = Date.now() + 60_000; !(await fetch(`${here}/health`).catch(() => null))?.ok;) { assert.ok(Date.now() < end && bridge.exitCode === null, "the bridge did not start"); await Bun.sleep(50); }
  const page = (sid, more) => ({ "content-type": "application/json", origin: here, ...(sid && { cookie: `void_session=${sid.repeat(32)}` }), ...more });
  const get = async (sid) => { const r = await fetch(`${here}/api/computers`, { headers: page(sid) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  const post = async (sid, body, more) => { const r = await fetch(`${here}/api/computers`, { method: "POST", headers: page(sid, more), body: JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  const op = async (actor, name, params) => (await (await fetch(`${here}/mcp?${actor}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "void_view", arguments: { op: name, params } } }) })).json()).result?.structuredContent;
  const COPILOT = "actor=copilot-claude&role=copilot";
  for (const name of ["computers", "computer_add", "computer_remove"]) assert.equal((await op("actor=somebody", name, { target: "vps" })).ok, false, `${name} for another agent`);
  const asked = await op(COPILOT, "computer_add", { target: "vps" });
  assert.equal(asked.ok, true, JSON.stringify(asked));
  assert.equal((await get("a")).asks[0].id, asked.id);
  for (const sid of ["b", "c", null]) {
    const seen = await get(sid), pressed = await post(sid, { id: asked.id, yes: true });
    assert.ok(seen.status >= 400 && !seen.computers && pressed.status >= 400, `not the owner: ${sid}`);
  }
  for (const more of [{ origin: "https://evil.example" }, { origin: "null" }]) assert.ok((await post("a", { id: asked.id, yes: true }, more)).status >= 400, "a page of somebody else");
  assert.equal(fs.readFileSync(log, "utf8"), "", "nothing was done yet");
  assert.equal((await post("a", { id: asked.id, yes: true })).ok, true);
  for (const end = Date.now() + 5000; !(await get("a")).computers.some((c) => c.name === "vps");) { assert.ok(Date.now() < end, "it is there"); await Bun.sleep(20); }
  assert.equal(fs.readFileSync(log, "utf8"), "machine add --json --name=vps -- vps\n");
  assert.equal((await op(COPILOT, "computers")).computers[1].name, "vps");
  assert.ok((await post("b", { take: "v1" })).status >= 400);
  assert.equal((await post("a", { take: "v1" })).ok, true);
  for (const end = Date.now() + 5000; (await get("a")).computers.length > 1;) { assert.ok(Date.now() < end, "it is gone"); await Bun.sleep(20); }
  await fetch(`${here}/api/plugins/toggle`, { method: "POST", headers: page("a"), body: JSON.stringify({ id: "computers", enabled: false }) });
  assert.equal((await get("a")).status, 404, "turned off");
  assert.equal((await op(COPILOT, "computer_add", { target: "vps" })).error, "plugin_disabled");
  console.log("pairing.test.mjs: ok");
} finally {
  await new Promise((done) => { bridge.on("exit", done); bridge.kill("SIGKILL"); });
  fs.rmSync(dir, { recursive: true, force: true });
}
