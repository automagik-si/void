/**
 * The world: the small server between spaces (docs/WORLD.md). It knows people, spaces, and a copy of every share, and
 * tells each space which doors its person has. It holds nothing of what is in a space, and it cannot make a share: only
 * the space it is of can sign one (signed.mjs).
 *
 * It has a key of its own, beside the kernel's secret, and signs passes with it: "this person is at your door now, by this
 * share". A space keeps the public half from the day it joins. Without that key nobody goes in anywhere, so keep it.
 *
 * All it knows are things in a kernel of its own, which keeps the record of who changed what. This is the guard before it.
 *
 *   WORLD_KERNEL_URL=… WORLD_KERNEL_TOKEN_FILE=… WORLD_ADDRESS=https://… bun world/world.mjs
 *   …the same… bun world/world.mjs invite "Ada" ada@example.org      prints a code that works once
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createKernel } from "../bridge/kernel.mjs";
import { addressOf, colorOf, isRequest, isShare, nameOf, newKey, readSigned, signPass, FRESH_MS } from "./signed.mjs";

const need = (name) => process.env[name] || (console.error(`[world] ${name} is not set.`), process.exit(2));
const ADDRESS = new URL(need("WORLD_ADDRESS")).origin, KERNEL = need("WORLD_KERNEL_URL");
const LOCAL = ["127.0.0.1", "localhost"].includes(new URL(ADDRESS).hostname); // a world on one computer, to try it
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
  person: { type: "object", required: ["name", "handle"], additionalProperties: false, properties: { name: text, handle: text } },
  code: { type: "object", required: ["person", "hash"], additionalProperties: false, properties: { person: text, hash: text } },
  space: { type: "object", required: ["person", "name", "address", "key"], additionalProperties: false, properties: { person: text, name: text, address: text, key: text, color: text } },
  share: { type: "object", required: ["space", "person", "what", "may", "at", "sig"], additionalProperties: false, properties: { space: text, person: text, what: text, may: text, at: { type: "number" }, sig: text } },
};
async function put(id, kind, data, by) { await ask("/objects", { id, kind, data, actor_id: by }); all.set(id, { id, kind, data }); }
async function drop(id, by) { await ask("/objects/remove", { id, actor_id: by }); all.delete(id); }
const of = (kind) => [...all.values()].filter((t) => t.kind === kind);
const get = (kind, id) => { const t = all.get(id); return t?.kind === kind ? t.data : null; };
async function open() {
  const there = new Map((await ask("/ontology")).types.map((k) => [k.kind, k]));
  for (const [kind, schema] of Object.entries(KINDS)) if (JSON.stringify(there.get(kind)?.schema) !== JSON.stringify(schema)) await ask("/ontology/define", { kind, label: kind, schema, registered_by: "world" });
  for (const t of (await ask("/world")).objects) if (KINDS[t.kind]) all.set(t.id, { id: t.id, kind: t.kind, data: t.data });
}

if (process.argv[2] === "invite") {
  const [name, handle] = [nameOf(process.argv[3]), handleOf(process.argv[4])];
  if (!name || !handle.includes("@")) { console.error('Say who: invite "Ada" ada@example.org'); process.exit(2); }
  await open();
  const known = of("person").find((p) => p.data.handle === handle)?.id, person = known ?? `person-${newId()}`;
  if (!known) await put(person, "person", { name, handle }, "world");
  const code = crypto.randomBytes(20).toString("base64url");
  await put(`code-${newId()}`, "code", { person, hash: hash(code) }, "world");
  console.log(code);
  process.exit(0);
}

/** The world's own key: made at the first start, for this account only. */
function ownKey() {
  const file = process.env.WORLD_KEY_FILE || path.join(path.dirname(process.env.WORLD_KERNEL_TOKEN_FILE), "world-key.json");
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (err) { if (err.code !== "ENOENT") throw new Error(`${file} cannot be read: ${err.message}`); }
  const made = newKey();
  fs.writeFileSync(file, JSON.stringify(made), { mode: 0o600, flag: "wx" });
  return made;
}
const KEY = ownKey();
const seen = new Map(); // nonces of the last minutes: a request counts once
const lines = new Map(); // space -> the lines it holds open, to be told at once
const tell = (spaces) => { for (const id of new Set(spaces)) for (const line of lines.get(id) ?? []) line("doors"); };
/** Whoever left the world is in no door and in no share any more, whatever a space still has written down. */
const here = (person) => Boolean(get("person", person));
const spacesOf = (person) => of("space").filter((s) => s.data.person === person);
let turn = Promise.resolve();
/** One change at a time: a code is used once, whoever is faster. */
const inTurn = (run) => { const done = turn.then(run); turn = done.catch(() => {}); return done; };

