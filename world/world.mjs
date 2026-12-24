/**
 * The world: the small server between spaces (docs/WORLD.md). It knows people, spaces, and a copy of every share, and
 * tells each space which doors its person has. It holds nothing of what is in a space, and it cannot make a share: only
 * the space it is of can sign one (signed.mjs).
 *
 * It has a key of its own, beside the kernel's secret, and signs passes with it: "this person is at your door now, by this
 * share". A space keeps the public half from the day it joins. Without that key nobody goes in anywhere, so keep it.
 *
 * What it knows are things in a kernel of its own, which keeps the record of who changed what. This is the guard before it.
 * Only visits are files beside its key, so that each can be forgotten by itself.
 *
 *   WORLD_KERNEL_URL=… WORLD_KERNEL_TOKEN_FILE=… WORLD_ADDRESS=https://… bun world/world.mjs
 *   …the same… bun world/world.mjs invite "Ada" ada@example.org      prints a code that works once
 *   …                              keeper ada@example.org            she invites, removes and ends from her own space's profile
 *   …                              people | visits | remove ada@example.org | end <share>
 * All of them also while the world runs: it reads what they wrote.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { createKernel } from "../bridge/kernel.mjs";
import { addressOf, BEHIND, colorOf, CONTRACT, contractOf, isLoopback, isRequest, isShare, nameOf, newKey, readSigned, signPass, FRESH_MS } from "./signed.mjs";

const need = (name) => process.env[name] || (console.error(`[world] ${name} is not set.`), process.exit(2));
const ADDRESS = new URL(need("WORLD_ADDRESS")).origin, KERNEL = need("WORLD_KERNEL_URL");
const LOCAL = ["127.0.0.1", "localhost"].includes(new URL(ADDRESS).hostname); // a world on one computer, to try it
const BEAT = 2000; // an open line says a byte this often, in ms, and tells the space so: who hears nothing for two and a half of them knows that it is cut
const MAX_BODY = 1 << 20; // what the kernel takes in one request
const kernel = createKernel({ url: KERNEL, tokenFile: need("WORLD_KERNEL_TOKEN_FILE"), log: (line) => console.error(line.replace("[void-bridge]", "[world]")) });
const hash = (text) => crypto.createHash("sha256").update(text).digest("hex");
const newId = () => crypto.randomBytes(12).toString("hex");
const handleOf = (text) => String(text ?? "").trim().toLowerCase();

const all = new Map(); // id -> { id, kind, data }, as the kernel has it
async function ask(path, body) {
  const r = await kernel.fetch(`${KERNEL}${path}`, { ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), signal: AbortSignal.timeout(5000) });
  const d = await r.json();
  if (!r.ok || d.ok === false) throw new Error(d.message ?? d.error ?? `the kernel says ${r.status}`);
  return d;
}
const text = { type: "string" };
const KINDS = {
  person: { type: "object", required: ["name", "handle"], additionalProperties: false, properties: { name: text, handle: text, keeper: { type: "boolean" } } },
  code: { type: "object", required: ["person", "hash"], additionalProperties: false, properties: { person: text, hash: text } },
  space: { type: "object", required: ["person", "name", "address", "key"], additionalProperties: false, properties: { person: text, name: text, address: text, key: text, color: text, keeps: { type: "number" }, log_keeps: { type: "number" } } },
  share: { type: "object", required: ["space", "person", "what", "may", "at", "sig"], additionalProperties: false, properties: { space: text, person: text, what: text, may: text, at: { type: "number" }, sig: text } },
  // A share that was ended here. It stays, so that the space's next word does not bring the share back.
  ended: { type: "object", required: ["space", "at"], additionalProperties: false, properties: { space: text, at: { type: "number" } } },
};
async function put(id, kind, data, by) { await ask("/objects", { id, kind, data, actor_id: by }); all.set(id, { id, kind, data }); }
async function drop(id, by) { await ask("/objects/remove", { id, actor_id: by }); all.delete(id); }
const of = (kind) => [...all.values()].filter((t) => t.kind === kind);
const get = (kind, id) => { const t = all.get(id); return t?.kind === kind ? t.data : null; };
const KEY_FILE = process.env.WORLD_KEY_FILE || path.join(path.dirname(process.env.WORLD_KERNEL_TOKEN_FILE), "world-key.json"), VISITS = path.join(path.dirname(KEY_FILE), "visits");
/**
 * Who was where, by which share, and which things they changed there: never what is in them, nor what they are called. Each visit
 * is a file of its own and not a thing in the kernel. What the kernel ever heard stays in its log, whose oldest part can only go for
 * everybody at once. A visit has to go when the space it was in forgets, and what the world remembers of the others has to stay.
 */
