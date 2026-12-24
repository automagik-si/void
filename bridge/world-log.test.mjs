/**
 * How long a world remembers, with a real kernel and two days that pass: the visits to a space go when that space forgets, from
 * the disk, too, and no space shortens what the world remembers of the others. Its own log is as long as its keeper says.
 * Needs a kernel binary: VOID_KERNEL_BIN, or kernel/target/release/void-kernel.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { newKey, signRequest, signShare } from "../world/signed.mjs";

const root = path.resolve(import.meta.dirname, ".."), kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel"), DAY = 86_400_000;
assert.ok(fs.existsSync(kernelBin), "build void-kernel first");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-world-log-")), state = path.join(dir, "kernel"), log = path.join(state, "void-kernel-log.jsonl");
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const [port, kernelPort] = [await freePort(), await freePort()], world = `http://127.0.0.1:${port}`, kernelUrl = `http://127.0.0.1:${kernelPort}`;
const env = { ...process.env, WORLD_ADDRESS: world, WORLD_KERNEL_URL: kernelUrl, WORLD_KERNEL_TOKEN_FILE: path.join(state, "void-kernel.token") };
async function until(what, get) { for (const end = Date.now() + 20_000; Date.now() < end; await Bun.sleep(30)) { const v = await Promise.resolve().then(get).catch(() => null); if (v) return v; } assert.fail(`not in time: ${what}`); }
const start = async (cmd, args, url) => { const c = spawn(cmd, args, { env, stdio: ["ignore", "ignore", "inherit"] }); c.done = new Promise((r) => c.on("exit", r)); await until(url, async () => (await fetch(`${url}/health`)).ok); return c; };
const command = async (...args) => { const c = spawn(process.execPath, [path.join(root, "world/world.mjs"), ...args], { env, stdio: ["ignore", "pipe", "ignore"] }); let out = ""; for await (const d of c.stdout) out += d; return out.trim(); };
const running = [];
const up = async () => { running.push(await start(kernelBin, ["serve", "--bind", `127.0.0.1:${kernelPort}`, "--state-dir", state], kernelUrl)); };
const open = async () => { running.push(await start(process.execPath, [path.join(root, "world/world.mjs")], world)); };
const stop = async () => { for (const c of running.splice(0).reverse()) { c.kill(); await c.done; } };
async function say(as, method, route, b) {
  const body = b && JSON.stringify(b), r = await fetch(world + route, { method, body, headers: signRequest({ secret: as.secret, space: as.space ?? "new", world, method, path: route, body }) });
  return { status: r.status, ...(await r.json()) };
}
async function join(name) {
  const one = { ...newKey(), name, address: `http://${name}.localhost:1`, shares: [] };
  const d = await say(one, "POST", "/join", { ...one, secret: undefined, code: await command("invite", name, `${name}@example.org`) });
  assert.equal(d.ok, true, d.message);
  return Object.assign(one, { space: d.space, person: d.person.id });
}
const tell = async (one, more = {}) => { Object.assign(one, more); const d = await say(one, "PUT", "/me", { name: one.name, address: one.address, shares: one.shares, keeps: one.keeps, log_keeps: one.log_keeps }); assert.equal(d.ok, true, d.message); return d; };
async function share(from, to) {
  const s = signShare(from.secret, { id: crypto.randomBytes(12).toString("hex"), space: from.space, person: to.person, what: "space", may: "edit", at: Date.now() });
  await tell(from, { shares: [...from.shares, s] });
  return s.id;
}
/** Somebody goes in, changes a thing and leaves. Gives the number the world knows the visit by. */
async function visit(who, where, id) {
  const { pass } = await say(who, "POST", "/pass", { share: id }), { nonce } = JSON.parse(Buffer.from(pass, "base64url"));
  assert.equal((await say(where, "POST", "/visit", { visit: nonce, edited: ["note-1"] })).ok, true);
  for (const wrong of [`../visits/${nonce}`, "../world-key", "", null, { x: 1 }]) assert.equal((await say(where, "POST", "/visit", { visit: wrong, over: true })).status, 404, "a visit is what the world gave a pass for, by no other name");
  assert.equal((await say(where, "POST", "/visit", { visit: nonce, over: true })).ok, true);
  return nonce;
}
const files = () => fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).filter((f) => fs.statSync(f).isFile());
/** Which files of the world still say it, whatever they are. */
const saying = (word) => files().filter((f) => f.includes(word) || fs.readFileSync(f, "utf8").includes(word)).map((f) => path.relative(dir, f));
const twoDays = () => { for (const f of files()) if (/\.jsonl?$/.test(f)) fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/"(occurred_at_ms|from|until)":(\d{13})/g, (_, what, ms) => `"${what}":${ms - 2 * DAY}`), { mode: 0o600 }); };
const events = async () => (await (await fetch(`${kernelUrl}/events?since=0`, { headers: { Authorization: `Bearer ${fs.readFileSync(env.WORLD_KERNEL_TOKEN_FILE, "utf8").trim()}` } })).json());

