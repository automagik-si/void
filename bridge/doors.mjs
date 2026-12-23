/**
 * This space in the world (docs/WORLD.md, world/world.mjs). Here is its key, and here its shares are made, signed and taken
 * back; the world gets a copy. What others share with the owner comes back as doors: things of kind `door` on the canvas.
 *
 * Three pages come from here. `/visit/<share>` is this space's own: the edge around a visit, with whose space it is and the
 * way home. In it stands the other space, from its own address, which can do nothing with this one. `/front` is where a
 * visitor comes in, in this space's look and with no word of what is in it. They bring a pass of the world, and it opens
 * only when this space's own list has that share too. From then on they are a visitor (visits.mjs), until the share is
 * taken back, the world ends it, or the world is not heard for a minute: else cutting that line would keep somebody in.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { addressOf, colorOf, FRESH_MS, MAYS, nameOf, newKey, readPass, signRequest, signShare } from "../world/signed.mjs";
import { isOwner } from "./roles.mjs";
import { createVisits, isPage } from "./visits.mjs";

export const SAYS = { see: "You can look", comment: "You can comment", edit: "You can edit" };
const QUIET = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const html = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const shaOf = (script) => `'sha256-${crypto.createHash("sha256").update(script).digest("base64")}'`;
const newId = () => crypto.randomBytes(12).toString("hex");
const fail = (status, error, message) => ({ ok: false, status, error, message });

/** `look`: () => the tokens of the look this space has now. `address`: where this space is, for others. `silence`: how long visits outlast the world. */
export function createDoors({ stateDir, things, address = "", look = () => ({}), taken, changed, log = console.error, wait = 1000, silence = 60_000, goodbye = 120_000 }) {
  const file = path.join(stateDir, "world.json");
  let me = null, heard = { doors: [], guests: [], holds: [] }, near = false, heardAt = 0, line = null, over = false;
  const visits = createVisits({ taken, changed }), started = Date.now(), used = new Map(); // passes that were used, until they are old
  const left = new Map(); // home of a guest that is none any more -> when: there it still says that the visit is over
  try { me = JSON.parse(fs.readFileSync(file, "utf8")); } catch (err) { if (err.code !== "ENOENT") throw new Error(`${file} cannot be read: ${err.message}`); }
  function save(next) {
    const now = `${file}.next`;
    fs.rmSync(now, { force: true });
    fs.writeFileSync(now, JSON.stringify(next, null, 2), { mode: 0o600, flag: "wx" });
    fs.renameSync(now, file);
    me = next;
  }

  async function ask(method, route, body, as = me) {
    const text = body && JSON.stringify(body);
    try {
      const r = await fetch(as.world + route, { method, headers: signRequest({ secret: as.secret, space: as.space ?? "new", world: as.world, method, path: route, body: text }), body: text, redirect: "error", signal: AbortSignal.timeout(10_000) });
      const d = await r.json();
      return d.ok ? d : fail(r.status, d.error, d.message);
    } catch { return fail(503, "world_away", "The world does not answer. Your own space goes on without it."); }
  }
  /** What the world said, on the canvas: a new door gets a card, one that is over goes. A card the person took away stays away. */
  async function hear(d) {
    if (!d.ok) return d;
    if (me.world_key && d.key !== me.world_key) { log("[doors] The world has another key than on the day this space joined it, so nothing it says is taken."); return fail(502, "other_world", "The world is not the one this space joined."); }
    if (!me.world_key) save({ ...me, world_key: d.key });
    const local = me.world.startsWith("http:");
    const guests = d.guests.filter((a) => addressOf(a, local));
    for (const a of heard.guests) if (!guests.includes(a)) left.set(a, Date.now());
    heard = { doors: d.doors.filter((x) => /^[a-z0-9]+$/.test(x.share) && MAYS.includes(x.may) && addressOf(x.address, local) && x.address !== me.address), guests, holds: d.holds ?? [] };
    endOver();
    if (d.person.name !== me.person?.name) save({ ...me, person: d.person });
    if (!(await things.load()).ok || !things.kind("door")) { // Void is still starting
      if (!over) setTimeout(() => void inTurn(async () => hear(await ask("GET", "/me"))), 1000).unref?.();
      return d;
    }
    const wanted = new Map(heard.doors.map((x) => [`door-${x.share}`, x]));
    for (const t of things.list("door")) if (!wanted.has(t.id)) await things.remove(t.id);
    for (const [id, x] of wanted) {
      const had = things.get(id), by = nameOf(x.by), color = colorOf(x.color), data = { title: nameOf(x.name), by, may: x.may, ...(color && { color }) };
      if (!had || JSON.stringify(Object.entries(had.data).sort()) !== JSON.stringify(Object.entries(data).sort())) await things.put({ id, kind: "door", data });
      if (!had) things.cards?.stand(id, { title: data.title, at: { x: 0, y: 380 * [...wanted.keys()].indexOf(id) } });
    }
    return d;
  }
  /** A share holds while this space and the world both have it. */
  const holds = (id) => heard.holds.includes(id) && me.shares.find((s) => s.id === id);
  const endOver = () => visits.end((v) => !holds(v.share));
  const quiet = setInterval(() => { if (Date.now() - heardAt > silence && visits.end(() => true)) log("[doors] The world is not heard any more, so all visits are over."); }, Math.min(5000, silence / 4));
  quiet.unref?.();
  let turn = Promise.resolve();
  const inTurn = (run) => { const done = turn.then(run); turn = done.catch((err) => log(`[doors] ${err.message}`)); return done; };
  const colorNow = () => colorOf(look()["--space-accent"]);
  /** Tells the world how this space is, all of it, so that nothing said while the world was away is lost. */
  const tell = () => inTurn(async () => hear(await ask("PUT", "/me", { name: me.name, address: me.address, color: colorNow(), shares: me.shares })));

  /** Holds a line to the world, for as long as this runs. */
  async function listen() {
    for (let pause = wait; !over; pause = Math.min(pause * 2, 30_000)) {
      line = new AbortController();
      const lost = () => line.abort();
      let silent = setTimeout(lost, 45_000); // the world says something every 15 s
      try {
        const r = await fetch(`${me.world}/wait`, { headers: signRequest({ secret: me.secret, space: me.space, world: me.world, method: "GET", path: "/wait" }), redirect: "error", signal: line.signal });
        if (!r.ok) throw new Error(`the world says ${r.status}`);
        near = true;
        heardAt = Date.now();
        await tell();
        for await (const words of r.body.pipeThrough(new TextDecoderStream())) {
          pause = wait;
          heardAt = Date.now();
          clearTimeout(silent);
          silent = setTimeout(lost, 45_000);
          if (words.includes("doors")) await inTurn(async () => hear(await ask("GET", "/me")));
        }
      } catch (err) { if (near) log(`[doors] The world is away: ${err.message}`); }
      clearTimeout(silent);
      near = false;
      if (!over) await new Promise((r) => setTimeout(r, pause));
    }
  }

  const OPS = {
    async join({ world, code, name, address: at = address }) {
      if (me) return fail(409, "has_a_world", "This space is in a world already.");
      let origin;
      try { origin = new URL(world).origin; } catch { return fail(400, "bad_world", "Give the address of the world."); }
      const local = ["127.0.0.1", "localhost"].includes(new URL(origin).hostname);
      if (!origin.startsWith("https:") && !local) return fail(400, "bad_world", "The world must be at an https address.");
      const next = { ...newKey(), world: origin, name: nameOf(name), address: addressOf(at, local), shares: [] };
      if (!next.name || !next.address) return fail(400, "bad_space", "A space needs a name, and an https address with a name of its own.");
      const d = await ask("POST", "/join", { code, key: next.key, name: next.name, address: next.address, color: colorNow() }, next);
      if (!d.ok) return d;
      save({ ...next, space: d.space, person: d.person, world_key: d.key });
      void listen();
      return { ok: true, space: d.space, person: d.person };
    },
    async share({ handle, may }) {
      if (!MAYS.includes(may)) return fail(400, "bad_share", "Say what they may do: see, comment or edit.");
      const d = await ask("POST", "/people/find", { handle });
      if (!d.ok) return d;
      if (d.person.id === me.person.id) return fail(400, "bad_share", "That is you.");
      const share = signShare(me.secret, { id: newId(), space: me.space, person: d.person.id, what: "space", may, at: Date.now() });
      save({ ...me, shares: [...me.shares.filter((s) => s.person !== d.person.id), { ...share, name: d.person.name }] });
      endOver(); // what they had before is over: they come in again with the new one
      const told = await tell();
      return { ok: true, share: share.id, name: d.person.name, ...(!told.ok && { note: "The world does not answer now. They get the door when it is back." }) };
    },
    async take_back({ share }) {
      if (!me.shares.some((s) => s.id === share)) return fail(404, "not_found", "There is no such share.");
      save({ ...me, shares: me.shares.filter((s) => s.id !== share) }); // over here and now, whatever the world says
      endOver();
      const told = await tell();
      return { ok: true, ...(!told.ok && { note: "The world does not answer now. It hears of it when it is back." }) };
    },
  };
  const status = () => (me ? { ok: true, world: me.world, space: me.space, name: me.name, address: me.address, person: me.person, near, shares: me.shares.map(({ id, name, what, may, at }) => ({ id, name, what, may, at })), doors: heard.doors, visitors: visits.list() } : { ok: true, world: null });

  // ---- The pages ----
  const FONT = `@font-face{font-family:"DM Sans";font-weight:100 1000;font-display:swap;src:url(/matrix/dist/files/dm-sans-latin-wght-normal.woff2) format("woff2-variations")}`; // the one the space itself is written in
  const page = (title, style, body, script, csp) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${html(title)}</title><style>${FONT}${style}</style></head><body>${body}<script>${script}</script></body></html>`,
    { headers: { ...QUIET, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": `default-src 'none'; script-src ${shaOf(script)}; style-src 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'none'; ${csp}` } });
  const LEAVE = `const home = document.querySelector("button"), leave = () => parent.postMessage({ t: "void-home" }, location.origin);
home.onclick = leave;
addEventListener("keydown", (e) => { if (e.key === "Escape") leave(); });
home.focus();`;
  const VISIT = `${LEAVE}
const frame = document.querySelector("iframe"), words = document.querySelector("p");
const late = setTimeout(() => { words.textContent = "This space does not answer now. Your own is as you left it."; words.hidden = false; }, 8000);
addEventListener("message", (e) => { if (e.source !== frame.contentWindow || e.data?.t !== "void-here") return; clearTimeout(late); words.hidden = true; frame.classList.add("here"); });`;
  const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d., %]+\))$/i;
  const toned = (name, or, now) => { const v = String(now[name] ?? ""); return COLOR.test(v) ? v : or; };
  const entered = (door) => ask("POST", "/pass", { share: door.share });
  const COME_IN = `(async () => {
  const words = document.querySelector("p"), here = () => parent.postMessage({ t: "void-here" }, "*"), pass = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  let why = "This visit is over. Press Home, then the door again.";
  if (pass) try {
    const r = await fetch("/front", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pass }) });
    if (r.ok) return location.replace("/matrix");
    why = (await r.json()).message;
  } catch { why = "This space does not answer now."; }
  words.textContent = why;
  here();
})();`;
  /** What stands around a visit, in this space's own look: whose space it is, what one may do there, and the way home. */
  function edge(door, inside) {
    const color = colorOf(door.color) ?? "#8a8f9e", mine = look(); // the edge has this space's own look
    const ground = toned("--ground", "#fffdfb", mine), ink = toned("--space-ink", "#1b1a22", mine), muted = toned("--space-muted", "#6d6878", mine);
    const style = `*{box-sizing:border-box}html,body{height:100%;margin:0}body{display:grid;grid-template-rows:44px 1fr;background:${ground};color:${ink};font:15px/1.4 "DM Sans",system-ui,sans-serif;padding:0 7px 7px;gap:0}