const visits = {
  file: (id) => path.join(VISITS, `${id}.json`),
  get(id) { try { return JSON.parse(fs.readFileSync(visits.file(id), "utf8")); } catch (err) { if (err.code === "ENOENT") return null; throw err; } },
  put(id, visit) {
    fs.mkdirSync(VISITS, { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${visits.file(id)}.new`, JSON.stringify(visit), { mode: 0o600, flush: true });
    fs.renameSync(`${visits.file(id)}.new`, visits.file(id));
  },
  drop: (id) => fs.rmSync(visits.file(id), { force: true }),
  /** What was being written when the computer went off. */
  tidy() { for (const f of fs.existsSync(VISITS) ? fs.readdirSync(VISITS) : []) if (f.endsWith(".new")) fs.rmSync(path.join(VISITS, f), { force: true }); },
  all: () => (fs.existsSync(VISITS) ? fs.readdirSync(VISITS) : []).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).map((id) => ({ id, data: visits.get(id) })).filter((v) => v.data),
};
async function open() {
  const there = new Map((await ask("/ontology")).types.map((k) => [k.kind, k]));
  for (const [kind, schema] of Object.entries(KINDS)) if (!isDeepStrictEqual(there.get(kind)?.schema, schema)) await ask("/ontology/define", { kind, label: kind, schema, registered_by: "world" });
  await readAll();
}
let seq = 0; // how far the kernel's record is read
async function readAll() {
  const w = await ask("/world");
  all.clear();
  for (const t of w.objects) if (KINDS[t.kind]) all.set(t.id, { id: t.id, kind: t.kind, data: t.data });
  seq = w.events_count ?? 0;
}
/** Reads what a command of the keeper wrote beside this. True: there was something. */
async function catchUp() {
  const fresh = new Map();
  let at = seq;
  for (let more = true; more;) {
    const d = await ask(`/events?since=${at}`);
    if (d.head_seq < at || d.first_seq > at + 1) { await readAll(); return true; } // another record, or one that forgot what was not read yet
    for (const e of d.events) {
      if (e.kind === "object.created" || e.kind === "object.updated") fresh.set(e.object_id, e.payload.object);
      else if (e.kind === "object.removed") fresh.set(e.object_id, null);
      at = e.seq;
    }
    more = d.more && d.events.length > 0;
  }
  seq = at;
  let any = false; // what this server wrote itself it knows
  for (const [id, o] of fresh) {
    if (!o) any = all.delete(id) || any;
    else if (KINDS[o.kind] && !isDeepStrictEqual(all.get(id)?.data, o.data)) { all.set(id, { id, kind: o.kind, data: o.data }); any = true; }
  }
  return any;
}

// ---- What the keeper does, by command or from their own space. Each gives the spaces that should hear of it ----
async function invite(name, handle, by) {
  const known = of("person").find((p) => p.data.handle === handle)?.id, person = known ?? `person-${newId()}`;
  if (!known) await put(person, "person", { name, handle }, by);
  const code = crypto.randomBytes(20).toString("base64url");
  await put(`code-${newId()}`, "code", { person, hash: hash(code) }, by);
  return code;
}
/** This share is over for good, whatever its space still has written down. */
async function end(share, by) {
  const { space, person } = get("share", share);
  await put(`ended-${share.slice(6)}`, "ended", { space, at: Date.now() }, by);
  await drop(share, by);
  return [space, ...spacesOf(person).map((s) => s.id)];
}
/** A visit is remembered as long as the space it was in remembers. The log is of everybody: it is as long as a keeper of this world wants, the one who wants it longest, and stays when none has said. */
async function forget() {
  await readOn();
  const DAY = 86_400_000, now = Date.now();
  for (const v of visits.all()) {
    const keeps = (get("space", v.data.space) ?? v.data).keeps;
    if (keeps && (v.data.until ?? v.data.from) < now - keeps * DAY) visits.drop(v.id);
  }
  const said = of("space").filter((s) => s.data.log_keeps && get("person", s.data.person)?.keeper).map((s) => s.data.log_keeps);
  if (said.length) await ask("/history/forget", { before: now - Math.max(...said) * DAY, actor_id: "owner" });
}
const old = () => inTurn(forget).catch((err) => console.error(`[world] What is old could not be forgotten: ${err.message}`));
/** Somebody leaves with all their spaces, and with what is shared by them and with them. The record of visits stays. */
async function remove(person, by) {
  const its = spacesOf(person).map((s) => s.id), touched = [];
  await drop(person, by); // first: from here on nothing of theirs is answered
  for (const v of visits.all()) { const keeps = its.includes(v.data.space) && get("space", v.data.space).keeps; if (keeps) visits.put(v.id, { ...v.data, keeps }); }
  for (const s of of("share")) if (s.data.person === person || its.includes(s.data.space)) { touched.push(s.data.space, ...spacesOf(s.data.person).map((x) => x.id)); await drop(s.id, by); }
  for (const id of [...of("code").filter((c) => c.data.person === person).map((c) => c.id), ...its]) await drop(id, by);
  return touched;
}
const spacesOf = (person) => of("space").filter((s) => s.data.person === person);
const COMMANDS = {
  async invite(called, address) {
    const [name, handle] = [nameOf(called), handleOf(address)];
    if (!name || !handle.includes("@")) return 'Say who: invite "Ada" ada@example.org';
    const code = await invite(name, handle, "world");
    console.log(code);
    console.error(`Send them this, in a message of yours: ${ADDRESS}/#${code}`);
  },
  async keeper(address) {
    const p = of("person").find((x) => x.data.handle === handleOf(address));
    if (!p) return "Nobody here signs in with that address.";
    await put(p.id, "person", { ...p.data, keeper: true }, "world");
  },
  async remove(address) { const p = of("person").find((x) => x.data.handle === handleOf(address)); if (!p) return "Nobody here signs in with that address."; await remove(p.id, "world"); },
  async end(share) { if (!get("share", `share-${share}`)) return "There is no such share."; await end(`share-${share}`, "world"); },
  async people() { for (const p of people()) { console.log(`${p.name} <${p.handle}>${p.keeper ? ", keeper" : ""}: ${p.spaces.map((s) => `${s.name} ${s.address}`).join(", ") || "no space yet"}`); for (const s of p.shares) console.log(`  ${s.id}  ${s.space} for ${s.with}, ${s.may}`); } },
  async visits() { for (const { data: v } of visits.all().sort((a, b) => a.data.from - b.data.from)) console.log(`${new Date(v.from).toISOString()} ${v.until ? new Date(v.until).toISOString() : "now"}  ${get("person", v.person)?.name ?? v.person} in ${get("space", v.space)?.name ?? v.space}, share ${v.share}${v.edited?.length ? `, edited ${v.edited.join(" ")}` : ""}`); },
};
/** Everybody, with their spaces and what they share: for the keeper alone. */
const people = () => of("person").map(({ id, data: { name, handle, keeper } }) => ({
  id, name, handle, ...(keeper && { keeper }), spaces: spacesOf(id).map((s) => ({ name: s.data.name, address: s.data.address })),
  shares: of("share").filter((s) => get("space", s.data.space)?.person === id).map((s) => ({ id: s.id.slice(6), space: get("space", s.data.space).name, with: get("person", s.data.person)?.name ?? "somebody who left", may: s.data.may })),
}));

if (process.argv[2]) {
  const run = Object.hasOwn(COMMANDS, process.argv[2]) ? COMMANDS[process.argv[2]] : async () => `Say one of: ${Object.keys(COMMANDS).join(", ")}`;
  await open();
  const wrong = await run(...process.argv.slice(3));
  if (wrong) console.error(wrong);
  process.exit(wrong ? 2 : 0);
}

/** The world's own key: made at the first start, for this account only. */
function ownKey() {
  try { return JSON.parse(fs.readFileSync(KEY_FILE, "utf8")); } catch (err) { if (err.code !== "ENOENT") throw new Error(`${KEY_FILE} cannot be read: ${err.message}`); }
  const made = newKey();
  fs.writeFileSync(KEY_FILE, JSON.stringify(made), { mode: 0o600, flag: "wx" });
  return made;
}
const KEY = ownKey();
const seen = new Map(); // nonces of the last minutes: a request counts once
const lines = new Map(); // space -> the lines it holds open, to be told at once
const passes = new Map(); // nonce -> what it was given for: only who had a pass can be said to have been somewhere
/** They ask again. Whoever is not here any more loses the line, and hears why when they come back for it. */
const tell = (spaces) => { for (const id of new Set(spaces)) for (const line of [...(lines.get(id) ?? [])]) here(get("space", id)?.person) ? line.say("doors") : line.end(); };
/** Whoever left the world is in no door and in no share any more, whatever a space still has written down. */
const here = (person) => Boolean(get("person", person));
let turn = Promise.resolve();
/** One change at a time: a code is used once, whoever is faster. */
const inTurn = (run) => { const done = turn.then(run); turn = done.catch(() => {}); return done; };

/** Reads on, and tells everybody when somebody else changed something. */
const readOn = async () => { if (await catchUp()) tell([...lines.keys()]); };

/** What a space hears: the doors of its person, from which addresses its own guests may look at it, and which of its shares hold here. */
function view(id) {
  const mine = get("space", id);
  const doors = of("share").filter((s) => s.data.person === mine.person).flatMap(({ id: share, data }) => {
    const there = get("space", data.space);
    return there && here(there.person) ? [{ share: share.slice(6), name: there.name, by: get("person", there.person).name, address: there.address, may: data.may, at: data.at, ...(there.color && { color: there.color }) }] : [];
  });
  const its = of("share").filter((s) => s.data.space === id && here(s.data.person)), guests = [...new Set(its.flatMap((s) => spacesOf(s.data.person).map((g) => g.data.address)))];
  const { name, keeper } = get("person", mine.person);
  return { ok: true, person: { id: mine.person, name, ...(keeper && { keeper }) }, doors, guests, holds: its.map((s) => s.id.slice(6)), ended: of("ended").filter((s) => s.data.space === id).map((s) => s.id.slice(6)), key: KEY.key };
}
const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "Void-Contract": String(CONTRACT) } });
const no = (status, error, message) => json({ ok: false, error, message }, status);
const KEEPERS = new Set(["GET /people", "POST /people/invite", "POST /people/remove", "POST /shares/end"]);
const daysOf = (n) => (Number.isInteger(n) && n > 0 ? n : null);
const about = (b) => ({ name: nameOf(b.name), address: addressOf(b.address, LOCAL), color: colorOf(b.color), keeps: daysOf(b.keeps), log_keeps: daysOf(b.log_keeps) });

