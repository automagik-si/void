/**
 * Files that go along with the owner's words: who may send one, that words and files go together, in order and once, and that
 * nothing of them stays behind. The real bridge, with a stand-in for `hc` that keeps files as `hc put` does.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createAttached, nameOf } from "./attached.mjs";
import { createOverseers } from "./overseers.mjs";
import { createOwnerWords } from "./owner-words.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-attached-")), at = (...f) => path.join(dir, ...f), state = at("state"), bin = at(".local/bin"), log = at("hc.log"), mode = at("mode"), now = new Date().toISOString();
const OWNER = "attachtest0000000000000000000001", ADMIN = "attachtest0000000000000000000002", VISITOR = "attachtest0000000000000000000003";
const person = (id, name, role) => ({ id, name, role, kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 });
for (const d of [state, bin, at("beside"), at(".claude/projects/p/s1/subagents")]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(state, "human_sessions.json"), JSON.stringify({ [OWNER]: person("owner", "Ada", "owner"), [ADMIN]: person("human-bob", "Bob", "admin"), [VISITOR]: person("human-cleo", "Cleo", "collaborator") }));
fs.writeFileSync(path.join(state, "events.jsonl"), "");
fs.writeFileSync(path.join(state, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", status: "connected", messages: [{ id: "m0", from: "human", author_id: "human-bob", text: "From another owner", ts: 1, files: [{ id: "f_bob", name: "bob.txt", path: at("bob.txt") }] }], conversation_id: "s1", hc_id: "t1", owner_id: "owner", owner_name: "Ada", log_path: path.join(state, "events.jsonl"), log_offset: 0 }));
const lead = (id, terminal) => ({ id, name: id, project: id, terminal, invited_at: now, ends_at: new Date(Date.now() + 86_400_000).toISOString(), days: 1, token_sha256: null, seen_at: null, ended_at: null });
fs.writeFileSync(path.join(state, "overseers.json"), JSON.stringify({ overseers: [lead("harbour", "t8"), lead("island", "attic/t9"), lead("closed", "t7")], questions: [], unheard: [] }));
const agent = at(".claude/projects/p/s1/subagents/agent-a9.jsonl"), says = (type, content, more) => fs.appendFileSync(agent, `${JSON.stringify({ type, timestamp: new Date().toISOString(), ...(type === "user" && { origin: { kind: "coordinator" } }), message: { role: type, content, ...more } })}\n`);
fs.writeFileSync(agent.replace(".jsonl", ".meta.json"), JSON.stringify({ description: "Paint the door" }));
says("user", "Paint the door.");
says("assistant", [{ type: "text", text: "I paint it." }], { id: "x1", model: "m", stop_reason: "end_turn" });

// `mode`: what `hc put` does now. "" it works; a kind of failure; "slow".
fs.writeFileSync(path.join(bin, "hc"), `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path"), [what, who, given] = process.argv.slice(2), mode = fs.existsSync(${JSON.stringify(mode)}) ? fs.readFileSync(${JSON.stringify(mode)}, "utf8") : "";
const write = (line) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(line) + "\\n"), no = (kind, message = "no") => { console.error(JSON.stringify({ error: { hint: "", kind, message } })); process.exit(3); };
const settings = ${JSON.stringify(path.join(state, "copilot-hooks-claude.json"))}, one = { address: "t1", name: "void-copilot-claude", state: "live", pid: 1, status: { app: "claude-code", state: "idle" }, foreground: { argv: ["claude", "--settings", settings] } };
if (what === "ls") console.log(JSON.stringify({ terminals: [one] }));
else if (what === "get") console.log(JSON.stringify(one));
else if (what === "send") { write({ send: given }); console.log("{}"); }
else if (what === "events") { console.log(JSON.stringify({ terminals: [one] })); const parent = process.ppid; setInterval(() => { if (process.ppid !== parent) process.exit(); console.log(JSON.stringify({ method: "heartbeat" })); }, 300); }
else if (what === "put") {
  const s = fs.statSync(given), folder = fs.statSync(path.dirname(given));
  write({ put: path.basename(given), to: who, bytes: s.size, rights: [s.mode & 0o777, folder.mode & 0o777].map((m) => m.toString(8)) });
  if (who === "t7") no("not_found");
  if (mode.startsWith("not ") && given.endsWith(mode.slice(4))) no("internal");
  if (mode && !mode.startsWith("not ") && mode !== "slow") no(mode, mode === "invalid_params" ? "at most 8 MB per put" : "no");
  setTimeout(() => {
    const to = path.join(${JSON.stringify(at("beside"))}, who.replace("/", "-")), { name, ext } = path.parse(given);
    fs.mkdirSync(to, { recursive: true });
    let file = path.join(to, name + ext);
    for (let n = 2; fs.existsSync(file); n++) file = path.join(to, name + "-" + n + ext);
    fs.copyFileSync(given, file);
    write({ landed: path.basename(file) });
    console.log(JSON.stringify({ bytes: s.size, path: file }));
  }, mode === "slow" ? 700 : 0);
} else process.exit(1);
`, { mode: 0o755 });

const heard = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []), sent = () => heard().flatMap((l) => l.send ?? []);
const until = async (check, what, ms = 8000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; assert.ok(Date.now() < end, `not in time: ${what}`); await Bun.sleep(25); } };
const left = () => fs.readdirSync(path.join(state, "attached"));
const port = await new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); }), here = `http://127.0.0.1:${port}`;
fs.mkdirSync(path.join(state, "attached/f_old"), { recursive: true }); // of a Void that was ended in the middle
const start = () => Bun.spawn([process.execPath, path.join(import.meta.dirname, "void-bridge.mjs")], {
  env: { ...process.env, HOME: dir, CLAUDE_CONFIG_DIR: at(".claude"), PATH: `${bin}:${process.env.PATH}`, HC_TERMINAL_SOCKET: at("no.sock"), VOID_STATE_DIR: state, VOID_BEINGS_DIR: at("beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_PUBLIC_ORIGIN: "", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: "http://127.0.0.1:1", VOID_EMPTY: "1", VOID_OWNER_NAME: "", VOID_OWNER_ID: "", VOID_AWAY_ORIGIN: "", ARCA_VOID_DISABLE_WATCH: "1" },
  stdout: "ignore", stderr: process.env.LOUD ? "inherit" : "ignore",
});
let proc = start();
const by = (sid, more) => ({ cookie: `void_session=${sid}`, origin: here, ...more }), home = by(OWNER);
const up = (name, bytes = "x", headers = home) => fetch(`${here}/api/copilot/file?name=${encodeURIComponent(name)}`, { method: "POST", headers, body: bytes });
const give = async (...a) => (await up(...a)).json();
const say = async (body, headers = home) => { const r = await fetch(`${here}/api/copilot/message`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const get = (route, headers = home) => fetch(here + route, { headers });
const messages = async () => (await (await get("/api/copilot")).json()).paired.messages;

try {
  await until(async () => (await fetch(`${here}/health`).catch(() => null))?.ok, "the bridge", 60_000);
  assert.deepEqual([left(), (fs.statSync(path.join(state, "attached")).mode & 0o777).toString(8)], [[], "700"], "what a dead Void left is gone, and nobody else reads the folder");

  // ---- A name is a name ----
  for (const [given, name] of [["../../etc/passwd", "passwd"], ["C:\\Users\\x\\plan.PDF", "plan.pdf"], [".bashrc", "bashrc"], ["..", "file"], ["", "file"], ["a\u0000b\n\u001b[31mc.txt", "ab[31mc.txt"], ["photo\u202egnp.exe", "photognp.exe"], ["Férias na praia.jpg", "Férias na praia.jpg"], ["🌊.png", "🌊.png"]]) assert.equal(nameOf(given), name, JSON.stringify(given));
  assert.equal([...nameOf(`${"n".repeat(400)}.png`)].length, 84);

  // ---- Words with files: both, together, as one from WhatsApp looks ----
  const one = await give("Férias na praia.jpg", "a picture"), two = await give("../plan $(id).pdf", "%PDF");
  assert.deepEqual([one.ok, one.name, two.name, left().length], [true, "Férias na praia.jpg", "plan $(id).pdf", 2]);
  assert.equal((await say({ text: "Which of these?", files: [one.id, two.id] })).ok, true);
  await until(() => sent().length === 1, "the words");
  assert.equal(sent()[0], `[Void · Ada · a picture ${at("beside/t1/Ferias_na_praia.jpg")} · a file ${at("beside/t1/plan_id_.pdf")}]: Which of these?`);
  assert.deepEqual(heard().map((l) => Object.keys(l)[0]), ["put", "landed", "put", "landed", "send"], "the files are there before the words, in their order");
  assert.deepEqual(heard()[0], { put: "Ferias_na_praia.jpg", to: "t1", bytes: 9, rights: ["600", "700"] });
  assert.deepEqual(left(), [], "Void keeps none");
  assert.deepEqual((await messages()).at(-1).files.map(({ id, name, picture }) => [id, name, picture]), [[one.id, "Férias na praia.jpg", true], [two.id, "plan $(id).pdf", undefined]]);

  // ---- The same again, because its answer was lost: not twice, also not after Void was restarted ----
  assert.deepEqual(await say({ text: "Which of these?", files: [one.id, two.id] }), { status: 200, ok: true, again: true });
  proc.kill(); await proc.exited; proc = start();
  await until(async () => (await fetch(`${here}/health`).catch(() => null))?.ok, "the bridge again", 60_000);
  assert.equal((await say({ text: "Which of these?", files: [one.id, two.id] })).again, true);
  assert.deepEqual([sent().length, heard().filter((l) => l.put).length], [1, 2]);

  // ---- Shown back to who sent it, never as a page ----
  const back = await get(`/api/copilot/file/${one.id}`);
  assert.deepEqual([back.status, back.headers.get("content-type"), back.headers.get("x-content-type-options"), back.headers.get("cross-origin-resource-policy"), await back.text()], [200, "image/jpeg", "nosniff", "same-origin", "a picture"]);
  for (const name of ["x.svg", "x.html", "x.xhtml", "x"]) {
    const { id } = await give(name, "<script>alert(1)</script>");
    assert.equal((await get(`/api/copilot/file/${id}`)).status, 404, "not before it was sent");
    assert.equal((await say({ files: [id] })).ok, true, "a file alone is enough");
    const r = await get(`/api/copilot/file/${id}`);
    assert.deepEqual([r.headers.get("content-type"), r.headers.get("content-disposition").split(";")[0], r.headers.get("x-content-type-options"), r.headers.get("content-security-policy")], ["application/octet-stream", "attachment", "nosniff", "sandbox; default-src 'none'"], name);
  }
  await until(() => sent().at(-1).endsWith(`${at("beside/t1/x")}]: (no words)`), "the file alone");
  fs.writeFileSync(at("bob.txt"), "Bob's");
  assert.equal((await get("/api/copilot/file/f_bob")).status, 404, "what another person sent is not shown, also not to the owner");
  for (const headers of [by(ADMIN), by(VISITOR)]) assert.equal((await get(`/api/copilot/file/${one.id}`, headers)).status, 403);
  assert.equal((await get(`/api/copilot/file/${one.id}`, {})).status, 401);
  fs.renameSync(at("beside/t1/Ferias_na_praia.jpg"), at("beside/moved.jpg")); fs.symlinkSync(at("beside/moved.jpg"), at("beside/t1/Ferias_na_praia.jpg"));
  assert.equal((await get(`/api/copilot/file/${one.id}`)).status, 404, "nor another file in its place");

  // ---- Who may: exactly who may write ----
  const count = heard().length, mine = await give("mine.txt");
  for (const [who, headers, status] of [["an admin", by(ADMIN), 403], ["a visitor", by(VISITOR), 403], ["a stranger", { origin: here }, 401], ["a program without a sign-in", {}, 401], ["a lead with its pass", { authorization: "Bearer void_ov_x" }, 401], ["another website", { ...home, origin: "https://evil.example" }, 403], ["a page without a home", { ...home, origin: "null" }, 403], ["another port", { ...home, origin: "http://127.0.0.1:1" }, 403]]) {
    assert.equal((await up("x.txt", "x", headers)).status, status, `${who} sends a file`);
    assert.equal((await say({ text: "x", files: [mine.id] }, headers)).status, status, `${who} writes with it`);
    assert.equal((await fetch(`${here}/api/copilot/file/${mine.id}`, { method: "DELETE", headers })).status, status, `${who} takes it away`);
  }
  assert.deepEqual([heard().length, left()], [count, [mine.id]]);
  assert.deepEqual([(await say({ text: "x", files: ["../../copilot.json"] })).error, (await get("/api/copilot/file/..%2F..%2Fcopilot.json")).status], ["files_gone", 404]);

  // ---- × and what does not go through ----
  assert.equal((await (await fetch(`${here}/api/copilot/file/${mine.id}`, { method: "DELETE", headers: home })).json()).ok, true);
  assert.deepEqual(left(), []);
  assert.deepEqual(await say({ text: "with it", files: [mine.id] }).then((r) => [r.status, r.error, r.gone]), [410, "files_gone", [mine.id]], "never the words without the file");
  const MB = 1024 * 1024, large = await up("film.mov", new Uint8Array(8 * MB + 1));
  assert.deepEqual([large.status, (await large.json()).message, left()], [413, "At most 8 MB can go along.", []]);
  const endless = await up("film.mov", new ReadableStream({ async pull(c) { c.enqueue(new Uint8Array(MB)); await Bun.sleep(1); } })).catch(() => null);
  assert.ok(!endless || endless.status === 413, "nor one that does not say how large it is");
  await until(() => !left().length, "nothing of it stays");
  assert.equal((await say({ text: "whole", files: [(await give("whole.bin", new Uint8Array(8 * MB))).id] })).ok, true, "all that hc takes");
  // Somebody leaves in the middle.
  const half = net.connect(port, "127.0.0.1", () => half.write(`POST /api/copilot/file?name=half.txt HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nCookie: void_session=${OWNER}\r\nOrigin: ${here}\r\nContent-Length: 5000000\r\n\r\n${"h".repeat(200_000)}`));
  await until(() => left().length, "the first part"); half.destroy();
  await until(() => !left().length, "it is gone with them");

  // ---- It fails, and again: the words wait, and what is there is not brought twice ----
  const before = heard().length, a = await give("a.txt"), b = await give("b.txt");
  fs.writeFileSync(mode, "not b.txt");
  const failed = await say({ text: "Both", files: [a.id, b.id] });
  assert.deepEqual([failed.status, failed.message], [502, "The files did not get through. Try again."]);
  assert.deepEqual([sent().includes("Both"), left()], [false, [b.id]], "the one that is there leaves, the other waits");
  fs.writeFileSync(mode, "");
  assert.equal((await say({ text: "Both", files: [a.id, b.id] })).ok, true);
  await until(() => sent().at(-1).endsWith("]: Both"), "the words");
  assert.deepEqual(heard().slice(before).flatMap((l) => l.put ?? []), ["a.txt", "b.txt", "b.txt"]);
  assert.deepEqual(left(), []);
  // Words that come while files are on their way stay behind them, and a second press on the same is the same.
  fs.writeFileSync(mode, "slow");
  const slow = await give("slow.txt"), was = heard().length;
  await Promise.all([say({ text: "first", files: [slow.id] }), Bun.sleep(80).then(() => say({ text: "first", files: [slow.id] })), Bun.sleep(160).then(() => say({ text: "second" }))]);
  await until(() => sent().at(-1).endsWith("second"), "both");
  fs.writeFileSync(mode, "");
  assert.deepEqual(heard().slice(was).map((l) => l.landed ?? l.put ?? l.send.replace(/.*\]: /, "")), ["slow.txt", "slow.txt", "first", "second"]);
  // A command is a command only by itself.
  assert.equal((await say({ text: "/clear", files: [(await give("c.txt")).id] })).ok, true);
  await until(() => sent().at(-1).endsWith("]: /clear") && sent().at(-1).startsWith("[Void · Ada · a file "), "words, not a command");

  // ---- For one of the copilot's agents: beside the copilot's terminal, and named in the words it passes on ----
  const door = await give("door.png");
  assert.equal((await say({ text: "This blue", agent: "a9", files: [door.id] })).ok, true);
  await until(() => sent().at(-1).includes("This blue"), "the words for it");
  assert.equal(sent().at(-1).split("\n")[0], `[Void · Ada → agent Paint the door (a9) · a picture ${at("beside/t1/door.png")}]: This blue`);
  const logOf = async (id) => (await get(`/api/crew/${id}/log?after=0`)).json(), shown = [{ id: door.id, name: "door.png", picture: true }];
  assert.deepEqual((await logOf("a9")).waiting.map((w) => [w.words, w.files]), [["This blue", shown]]);
  says("user", sent().at(-1));
  assert.deepEqual((await until(async () => { const l = await logOf("a9"); return !l.waiting.length && l; }, "it has them")).entries.filter((e) => e.from === "you").map((e) => [e.text, e.files]), [["This blue", shown]]);
  const alone = await give("alone.png");
  await say({ agent: "a9", files: [alone.id] });
  await until(() => sent().at(-1).includes("alone.png"), "a file alone");
  says("user", sent().at(-1));
  assert.deepEqual((await until(async () => { const l = await logOf("a9"); return !l.waiting.length && l; }, "it has it")).entries.filter((e) => e.from === "you").at(-1).files.map((f) => f.name), ["alone.png"]);
  assert.equal((await say({ text: "x", agent: "nobody", files: [(await give("n.txt")).id] })).error, "no_such_agent");

  // ---- For a lead: beside its own terminal, also on another computer; nothing is typed there ----
  const words = () => fs.readFileSync(path.join(state, "owner-words.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)), typed = heard().filter((l) => l.send).length;
  for (const [id, to, picture] of [["harbour", "t8", true], ["island", "attic/t9", undefined]]) {
    const map = await give("map.png");
    assert.equal((await say({ text: "The map", agent: id, files: [map.id] })).ok, true);
    assert.equal(heard().findLast((l) => l.put).to, to);
    assert.deepEqual([words().at(-1).to, words().at(-1).text, words().at(-1).files.map((f) => f.words)], [id, "The map", [`a picture ${at("beside", to.replace("/", "-"), "map.png")}`]]);
    assert.deepEqual((await logOf(id)).waiting.map((w) => w.files), [[{ id: map.id, name: "map.png", ...(picture && { picture }) }]]);
    assert.equal((await get(`/api/copilot/file/${map.id}`)).status, picture ? 200 : 404, "on another computer Void does not have it, and takes no file of this one for it");
    assert.equal((await say({ text: "The map", agent: id, files: [map.id] })).again, true);
  }
  const lost = await give("lost.png"), n = words().length;
  assert.deepEqual(await say({ text: "x", agent: "closed", files: [lost.id] }).then((r) => [r.status, r.message]), [502, "Its terminal is closed, so no file reaches it."]);
  fs.writeFileSync(mode, "unavailable");
  assert.match((await say({ text: "x", agent: "island", files: [lost.id] })).message, /computer does not answer/);
  assert.equal(words().length, n, "never the words without the file");
  assert.ok(heard().filter((l) => l.send).slice(typed).every((l) => l.send.startsWith("[Void · overseers]")), "only the copilot hears that words wait");
  {
    const record = createOwnerWords({ file: path.join(state, "owner-words.jsonl") });
    const leads = createOverseers({ stateDir: state, words: record, things: { sync: async () => ({ ok: true }), list: () => [] }, room: { read: () => [] }, tell: () => true });
    const read = await (await leads.handleMcp(new Request(here, { method: "POST", body: JSON.stringify({ id: 1, method: "tools/call", params: { name: "void_project", arguments: { op: "words" } } }) }), leads.get("harbour"))).json();
    assert.deepEqual(read.result.structuredContent.words.map((w) => [w.text, w.files]), [["The map", [`a picture ${at("beside/t8/map.png")}`]]], "it reads where the file is");
  }

  // ---- The small things of the store itself ----
  {
    const human = { id: "owner" }, req = (body) => new Request("http://v/", { method: "POST", body });
    const tight = createAttached({ dir: at("tight"), statfs: async () => ({ bavail: 1000, bsize: 1024 * 1024 }) });
    assert.deepEqual([(await tight.take(req("x"), "x", human)).error, fs.readdirSync(at("tight"))], ["no_room", []]);
    let clock = 0, terminal = "t1", answer;
    const store = createAttached({ dir: at("small"), patience: 50, now: () => clock }), { id } = await store.take(req("x"), "x.txt", human), puts = [];
    const to = { at: () => terminal, put: (file) => { puts.push(file); return new Promise((go) => { answer = go; }); } };
    assert.equal((await store.land([id], { id: "human-bob" }, to)).error, "files_gone", "somebody else's");
    assert.equal((await store.land([id], human, to)).error, "slow");
    answer({ ok: true, at: "t1", path: "/b/x.txt" });
    assert.deepEqual([(await store.land([id], human, to)).files[0].words, puts.length], ["a file /b/x.txt", 1], "what took long is not sent twice");
    terminal = "t2";
    assert.deepEqual((await store.land([id], human, to)).gone, [id], "another terminal does not have it");
    let pieces = 0;
    const film = await store.take(req(new ReadableStream({ pull(c) { if (++pieces > 40) c.close(); else c.enqueue(new Uint8Array(1024 * 1024)); } })), "film.mov", human);
    assert.deepEqual([film.error, pieces < 15, fs.readdirSync(at("small"))], ["too_large", true, []], "it stops where hc stops, and does not take the rest first");
    tight.close(); store.close();
  }
  console.log("attached.test.mjs: passed");
} finally {
  proc.kill(); await proc.exited;
  fs.rmSync(dir, { recursive: true, force: true });
}
