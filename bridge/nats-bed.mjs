/**
 * The river's way to others, over NATS (docs/RIVER.md): what programs and other computers put into the bucket can be used under its name
 * at once, and what is for everybody here goes out. A message is { value, for } or { lost: "why it is not known" }. `for` is in ms, has to be
 * there and counts up to LONGEST, so nothing outlives its writer for long. Its time is what the NATS server wrote on it, compared with that
 * server's own clock, so nobody's clock has to be right.
 *
 * A first part that is read here is never taken from there, also while its spring is off, so nobody there can fake it. What is private never goes
 * out, nor do sums of money: a sign-in at that server does not say who may read there. What went out and is lost here, or is private from now on,
 * is taken back. Each message says `by` which Void it is, so that one that began anew knows from the bucket what it sent before.
 */
import { jetstreamManager } from "@nats-io/jetstream";
import { Kvm } from "@nats-io/kv";
import { connect, credsAuthenticator } from "@nats-io/transport-node";
import fs from "node:fs";
import path from "node:path";
import { clock, LOOKING, slipped } from "../web/app/src/lease.ts";
import { partsOf } from "./river.mjs";

const AWAY = "The server of the river does not answer", KEY = 1000; // NATS ends a line whose key is far longer
/** The longest that a value from outside counts, in ms. */
export const LONGEST = 3_600_000;
/** The key of a name: each "/" is a ".", because NATS gives rights by the pieces between them. Letters, digits, - and _ stay, everything else is =hex, and an empty piece is "=". */
export const keyOf = (name) => name.split("/").map((piece) => [...Buffer.from(piece)].map((b) => { const c = String.fromCharCode(b); return /[\w-]/.test(c) ? c : `=${b.toString(16).padStart(2, "0")}`; }).join("") || "=").join(".");
/** null for a key that keyOf would not write, so no two keys are one name. */
export function nameOf(key) {
  try {
    const name = key.split(".").map((piece) => (piece === "=" ? "" : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(piece.match(/=[0-9a-f]{2}|[^=]/g) ?? [], (c) => (c.length > 1 ? parseInt(c.slice(1), 16) : c.charCodeAt(0)))))).join("/");
    return keyOf(name) === key ? name : null;
  } catch { return null; }
}

/** What this Void is called in the bucket: a word that says nothing, and stays the same for as long as its state folder does. */
function nameIn(stateDir) {
  const file = path.join(stateDir, "river-id");
  try { const is = fs.readFileSync(file, "utf8").trim(); if (is) return is; } catch { /* it has none yet */ }
  const is = crypto.randomUUID();
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(file, is, { mode: 0o600 });
  return is;
}