const ROUTES = {
  /** A space comes in with a code its person was given, and with the key it keeps. */
  "POST /join": async ({ signed, says, b }) => {
    const { name, address, color, keeps } = about(b);
    if (!isRequest(b.key, signed, says)) return no(401, "not_signed", "This is not signed by the key it brings.");
    if (!name || !address) return no(400, "bad_space", "A space needs a name and an https address with a name of its own.");
    await readOn(); // the code may be from just now
    const code = of("code").find((c) => c.data.hash === hash(String(b.code)));
    if (!code) return no(403, "code_over", "This code is not known. Each works once: ask for a new one.");
    const id = `space-${newId()}`;
    await drop(code.id, id);
    await put(id, "space", { person: code.data.person, name, address, key: b.key, ...(color && { color }), ...(keeps && { keeps }) }, id);
    tell(of("share").filter((s) => s.data.person === code.data.person).map((s) => s.data.space)); // who shared with them already lets them look from here
    return json({ ...view(id), space: id });
  },
  /** Somebody to share with, by the address they sign in with, all of it. There is no list of people to look through. */
  "POST /people/find": async ({ b }) => {
    const p = of("person").find((x) => x.data.handle === handleOf(b.handle));
    return p ? json({ ok: true, person: { id: p.id, name: p.data.name } }) : no(404, "not_known", "Nobody in this world signs in with that address.");
  },
  /** Its person goes in at one of their doors, now. */
  "POST /pass": async ({ id, b }) => {
    const share = get("share", `share-${b.share}`), { person } = get("space", id);
    if (!share || share.person !== person || !here(get("space", share.space)?.person)) return no(404, "not_found", "This door is not here any more.");
    if (b.from && !isLoopback(b.from)) return no(400, "bad_from", "A visit starts at the address of a space, or on its owner's own computer.");
    const at = Date.now(), nonce = newId();
    for (const [old, p] of passes) { if (at - p.at <= 2 * FRESH_MS) break; passes.delete(old); }
    passes.set(nonce, { space: share.space, share: b.share, person, at });
    const { name, handle: login } = get("person", person); // as its keeper wrote it down, never as the visitor says
    return json({ ok: true, pass: signPass(KEY.secret, { space: share.space, share: b.share, person, login, name, at, nonce, from: b.from || "" }) });
  },
  /** A space says how a visit to it goes. Who it is and by which share the world knows from the pass. */
  "POST /visit": async ({ id, b }) => {
    const known = /^[0-9a-f]{24}$/.test(b.visit), pass = known && passes.get(b.visit), was = (known && visits.get(b.visit)) || (pass && { space: pass.space, person: pass.person, share: pass.share, from: Date.now() });
    if (was?.space !== id || was.until) return no(404, "not_found", "Nobody came with that.");
    const edited = [...new Set(Array.isArray(b.edited) ? b.edited : [])].filter((x) => typeof x === "string" && /^[\w.-]{1,96}$/.test(x));
    visits.put(b.visit, { ...was, ...(edited.length && { edited }), ...(b.over === true && { until: Date.now() }) });
    return json({ ok: true });
  },
  // ---- From the space of a keeper ----
  "GET /people": async () => json({ ok: true, people: people() }),
  "POST /people/invite": async ({ id, b }) => {
    const [name, handle] = [nameOf(b.name), handleOf(b.handle)];
    return !name || !handle.includes("@") ? no(400, "bad_words", "Say what they are called and the address they sign in with.") : json({ ok: true, invitation: `${ADDRESS}/#${await invite(name, handle, id)}` });
  },
  "POST /people/remove": async ({ id, b }) => {
    if (!get("person", b.person)) return no(404, "not_found", "They are not here any more.");
    if (b.person === get("space", id).person) return no(400, "yourself", "You cannot remove yourself.");
    const had = spacesOf(b.person).map((s) => s.id);
    tell([...(await remove(b.person, id)), ...had]);
    return json({ ok: true });
  },
  "POST /shares/end": async ({ id, b }) => {
    if (!get("share", `share-${b.share}`)) return no(404, "not_found", "This share is over already.");
    tell(await end(`share-${b.share}`, id));
    return json({ ok: true });
  },
  /** How a space is now, with all its shares: what is not among them any more is over. */
  "PUT /me": async ({ id, b }) => {
    const old = get("space", id), { name, address, color, keeps, log_keeps } = about(b), shares = Array.isArray(b.shares) ? b.shares.filter((s) => here(s?.person) && !get("ended", `ended-${s.id}`)) : null;
    if (!name || !address || !shares) return no(400, "bad_space", "A space needs a name, its address and its shares.");
    for (const s of b.shares) {
      const other = get("share", `share-${s?.id}`);
      if (s?.space !== id || !isShare(old.key, s) || (other && other.space !== id)) return no(400, "bad_share", "A share is not signed by this space.");
    }
    const now = { person: old.person, name, address, key: old.key, ...(color && { color }), ...(keeps && { keeps }), ...(log_keeps && { log_keeps }) }, moved = !isDeepStrictEqual(now, old), longer = now.keeps !== old.keeps || now.log_keeps !== old.log_keeps;
    const touched = [], mine = () => of("share").filter((s) => s.data.space === id), wanted = new Set(shares.map((s) => `share-${s.id}`));
    if (moved) await put(id, "space", now, id);
    if (longer) await forget();
    if (moved) touched.push(...mine().map((s) => s.data.person));
    for (const s of mine()) if (!wanted.has(s.id)) { await drop(s.id, id); touched.push(s.data.person); }
    for (const { id: share, sig, space, person, what, may, at } of shares) if (get("share", `share-${share}`)?.sig !== sig) { await put(`share-${share}`, "share", { space, person, what, may, at, sig }, id); touched.push(person); }
    // Whoever shares with somebody in this space lets them look from its new address.
    const hosts = moved ? of("share").filter((s) => s.data.person === old.person).map((s) => s.data.space) : [];
    tell([...touched.flatMap((p) => spacesOf(p).map((s) => s.id)), ...hosts].filter((s) => s !== id));
    return json(view(id));
  },
  "GET /me": async ({ id }) => json(view(id)),
  /** A line that stays open. A word on it means: ask again. It also says that the world is there. */
  "GET /wait": async ({ id, req }) => {
    let line, beat;
    const over = () => { clearInterval(beat); lines.get(id)?.delete(line); if (!lines.get(id)?.size) lines.delete(id); };
    const body = new ReadableStream({
      start(to) {
        const say = (word) => { try { to.enqueue(new TextEncoder().encode(`${word}\n`)); } catch { over(); } };
        line = { say, end: () => { over(); try { to.close(); } catch { /* it is */ } } };
        if (!lines.has(id)) lines.set(id, new Set());
        lines.get(id).add(line);
        say("doors");
        beat = setInterval(() => say(""), BEAT);
        req.signal.addEventListener("abort", over);
      },
      cancel: over,
    });
    return new Response(body, { headers: { "Content-Type": "text/plain", "Cache-Control": "no-store", "Void-Contract": String(CONTRACT), "Void-Beat": String(BEAT) } });
  },
};