header{display:flex;align-items:center;gap:10px;padding:0 6px;min-width:0}i{width:9px;height:9px;border-radius:50%;background:${color};flex:none}b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}span{color:${muted};white-space:nowrap}button{margin-left:auto;font:inherit;font-weight:600;color:inherit;background:none;border:1px solid color-mix(in srgb,${ink} 28%,transparent);border-radius:99px;padding:5px 16px;cursor:pointer}button:hover{border-color:currentColor}button:focus-visible{outline:2px solid ${color};outline-offset:2px}
main{position:relative;min-height:0;border-radius:14px;overflow:hidden;box-shadow:0 0 0 1px rgba(27,26,34,.12),0 12px 40px rgba(27,26,34,.18)}iframe{position:absolute;inset:0;width:100%;height:100%;border:0;opacity:0;transition:opacity .5s}iframe.here{opacity:1}p{position:absolute;inset:0;margin:0;display:grid;place-items:center;text-align:center;padding:24px;color:${muted}}@media (prefers-reduced-motion:reduce){iframe{transition:none}}`;
    return { style, body: `<header><i></i><b>${html(nameOf(door.name))}</b><span>${html(nameOf(door.by))} shares it with you. ${SAYS[door.may]}.</span><button type="button">Home</button></header><main>${inside}</main>` };
  }
  function visit(door, pass) {
    const at = edge(door, `<p role="status">One moment…</p><iframe title="${html(nameOf(door.name))}" src="${door.address}/front#${html(pass)}" sandbox="allow-scripts allow-same-origin allow-forms" allow="" referrerpolicy="no-referrer"></iframe>`);
    return page(nameOf(door.name), at.style, at.body, VISIT, `frame-src ${door.address}; frame-ancestors 'self'`);
  }
  /** The edge around nothing: why nobody can go in now. */
  const closed = (door, why) => { const at = edge(door, `<p role="status">${html(why)}</p>`); return page(nameOf(door.name), at.style, at.body, LEAVE, "frame-ancestors 'self'"); };
  function front() {
    for (const [a, at] of left) if (Date.now() - at > goodbye || heard.guests.includes(a)) left.delete(a);
    const said = [...left.keys()];
    const now = look(), ground = toned("--ground", "#fffdfb", now), ink = toned("--space-ink", "#372d49", now);
    return page("A space", `body{margin:0;min-height:100dvh;display:grid;place-items:center;text-align:center;color:${ink};background:radial-gradient(64% 58% at 22% 24%,${toned("--sky-glow-a", "transparent", now)},transparent 72%),radial-gradient(56% 52% at 82% 76%,${toned("--sky-glow-b", "transparent", now)},transparent 70%),${ground};font:18px/1.5 "DM Sans",system-ui,sans-serif}main{padding:24px;max-width:420px}p{margin:0}`,
      '<main><p role="status">One moment…</p></main>', COME_IN, `connect-src 'self'; ${framedBy(true, said)}`);
  }
  /** Where a page of this space may stand: a visitor's in the homes of its guests, any other only in its own. The door, which says nothing, also where one has just left (`more`). */
  const framedBy = (visitor, more = []) => `frame-ancestors ${visitor ? [...heard.guests, ...more].join(" ") || "'none'" : "'self'"}`;
  /** Somebody at the door with a pass: a cookie for their visit, or why not. */
  async function comeIn(req) {
    const say = (d, more) => Response.json(d, { status: d.ok ? 200 : d.status, headers: { ...QUIET, ...more } });
    if (req.headers.get("origin") !== me.address) return say(fail(403, "foreign_origin", "Only the door itself lets somebody in."));
    if (Number(req.headers.get("content-length") ?? Infinity) > 4096) return say(fail(413, "too_long", "That is no pass."));
    const p = readPass(me.world_key, (await req.json().catch(() => null))?.pass), now = Date.now();
    for (const [nonce, at] of used) if (now - at > 2 * FRESH_MS) used.delete(nonce);
    // One from before this start may have been used then: nothing remembers it.
    if (!p || p.space !== me.space || Math.abs(now - p.at) > FRESH_MS || p.at < started || used.has(p.nonce)) return say(fail(403, "pass_over", "This visit is over. Press Home, then the door again."));
    used.set(p.nonce, now);
    const share = near && holds(p.share);
    if (!share || share.person !== p.person) return say(fail(403, "not_shared", "This space is not shared with you any more."));
    return say({ ok: true }, { "Set-Cookie": visits.start({ person: p.person, name: nameOf(p.name), share: share.id, may: share.may }) });
  }

  if (me) void listen();
  return {
    status,
    stop: () => { over = true; clearInterval(quiet); line?.abort(); visits.end(() => true); },
    /** The door as others see it, and the way in. It asks for no sign-in, so it says nothing. */
    front: (req, url) => (!me || url.pathname !== "/front" ? null : req.method === "GET" ? front() : req.method === "POST" ? comeIn(req) : null),
    /** Who asks, when it is a visitor, and why they may not. */
    visitor(req, url) {
      const person = me && visits.who(req);
      return person ? { person, refusal: visits.refusal(person, req, url.pathname) } : null;
    },
    /** The page of a visit that is over, inside somebody's home, goes back to the door. */
    outside: (req, url) => Boolean(me && isPage(url.pathname) && req.headers.get("sec-fetch-dest") === "iframe"),
    /** What says where a page of this space may stand, or null while it is in no world. */
    framedBy: (human) => (me ? framedBy(human?.role === "visitor") : null),
    async handleHttp(req, url, { human, headers = {} }) {
      const asked = /^\/visit\/([a-z0-9]+)$/.exec(url.pathname)?.[1];
      if (!asked && !/^\/api\/doors(\/|$)/.test(url.pathname)) return null;
      const say = ({ status: s = 200, ...d }) => Response.json(d, { status: d.ok ? 200 : s, headers });
      if (!isOwner(human)) return say(fail(403, "owner_only", "Only the owner goes in and out, and shares.")); // a visit is made as them
      if (asked) {
        const door = req.method === "GET" && heard.doors.find((d) => d.share === asked);
        const d = door && (await entered(door));
        return d?.ok ? visit(door, d.pass) : d && d.status !== 404 ? closed(door, d.message) : new Response("This door is not here any more.\n", { status: 404, headers: { ...QUIET, "Content-Type": "text/plain; charset=utf-8" } });
      }
      const op = url.pathname.slice("/api/doors/".length);
      if (!op && req.method === "GET") return say(status());
      if (!Object.hasOwn(OPS, op) || req.method !== "POST") return say(fail(404, "not_here", "There is nothing here."));
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== "object") return say(fail(400, "bad_words", "That cannot be read."));
      if (op !== "join" && !me) return say(fail(409, "no_world", "This space is in no world yet."));
      return say(await OPS[op](body));
    },
  };
}
