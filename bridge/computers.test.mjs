/**
 * The door for leads on other computers, at Void's private address: the real bridge and kernel, asked as `tailscale serve`
 * asks them, with an `hc` that says what a file says. Needs a kernel binary, as overseers.test.mjs.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createComputers } from "./computers.mjs";

// ---- Whose address it is ----
{
  let at = 1_000_000, silent = false, asked = [], machines = [{ id: "a1", name: "attic", state: "connected" }, { id: "b2", name: "boat", state: "unreachable" }];
  const says = { attic: "100.64.0.11\nfd7a:115c:a1e0::b:11\n", boat: "100.64.0.12\n" };
  const computers = createComputers({
    now: () => at,
    hc: async (args) => {
      if (args[0] === "machine") return silent ? null : JSON.stringify({ machines });
      const name = args.find((a) => a.startsWith("--on=")).slice(5);
      asked.push(name);
      return says[name] ?? null;
    },
  });
  assert.deepEqual(await computers.at("100.64.0.11"), ["a1"]);
  assert.deepEqual(await computers.at("fd7a:115c:a1e0::b:11"), ["a1"]);
  assert.deepEqual(asked, ["attic"], "asked once, and only the one that is there");
  for (const no of ["100.64.0.12", "100.64.0.1", "100.64.0.11, 100.64.0.9", "", null, undefined]) assert.deepEqual(await computers.at(no), [], `${no}`);
  machines[1].state = "connected";
  at += 60_000;
  assert.deepEqual(await computers.at("100.64.0.12"), ["b2"], "known once hc has reached it");
  machines[1].state = "unreachable";
  at += 3_600_000;
  assert.deepEqual(await computers.at("100.64.0.12"), ["b2"], "asleep for hc, and still paired");
  says.attic = "100.64.0.21\n";
  at += 3_600_000;
  assert.deepEqual(await computers.at("100.64.0.11"), [], "an address it does not have any more");
  assert.deepEqual(await computers.at("100.64.0.21"), ["a1"]);
  silent = true;
  assert.deepEqual(await computers.at("100.64.0.21"), [], "hc says nothing: closed");
  assert.equal(await computers.find("attic"), null);
  silent = false;
  machines = [{ id: "c3", name: "attic", state: "unreachable" }];
  assert.deepEqual(await computers.at("100.64.0.21"), [], "removed in hc, and another one has its name");
  assert.equal((await computers.find("attic")).id, "c3");
  says.attic = "127.0.0.1\n192.168.1.4\n0.0.0.0\n::1\n";
  machines[0].state = "connected";
  at += 60_000;
  for (const no of ["127.0.0.1", "192.168.1.4", "0.0.0.0", "::1"]) assert.deepEqual(await computers.at(no), [], `no Tailscale address: ${no}`);
}

// ---- The real thing ----
const root = path.resolve(import.meta.dirname, ".."), kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
assert.ok(fs.existsSync(kernelBin), "build void-kernel first");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-computers-")), state = path.join(dir, "state"), bin = path.join(dir, ".local/bin"), machinesFile = path.join(dir, "machines.json");
const free = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const [port, kernelPort] = [await free(), await free()], here = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;
const AWAY = "https://void.example.test:7443", HOST = "void.example.test:7443", LOGIN = "ada@example.test", GUEST = "bob@example.test", TAGGED = "100.64.0.77";
const ADDRESS = { attic: "100.64.0.11", boat: "100.64.0.12", tagged: TAGGED };
fs.mkdirSync(state, { recursive: true });
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(state, "human_sessions.json"), JSON.stringify({ ["a".repeat(32)]: { id: "owner", name: "Ada", role: "owner", kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 } }));
fs.writeFileSync(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", color: "#E08462", messages: [] }));
const pair = (...names) => fs.writeFileSync(machinesFile, JSON.stringify({ machines: names.map((n) => { const [name, id = `id-${name}`] = n.split("="); return { id, name, state: "connected" }; }) }));
pair("attic", "boat", "tagged");
fs.writeFileSync(path.join(bin, "hc"), `#!/bin/sh
case "$1" in
  machine) cat ${machinesFile} ;;
  ls) echo '{"machines":[],"terminals":[]}' ;;
  exec) case "$*" in ${Object.entries(ADDRESS).map(([n, a]) => `*--on=${n}*) echo ${a} ;;`).join(" ")} *) exit 1 ;; esac ;;
  *) exit 0 ;;
esac\n`, { mode: 0o755 });

const running = [];
const until = async (what, check) => { for (const end = Date.now() + 60_000; !(await Promise.resolve().then(check).catch(() => false));) { assert.ok(Date.now() < end, what); await Bun.sleep(50); } };
try {
  running.push(spawn(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", path.join(state, "kernel")], { stdio: "ignore" }));
  await until("the kernel", async () => (await fetch(`${kernelUrl}/health`)).ok);
  running.push(spawn(process.execPath, [path.join(import.meta.dirname, "void-bridge.mjs")], {
    env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: path.join(dir, ".claude"), PATH: `${bin}:${process.env.PATH}`, HC_TERMINAL_SOCKET: path.join(dir, "no.sock"), VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0",
      VOID_PUBLIC_ORIGIN: "", VOID_OWNER_NAME: "Ada", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: kernelUrl, VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_MCP_REQUIRE_AUTH: "0", VOID_AWAY_ORIGIN: AWAY, VOID_AWAY_LOGIN: LOGIN, VOID_AWAY_DEVICES: TAGGED },
    stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"],
  }));
  await until("the bridge", async () => (await fetch(`${here}/health`)).ok);
  const atHome = { "content-type": "application/json", cookie: `void_session=${"a".repeat(32)}` };
  await until("the board", async () => (await (await fetch(`${here}/api/things`, { headers: atHome })).json()).things.some((t) => t.id === "work"));

  const mcp = (headers, name, args, more = {}) => fetch(`${here}${more.route ?? "/mcp"}`, { method: more.method ?? "POST", redirect: "manual", headers: { "content-type": "application/json", ...headers }, body: (more.method ?? "POST") === "POST" ? JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) : undefined });
  const copilot = async (args) => (await (await mcp({}, "void_overseer", args, { route: "/mcp?actor=copilot-claude&role=copilot" })).json()).result.structuredContent;
  const join = (headers, code) => fetch(`${here}/api/overseers/join`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: `code=${code}` });
  /** What `tailscale serve` adds for a program on that computer. */
  const from = (name, more) => ({ host: HOST, "x-forwarded-host": HOST, "x-forwarded-proto": "https", "x-forwarded-for": ADDRESS[name] ?? name, "tailscale-user-login": LOGIN, "tailscale-user-name": "Ada", ...more });
  const without = (headers, ...names) => Object.fromEntries(Object.entries(headers).filter(([k]) => !names.includes(k)));
  const inviteTo = async (terminal, name = "Far lead", more = {}) => { const d = await copilot({ action: "invite", name, project: "Harbour", terminal, ...more }); return { ...d, code: /code=([0-9a-f]+)/.exec(d.invitation ?? "")?.[1] }; };
  const shut = async (what, r) => assert.ok([401, 403, 404].includes(r.status), `${what}: ${r.status} ${await r.text()}`);

  // Somebody the owner invited, who may use Void in a browser: from here on Tailscale's login of theirs is one Void knows.
  const guest = await fetch(`${here}/api/people`, { method: "POST", headers: { ...atHome, origin: here }, body: JSON.stringify({ login: GUEST, name: "Bob", role: "admin", days: 1 }) });
  assert.equal(guest.status, 200, await guest.text());

  // ---- An invitation for another computer leads to the private address ----
  const nowhere = await inviteTo("cellar/t9");
  assert.equal(nowhere.error, "not_paired", "a computer hc does not know");
  const invited = await inviteTo("attic/t9");
  assert.ok(invited.invitation.includes(`${AWAY}/api/overseers/join`), "the usual address");
  assert.ok(!JSON.stringify(invited.overseer).includes("id-attic"));
  assert.equal((await inviteTo("cellar/t9", "Tunnel lead", { address: "http://localhost:9000" })).ok, true, "by a way of its own, as before");

  // ---- To join, everything has to be right at once ----
  const code = invited.code;
  await shut("an invited person's login", await join(from("attic", { "tailscale-user-login": GUEST }), code));
  await shut("an unknown person's login", await join(from("attic", { "tailscale-user-login": "eve@example.test" }), code));
  await shut("no login, and an address of nobody", await join(without(from("attic"), "tailscale-user-login"), code));
  await shut("the open internet", await join(from("attic", { "tailscale-funnel-request": "?1" }), code));
  await shut("another host", await join(from("attic", { host: here.slice(7) }), code));
  await shut("the owner's device that is not paired", await join(from("100.64.0.99"), code));
  await shut("two addresses", await join(from(`${ADDRESS.attic}, 100.64.0.99`), code));
  for (const [what, more] of [["a neighbour's page", { origin: "https://other.example.test", "sec-fetch-site": "same-site" }], ["its own page", { origin: AWAY, "sec-fetch-site": "same-origin" }], ["a page that hides its origin", { origin: "null" }], ["a browser by its marks alone", { "sec-fetch-mode": "no-cors" }], ["something with a cookie", { cookie: "a=b" }]]) await shut(what, await join(from("attic", more), code));
  await shut("a wrong code", await join(from("attic"), "0".repeat(36)));
  const joined = await join(from("attic"), code);
  assert.equal(joined.status, 200, "none of those used the code up");
  const { url, headers: { Authorization } } = (await joined.json()).mcpServers.void, pass = { authorization: Authorization };
  assert.equal(url, `${AWAY}/mcp`);
  await shut("the code again", await join(from("attic"), code));
  const other = await inviteTo("boat/t3", "Boat lead");
  await shut("a code for another computer", await join(from("attic"), other.code));
  await shut("and it is spent", await join(from("boat"), other.code));

  // ---- The pass opens the lead's two tools from its own computer, and nothing else ----
  const read = ["void_talk", { action: "read" }];
  const works = async (headers) => { const r = await mcp(headers, ...read); return r.status === 200 && (await r.json()).result?.structuredContent?.ok === true; };
  assert.ok(await works(from("attic", pass)), "a lead from its own computer");
  for (const [what, headers] of [
    ["no pass", from("attic")], ["another word than a pass", from("attic", { authorization: "Bearer abc" })], ["a made-up pass", from("attic", { authorization: `Bearer void_ov_${"0".repeat(48)}` })],
    ["from another paired computer", from("boat", pass)], ["from a computer that is not paired", from("100.64.0.99", pass)], ["from no address", without(from("attic", pass), "x-forwarded-for")],
    ["an invited person's login", from("attic", { ...pass, "tailscale-user-login": GUEST })], ["no login", without(from("attic", pass), "tailscale-user-login")],
    ["a page", from("attic", { ...pass, origin: AWAY, "sec-fetch-site": "same-origin" })], ["a neighbour's page", from("attic", { ...pass, origin: "https://other.example.test" })],
    ["the open internet", from("attic", { ...pass, "tailscale-funnel-request": "?1" })], ["without https", from("attic", { ...pass, "x-forwarded-proto": "http" })],
  ]) await shut(what, await mcp(headers, ...read));
  for (const route of ["/mcp?actor=copilot-claude&role=copilot"]) assert.equal((await (await mcp(from("attic", pass), "void_overseer", { action: "list" }, { route })).json()).result.structuredContent.error, "not_for_overseers", "never the copilot's tools");
  for (const route of ["/", "/matrix", "/mcp/", "/mcp/x", "/api/overseers", "/api/overseers/end", "/api/overseers/join/", "/api/crew", "/api/things", "/api/matrix/say", "/api/agent/claim", "/api/people", "/api/phone", "/ws/hc/t01", "/auth/session"]) for (const method of ["GET", "POST"]) {
    const r = await mcp(from("attic", pass), ...read, { route, method }), text = await r.text();
    assert.ok([401, 403, 404].includes(r.status) || (method === "GET" && text.includes("not signed in")), `${method} ${route}: ${r.status}`);
  }
  for (const method of ["GET", "POST", "DELETE"]) assert.equal((await fetch(`${here}/api/phone`, { method, headers: from("attic", { ...pass, origin: AWAY, "sec-fetch-site": "same-origin" }) })).status, 401, `a lead that looks like the owner's page gets no code for a device: ${method}`);
  assert.equal((await mcp(from("attic", pass), "", {}, { method: "GET" })).status, 405, "no stream of everybody's words");
  await shut("a browser asks beforehand", await mcp(from("attic", { origin: AWAY }), "", {}, { method: "OPTIONS" }));
  // Its way is not this computer's: a file it names is not read here.
  const card = (await (await mcp(from("attic", pass), "void_project", { op: "put", data: { title: "The pier", results: [{ text: "It stands" }] } })).json()).result.structuredContent.card;
  assert.match((await (await mcp(from("attic", pass), "void_project", { op: "proof", id: card.id, label: "x", file: "/etc/hostname" })).json()).result.structuredContent.message, /own computer/);

  // A device without a person that the owner listed is one of theirs.
  const third = await inviteTo("tagged/t1", "Tagged lead"), tagged = without(from("tagged"), "tailscale-user-login");
  const its = { authorization: (await (await join(tagged, third.code)).json()).mcpServers.void.headers.Authorization };
  assert.ok(await works({ ...tagged, ...its }));

  // ---- Removed in hc: out at once, also when another computer gets its name ----
  pair("boat", "tagged");
  await shut("a removed computer", await mcp(from("attic", pass), ...read));
  pair("attic=id-new", "boat", "tagged");
  await shut("another computer with its name", await mcp(from("attic", pass), ...read));
  pair("attic", "boat", "tagged");
  assert.ok(await works(from("attic", pass)), "paired again");
  fs.writeFileSync(machinesFile, "hc: no core");
  await shut("hc says nothing", await mcp(from("attic", pass), ...read));
  pair("attic", "boat", "tagged");
  await copilot({ action: "end", name: "Far lead" });
  const ended = await mcp(from("attic", pass), ...read);
  assert.deepEqual([ended.status, (await ended.json()).error.message], [401, "This pass has ended."]);

  // ---- On this computer all is as it was ----
  const home = await inviteTo("t4", "Home lead"), atHere = { authorization: (await (await join({}, home.code)).json()).mcpServers.void.headers.Authorization };
  assert.ok(home.invitation.includes(`${here}/mcp`) && (await works(atHere)));
  await shut("a pass of this computer from another one", await mcp(from("attic", atHere), ...read));
  assert.ok(await works(its), "a pass that comes by a tunnel");
  console.log("computers.test.mjs: ok");
} finally {
  await Promise.all(running.map((child) => new Promise((done) => { child.on("exit", done); child.kill("SIGKILL"); })));
  fs.rmSync(dir, { recursive: true, force: true });
}