await open();
visits.tidy();
await old(); // before the first answer
const at = new URL(ADDRESS), server = Bun.serve({
  hostname: process.env.WORLD_HOST || "127.0.0.1", port: Number(process.env.WORLD_PORT || at.port), maxRequestBodySize: MAX_BODY, idleTimeout: 60,
  async fetch(req) {
    const url = new URL(req.url), run = ROUTES[`${req.method} ${url.pathname}`];
    if (req.method === "GET" && url.pathname === "/health") return json({ ok: true, service: "void-world" });
    if (!run || url.search) return no(404, "not_here", "There is nothing here.");
    const raw = await req.text(), signed = readSigned(req.headers.get("void-signed")), joins = url.pathname === "/join";
    const says = { world: ADDRESS, method: req.method, path: url.pathname, body: raw }, id = signed?.space;
    const theirs = contractOf(req.headers);
    if (signed && theirs !== CONTRACT) return no(426, "other_contract", BEHIND[theirs < CONTRACT ? "own" : "world"]);
    if (signed && !joins && !here(get("space", id)?.person)) return no(401, "not_in_it", "This space is not in this world.");
    if (!signed || (!joins && !isRequest(get("space", id).key, signed, says))) return no(401, "not_signed", "Only a space of this world is answered.");
    if (KEEPERS.has(`${req.method} ${url.pathname}`) && !get("person", get("space", id).person).keeper) return no(403, "keeper_only", "Only the keeper of this world does that.");
    let b = {};
    try { if (raw) b = JSON.parse(raw); } catch { b = null; }
    if (!b || typeof b !== "object") return no(400, "bad_words", "That cannot be read.");
    if (seen.has(signed.nonce)) return no(401, "used", "This was said before.");
    for (const [nonce, when] of seen) { if (Date.now() - when <= 2 * FRESH_MS) break; seen.delete(nonce); }
    seen.set(signed.nonce, Date.now());
    try { return await inTurn(() => run({ id, b, signed, says, req })); } catch (err) {
      console.error(`[world] ${req.method} ${url.pathname}: ${err.message}`);
      return no(503, "not_now", "The world cannot do that now.");
    }
  },
});
setInterval(() => void old(), 3_600_000);
setInterval(() => void inTurn(readOn).catch(() => {}), 1000); // the kernel is on this computer; while it is away nothing changes
console.log(`[world] ${ADDRESS} is open, port ${server.port}: ${of("person").length} people, ${of("space").length} spaces, ${of("share").length} shares`);