/** `reads(first)`: whether something here reads that part. `settled()`: whether it is known yet what is read here, and for whom. Goes on trying for as long as Void runs. */
export function createBed({ river, url, stateDir, key = "", bucket = "void-river", reads, settled = () => true, again = 2000, look = 5000, longest = LONGEST }) {
  const me = nameIn(stateDir);
  const kept = new Map(), hears = new Map(); // name -> { value, lease, age, from }: how old it was when it came, or { why }; name -> Set of { tell, lost }
  const out = new Set(), said = new Set(); // names of which something has not gone out yet, and those of which a value stands there
  let nc = null, kv = null, here = false, closed = false, signed = false, sending = false;

  function away() { if (!here && kept.size === 0) return; here = false; kept.clear(); for (const all of hears.values()) for (const h of all) h.lost(AWAY); }
  function give(name, h) {
    const k = kept.get(name);
    if (!here) return h.lost(AWAY);
    if (!k) return h.lost("Nobody has put it into the river");
    if (k.why) return h.lost(k.why);
    const t = clock();
    if (slipped(k.from, t)) { void nc?.close(); return h.lost(AWAY); } // this computer slept: how old it is only the server can say
    h.tell(k.value, { for: k.lease, at: t.wall - k.age - (t.mono - k.from.mono) });
  }
  async function follow() {
    const jsm = await jetstreamManager(nc);
    kv = await new Kvm(nc).create(bucket, { history: 1, max_bytes: 64 * 1024 * 1024, maxValueSize: 128 * 1024 });
    // How far the server's clock is from this one. What was there before is as old as the server says.
    const { ts } = await jsm.streams.info(`KV_${bucket}`), off = ts ? Date.parse(ts) - Date.now() : 0;
    const watch = await kv.watch();
    kept.clear();
    here = true;
    for (const [name, all] of hears) for (const h of all) give(name, h);
    for (const name of river.list().map((x) => x.name)) send(name);
    void (async () => {
      for await (const e of watch) {
        const name = nameOf(e.key);
        if (!river.isName(name)) continue;
        let m = null;
        if (e.operation === "PUT") try { m = e.json(); } catch { /* it is no message of the river */ }
        // Its own, also from before it began anew: nothing to read, but perhaps to take back. What somebody else told since is theirs.
        const mine = m?.by === me;
        if (mine && "value" in m) said.add(name); else said.delete(name);
        if (mine) m = null;
        if (reads(partsOf(name)[0])) continue;
        if (!m || typeof m !== "object" || !("value" in m || "lost" in m)) kept.delete(name);
        else if ("lost" in m) kept.set(name, { why: (typeof m.lost === "string" && m.lost.trim()) || "Its writer does not know it" });
        else if (!(Number.isFinite(m.for) && m.for > 0)) kept.set(name, { why: "Its writer did not say for how long it counts" });
        else kept.set(name, { value: m.value, lease: Math.min(m.for, longest), age: Math.max(0, Date.now() + off - e.created.getTime()), from: clock() });
        for (const h of hears.get(name) ?? []) give(name, h);
      }
    })().catch(() => {});
    return watch;
  }
  async function run() {
    while (!closed) {
      try {
        const signs = !key ? {} : key.includes("BEGIN NATS USER JWT") ? { authenticator: credsAuthenticator(new TextEncoder().encode(key)) } : { token: key };
        nc = await connect({ servers: url, name: "void", reconnect: false, pingInterval: 5000, maxPingOut: 2, timeout: 5000, ...signs });
        signed = Boolean(nc.info?.auth_required);
        await follow();
        await nc.closed(); // a new line begins with all of it again, so nothing that came meanwhile is missed
      } catch (err) { if (!closed && err.message !== run.said) console.error(`[river] NATS: ${(run.said = err.message)}`); }
      kv = null;
      away();
      await nc?.close().catch(() => {});
      if (!closed) await new Promise((r) => setTimeout(r, again).unref?.());
    }
  }
  function send(name) {
    if (!here || !(river.isOpen(name) || said.has(name))) return;
    out.add(name);
    if (!sending) void sendAll();
  }
  /** Says of a name that it is not known, unless another Void tells it: that value is true all the same. It only counts for the very message that was looked at. */
  async function takeBack(key, lost) {
    const there = await kv.get(key);
    let m = null;
    if (there?.operation === "PUT") try { m = there.json(); } catch { /* it is no message of the river */ }
    if (m && typeof m === "object" && "value" in m && m.by !== me) return true;
    await kv.update(key, JSON.stringify({ lost, by: me }), there?.revision ?? 0);
    return true;
  }
  async function sendAll() {
    sending = true;
    try {
      for (const n of out) {
        out.delete(n);
        const s = river.seenBy(n, null), left = river.left(n), open = river.isOpen(n), key = keyOf(n);
        if (!kv || key.length > KEY || (open && s.why === LOOKING)) continue; // what is read again a moment later is not taken back
        if (open && s.known) {
          said.add(n);
          await kv.put(key, JSON.stringify({ value: s.value, for: Math.ceil(Math.min(left, longest)), by: me })).catch(() => {});
        } else if (await takeBack(key, open ? s.why : "It is not told to others any more").catch(() => false)) said.delete(n); // what could not be taken back is tried again
      }
    } finally { sending = false; }
  }
  void run();
  // What counts for good here counts there only as long as this Void goes on saying so.
  const saying = setInterval(() => { for (const { name } of river.list()) if (river.left(name) === Infinity) send(name); }, longest / 2);
  saying.unref?.();
  // What stands there and is not for everybody any more is taken back, also when nobody here looks at that name now.
  const looking = setInterval(() => { if (here && settled()) for (const name of said) if (!river.isOpen(name)) send(name); }, look);
  looking.unref?.();

  return {
    /** What came by NATS, as a source of the river. */
    source: (first) => reads(first) ? null : { open(ask, to) {
      const name = ask ? `${first}/${ask}` : first;
      if (!hears.has(name)) hears.set(name, new Set());
      hears.get(name).add(to);
      give(name, to);
      return () => { hears.get(name)?.delete(to); if (!hears.get(name)?.size) hears.delete(name); };
    } },
    send,
    has: (first) => [...kept.keys()].some((n) => partsOf(n)[0] === first),
    names: () => [...kept.keys()],
    how: () => ({ here, signed, bucket }),
    async close() { closed = true; clearInterval(saying); clearInterval(looking); await nc?.close().catch(() => {}); },
  };
}
/** The key to NATS stands in a file: the text of a .creds file, or a token. */
export const keyIn = (file) => { try { return fs.readFileSync(file, "utf8").trim(); } catch { return ""; } };