/** What a space hears: the doors of its person, from which addresses its own guests may look at it, and which of its shares hold here. */
function view(id) {
  const mine = get("space", id);
  const doors = of("share").filter((s) => s.data.person === mine.person).flatMap(({ id: share, data }) => {
    const there = get("space", data.space);
    return there && here(there.person) ? [{ share: share.slice(6), name: there.name, by: get("person", there.person).name, address: there.address, may: data.may, at: data.at, ...(there.color && { color: there.color }) }] : [];
  });
  const its = of("share").filter((s) => s.data.space === id && here(s.data.person)), guests = [...new Set(its.flatMap((s) => spacesOf(s.data.person).map((g) => g.data.address)))];
  return { ok: true, person: { id: mine.person, name: get("person", mine.person).name }, doors, guests, holds: its.map((s) => s.id.slice(6)), key: KEY.key };
}
const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const no = (status, error, message) => json({ ok: false, error, message }, status);
const about = (b) => ({ name: nameOf(b.name), address: addressOf(b.address, LOCAL), color: colorOf(b.color) });

const ROUTES = {
  /** A space comes in with a code its person was given, and with the key it keeps. */
  "POST /join": async ({ signed, says, b }) => {
    const { name, address, color } = about(b);
    if (!isRequest(b.key, signed, says)) return no(401, "not_signed", "This is not signed by the key it brings.");
    if (!name || !address) return no(400, "bad_space", "A space needs a name and an https address with a name of its own.");
    const code = of("code").find((c) => c.data.hash === hash(String(b.code)));
    if (!code) return no(403, "code_over", "This code is not known. Each works once: ask for a new one.");
    const id = `space-${newId()}`;
    await drop(code.id, id);
    await put(id, "space", { person: code.data.person, name, address, key: b.key, ...(color && { color }) }, id);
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
    return json({ ok: true, pass: signPass(KEY.secret, { space: share.space, share: b.share, person, name: get("person", person).name, at: Date.now(), nonce: newId() }) });
  },
  /** How a space is now, with all its shares: what is not among them any more is over. */
  "PUT /me": async ({ id, b }) => {
    const old = get("space", id), { name, address, color } = about(b), shares = Array.isArray(b.shares) ? b.shares.filter((s) => here(s?.person)) : null;
    if (!name || !address || !shares) return no(400, "bad_space", "A space needs a name, its address and its shares.");
    for (const s of b.shares) {
      const other = get("share", `share-${s?.id}`);
      if (s?.space !== id || !isShare(old.key, s) || (other && other.space !== id)) return no(400, "bad_share", "A share is not signed by this space.");
    }
    const now = { person: old.person, name, address, key: old.key, ...(color && { color }) }, moved = JSON.stringify(now) !== JSON.stringify(old);
    const touched = [], mine = () => of("share").filter((s) => s.data.space === id), wanted = new Set(shares.map((s) => `share-${s.id}`));
    if (moved) await put(id, "space", now, id);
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
    const over = () => { clearInterval(beat); lines.get(id)?.delete(line); };
    const body = new ReadableStream({
      start(to) {
        line = (word) => { try { to.enqueue(new TextEncoder().encode(`${word}\n`)); } catch { over(); } };
        if (!lines.has(id)) lines.set(id, new Set());
        lines.get(id).add(line);
        line("doors");
        beat = setInterval(() => line(""), 15_000);
        req.signal.addEventListener("abort", over);
      },
      cancel: over,
    });
    return new Response(body, { headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
  },
};

await open();
const at = new URL(ADDRESS), server = Bun.serve({
  hostname: process.env.WORLD_HOST || "127.0.0.1", port: Number(process.env.WORLD_PORT || at.port), maxRequestBodySize: MAX_BODY, idleTimeout: 60,
  async fetch(req) {
    const url = new URL(req.url), run = ROUTES[`${req.method} ${url.pathname}`];
    if (req.method === "GET" && url.pathname === "/health") return json({ ok: true, service: "void-world" });
    if (!run || url.search) return no(404, "not_here", "There is nothing here.");
    const raw = await req.text(), signed = readSigned(req.headers.get("void-signed")), joins = url.pathname === "/join";
    const says = { world: ADDRESS, method: req.method, path: url.pathname, body: raw }, id = signed?.space;
    if (!signed || (!joins && !(here(get("space", id)?.person) && isRequest(get("space", id).key, signed, says)))) return no(401, "not_signed", "Only a space of this world is answered.");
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
console.log(`[world] ${ADDRESS} is open, port ${server.port}: ${of("person").length} people, ${of("space").length} spaces, ${of("share").length} shares`);