try {
  await up();
  await open();
  const [kay, ada, ben, cid] = [await join("kay"), await join("ada"), await join("ben"), await join("cid")];
  await command("keeper", "kay@example.org");
  const toBen = await share(ada, ben), toAda = await share(ben, ada), ended = await share(ben, cid);
  const [atAda, atBen] = [await visit(ben, ada, toBen), await visit(ada, ben, toAda)];
  await until("she is the keeper", async () => (await say(kay, "GET", "/people")).ok);
  assert.equal((await say(kay, "POST", "/shares/end", { share: ended })).ok, true);
  assert.equal((await say(kay, "POST", "/people/remove", { person: cid.person })).ok, true);
  assert.equal((await command("visits")).split("\n").length, 2);

  // Two days pass.
  await stop();
  fs.copyFileSync(path.join(state, `visits/${atAda}.json`), path.join(state, `visits/${atAda}.json.new`)); // the computer went off while it wrote
  twoDays();
  await up();
  await open();
  const all = (await events()).events.length;
  assert.equal((await command("visits")).split("\n").length, 2, "a visit is there after a start");
  const told = async () => { const { first_seq, events: e } = await events(); return { first_seq, invited: e.some((x) => x.kind === "object.created" && x.object_id === cid.person), removed: e.find((x) => x.kind === "object.removed" && x.object_id === cid.person)?.actor_id, ended: e.find((x) => x.object_id === `ended-${ended}`)?.actor_id }; };
  const whole = { first_seq: 1, invited: true, removed: kay.space, ended: kay.space };

  // One space wants a day, the other said nothing.
  await tell(ada, { keeps: 1 });
  assert.deepEqual([saying(atAda), await told()], [[], whole], "the visit to her is nowhere, and there is still who was invited and removed, whose share was ended, and by whom");
  assert.notDeepEqual(saying(atBen), [], "the one to him is there");
  assert.match(await command("visits"), /^\S+ \S+ +ada in ben, share \w+.*note-1$/);
  assert.ok((await events()).events.length >= all);

  // The world's own log: only its keeper says how long, and of two of them who wants it longer.
  await tell(ada, { log_keeps: 1 });
  assert.deepEqual(await told(), whole, "somebody who does not keep the world says nothing about it");
  await command("keeper", "ben@example.org");
  await until("he is one, too", async () => (await say(ben, "GET", "/people")).ok);
  await tell(ben, { log_keeps: 30 });
  await tell(kay, { log_keeps: 1 });
  assert.deepEqual(await told(), whole, "not as long as another keeper wants more");
  await tell(ben, { log_keeps: undefined });
  const now = await told();
  assert.ok(now.first_seq > all && !now.invited && !now.removed && !now.ended, JSON.stringify(now));
  assert.notDeepEqual(saying(atBen), [], "his visits are his to forget");
  assert.deepEqual((await say(ada, "GET", "/me")).doors.map((d) => d.share), [toAda], "and what holds, holds");
  // A world that was off while a visit grew too old does not show it when it is back.
  const late = await visit(ben, ada, toBen);
  await stop();
  twoDays();
  await up();
  await open();
  assert.deepEqual(saying(late), [], "gone before the first answer");
  console.log("world log: ok");
} finally {
  await stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
