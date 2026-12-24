/**
 * This space in the world (docs/WORLD.md, world/world.mjs). Here is its key, and here its shares are made, signed and taken
 * back; the world gets a copy. What others share with the owner comes back as doors: things of kind `door` on the canvas.
 *
 * Three pages come from here. `/visit/<share>` is this space's own: the edge around a visit, with whose space it is and the
 * way home. In it stands the other space, from its own address, which can do nothing with this one. `/front` is where a
 * visitor comes in, in this space's look and with no word of what is in it. They bring a pass of the world, and it opens
 * only when this space's own list has that share too. From then on they are a visitor (visits.mjs), until the share is
 * taken back, the world ends it, or the world is not heard for a minute: else cutting that line would keep somebody in.
 *
 * A line can be cut without a word, and then each side goes on with what it heard before. So a press never trusts that
 * alone: before it says no it asks the world again, and while the world is away the page says so and goes in by itself later.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { addressOf, BEHIND, colorOf, CONTRACT, contractOf, passContract, FRESH_MS, isLoopback, MAYS, nameOf, newKey, readPass, signRequest, signShare } from "../world/signed.mjs";
import { canonicalLogin } from "./auth.mjs";
import { createRecord } from "./record.mjs";
import { isOwner } from "./roles.mjs";
import { createVisits, isPage, sameGuest } from "./visits.mjs";

export const SAYS = { see: "You can look", comment: "You can comment", edit: "You can edit" };
const QUIET = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const html = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const shaOf = (script) => `'sha256-${crypto.createHash("sha256").update(script).digest("base64")}'`;
const newId = () => crypto.randomBytes(12).toString("hex");
const fail = (status, error, message) => ({ ok: false, status, error, message });
const ANSWER = 10_000, PRESS = 3000; // how long the world may take for an answer, and how long somebody waits after a press before they read why
const AWAY = "The world does not answer now. This opens by itself as soon as it is back.";
const isAway = (d) => d?.status === 503;
/** What comes in time, or that the world is away. */
const soon = (work) => { let late; return Promise.race([work, new Promise((r) => { late = setTimeout(r, PRESS, fail(503, "world_away", AWAY)); })]).finally(() => clearTimeout(late)); };

/** `news` hears when the owner's page should ask again who was here. `look`: () => the tokens of the look this space has now. `address`: where this space is, for others. `keeps`: () => how many days this space remembers, or null for ever: the world remembers its visits no longer. `logKeeps`: () => how many days the log of the world should last, which counts from its keeper alone. `silence`: how long visits outlast the world. `privately`: this address is a private one, and `guestOf(req)` is with which invitation somebody came through its door, { login, invited }. */
export function createDoors({ stateDir, things, address = "", look = () => ({}), taken, changed, news = () => {}, keeps = () => null, logKeeps = () => null, privately = false, guestOf = () => null, log = console.error, wait = 1000, silence = 60_000, goodbye = 120_000 }) {
  const file = path.join(stateDir, "world.json");
  const NOTHING = { doors: [], guests: [], holds: [] };
  let me = null, heard = NOTHING, out = false, near = false, behind = null, tidied = false, heardAt = 0, line = null, over = false;
  const unsaid = new Map(); // visit -> what the world has not heard of it yet
  const record = createRecord({ things, log, changed: news, report: (visit, more) => { unsaid.set(visit, { ...unsaid.get(visit), ...more }); void inTurn(report); } });
  async function report() {
    for (const [visit, more] of [...unsaid]) {
      const d = await ask("POST", "/visit", { visit, ...more });
      if (!d.ok && d.status >= 500) return; // it is told when the world is there again
      if (unsaid.get(visit) === more) unsaid.delete(visit);
    }
  }
  const visits = createVisits({ taken, changed, guestOf, gone: (id) => void record.end(id) }), started = Date.now(), used = new Map(); // passes that were used, until they are old
  const known = new Map(); // share -> address of the space behind that door, also when the door was made anew since
  const left = new Map(); // home of a guest that is none any more -> when: there it still says that the visit is over
  /** What the world says now. Whose homes are not in it any more have just left. */
  function hold(next) {
    for (const a of heard.guests) if (!next.guests.includes(a)) left.set(a, Date.now());
    heard = next;
    for (const d of next.doors) known.set(d.share, d.address);
  }
  try { me = JSON.parse(fs.readFileSync(file, "utf8")); } catch (err) { if (err.code !== "ENOENT") throw new Error(`${file} cannot be read: ${err.message}`); }
  function save(next) {
    const now = `${file}.next`;
    fs.rmSync(now, { force: true });
    fs.writeFileSync(now, JSON.stringify(next, null, 2), { mode: 0o600, flag: "wx" });
    fs.renameSync(now, file);
    me = next;
  }

  /** What stands before a world answers for it while it is only starting. That says nothing about how old the world is. */
  const noWorld = (r) => [502, 503, 504].includes(r.status) && !r.headers.has("void-contract");
  /** Whether the world speaks as this space does; if not, `behind` says which of the two has to become new. */
  function alike(r) {
    const n = contractOf(r.headers), was = behind;
    behind = n === CONTRACT ? null : n < CONTRACT ? "world" : "space";
    if (behind !== was) { if (behind) log(`[doors] ${BEHIND[behind === "world" ? "world" : "own"]}`); news(); }
    return behind ? fail(426, "other_contract", BEHIND[behind === "world" ? "world" : "own"]) : null;
  }
  async function ask(method, route, body, as = me, ms = ANSWER) {
    const text = body && JSON.stringify(body);
    try {
      const r = await fetch(as.world + route, { method, headers: signRequest({ secret: as.secret, space: as.space ?? "new", world: as.world, method, path: route, body: text }), body: text, redirect: "error", keepalive: false, signal: AbortSignal.timeout(ms) }); // a connection from before may be cut, and nobody said so
      if (noWorld(r)) return fail(503, "world_away", "The world does not answer. Your own space goes on without it.");
      const other = alike(r);
      if (other) return other;
      const d = await r.json();
      return d.ok ? d : fail(r.status, d.error, d.message);
    } catch { return fail(503, "world_away", "The world does not answer. Your own space goes on without it."); }
  }
  /** What the world said, on the canvas: a new door gets a card, one that is over goes. A card the person took away stays away. */
  async function hear(d) {
    if (d.error === "not_in_it" && !out) { // somebody took this space out of the world
      out = true;
      hold(NOTHING);
      endOver();
      if ((await things.load()).ok) for (const t of things.list("door")) await things.remove(t.id);
      news();
    }
    if (!d.ok) return d;
    heardAt = Date.now();
    out = false;
    if (me.world_key && d.key !== me.world_key) { log("[doors] The world has another key than on the day this space joined it, so nothing it says is taken."); return fail(502, "other_world", "The world is not the one this space joined."); }
    if (!me.world_key) save({ ...me, world_key: d.key });
    const local = me.world.startsWith("http:");
    hold({ doors: d.doors.filter((x) => /^[a-z0-9]+$/.test(x.share) && MAYS.includes(x.may) && addressOf(x.address, local) && x.address !== me.address), guests: d.guests.filter((a) => addressOf(a, local)), holds: d.holds ?? [] });
    endOver();
    const { name, keeper = false } = d.person, dropped = me.shares.filter((s) => d.ended?.includes(s.id));
    if (name !== me.person?.name || keeper !== Boolean(me.person?.keeper)) save({ ...me, person: d.person });
    if (dropped.length) { save({ ...me, shares: me.shares.filter((s) => !dropped.includes(s)), ended: [...(me.ended ?? []), ...dropped.map((s) => ({ id: s.id, name: s.name, at: Date.now() }))] }); news(); }
    if (!(await things.load()).ok || !things.kind("door")) { // Void is still starting
      if (!over) setTimeout(() => void inTurn(async () => hear(await ask("GET", "/me"))), 1000).unref?.();
      return d;
    }
    if (!tidied) { tidied = true; void record.tidy(); }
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
  const lasting = () => [keeps(), logKeeps()];
  const quiet = setInterval(() => { if (Date.now() - heardAt > silence && visits.end(() => true)) log("[doors] The world is not heard any more, so all visits are over."); if (near && `${lasting()}` !== told) void tell(); }, Math.min(5000, silence / 4));
  quiet.unref?.();
  let turn = Promise.resolve();
  const inTurn = (run) => { const done = turn.then(run); turn = done.catch((err) => log(`[doors] ${err.message}`)); return done; };
  const colorNow = () => colorOf(look()["--space-accent"]);
  let told; // how long the world was told to remember, and its log
  /** Tells the world how this space is, all of it, so that nothing said while the world was away is lost. */
  const tell = (ms) => inTurn(async () => {
    const [days, log_keeps] = lasting();
    told = `${[days, log_keeps]}`;
    return hear(await ask("PUT", "/me", { name: me.name, address: me.address, color: colorNow(), keeps: days, log_keeps, shares: me.shares }, me, ms));
  });

  let due = false;
  /** Asks what is new, once for all that was said meanwhile. */
  const askAgain = () => { if (!due) { due = true; void inTurn(async () => { due = false; return hear(await ask("GET", "/me")); }); } };

  let wake = () => {}; // somebody waits for the world: it is tried now
  /** Holds a line to the world, for as long as this runs. */
  async function listen() {
    for (let pause = wait, lastAt = Date.now(); !over; pause = Math.min(pause * 2, Date.now() - lastAt < 600_000 ? 5000 : 30_000)) {
      line = new AbortController();
      const lost = () => line.abort();
      let silent = setTimeout(lost, ANSWER);
      try {
        const r = await fetch(`${me.world}/wait`, { headers: signRequest({ secret: me.secret, space: me.space, world: me.world, method: "GET", path: "/wait" }), redirect: "error", keepalive: false, signal: line.signal });
        if (noWorld(r)) throw new Error("it is starting");
        const other = alike(r);
        if (other) throw new Error(other.message);
        if (!r.ok) { await inTurn(async () => hear({ ...(await r.json().catch(() => ({}))), ok: false })); throw new Error(`the world says ${r.status}`); }
        near = true;
        // How often the world says something it says itself; one from before that did so every 15 s. After two and a half of them the line is cut.
        const beat = Number(r.headers.get("void-beat")), most = beat >= 100 && beat <= 60_000 ? beat * 2.5 : 45_000;
        const hears = () => { heardAt = lastAt = Date.now(); clearTimeout(silent); silent = setTimeout(lost, most); };
        hears();
        void tell();
        void inTurn(report);
        for await (const words of r.body.pipeThrough(new TextDecoderStream())) { // nothing in here waits, or its own beat would come too late
          pause = wait;
          hears();
          if (words.includes("doors")) askAgain();
        }
      } catch (err) { if (near) log(`[doors] The world is away: ${err.message}`); }
      clearTimeout(silent);
      near = false;
      if (!over) await new Promise((r) => { const t = setTimeout(r, pause); wake = () => { clearTimeout(t); r(); }; });
    }
  }

  const OPS = {
    /** `invitation`: the address of the world with the code behind it, as its keeper sends it. */
    async join({ invitation, world = String(invitation ?? "").trim().split("#")[0], code = String(invitation ?? "").trim().split("#")[1], name, address: at = address }) {
      if (me && !out) return fail(409, "has_a_world", "This space is in a world already.");
      let origin;
      try { origin = new URL(world).origin; } catch { return fail(400, "bad_world", "That is no invitation: it begins with the address of a world."); }
      const local = ["127.0.0.1", "localhost"].includes(new URL(origin).hostname);
      if (!origin.startsWith("https:") && !local) return fail(400, "bad_world", "The world must be at an https address.");
      const next = { ...newKey(), world: origin, name: nameOf(name), address: addressOf(at, local), shares: [] };
      if (!next.name || !next.address) return fail(400, "bad_space", "A space needs a name, and an https address with a name of its own.");
      const d = await ask("POST", "/join", { code, key: next.key, name: next.name, address: next.address, color: colorNow() }, next);
      if (!d.ok) return d;
      save({ ...next, space: d.space, person: d.person, world_key: d.key });
      const again = out;
      out = false;
      if (!again) void listen(); // else the line of before is still trying, and goes on as the new one
      else line?.abort();
      return { ok: true, space: d.space, person: d.person };
    },
    /** `visit`: this space has only a private address, and its owner lets this login in there, too, to visit and for nothing else. */
    async share({ handle, may, visit = false }) {
      if (!MAYS.includes(may)) return fail(400, "bad_share", "Say what they may do: see, comment or edit.");
      const d = await ask("POST", "/people/find", { handle });
      if (!d.ok) return d;
      if (d.person.id === me.person.id) return fail(400, "bad_share", "That is you.");
      const share = signShare(me.secret, { id: newId(), space: me.space, person: d.person.id, what: "space", may, at: Date.now() });
      save({ ...me, shares: [...me.shares.filter((s) => s.person !== d.person.id), { ...share, name: d.person.name, ...(visit === true && privately && { visits: canonicalLogin(handle) }) }] });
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
    /** What a visitor wrote: read, or undone. */
    seen: ({ id }) => record.seen(String(id)),
    undo: ({ id }) => record.undo(String(id)),
    /** That the world ended a share: read. */
    async noted({ share }) { save({ ...me, ended: (me.ended ?? []).filter((s) => s.id !== share) }); return { ok: true }; },
    // As the keeper of the world: it decides whether this person is one.
    people: () => ask("GET", "/people"),
    invite: ({ name, handle }) => ask("POST", "/people/invite", { name, handle }),
    remove: ({ person }) => ask("POST", "/people/remove", { person }),
    end: ({ share }) => ask("POST", "/shares/end", { share }),
  };
  const status = () => (me ? { ok: true, world: me.world, space: me.space, name: me.name, address: me.address, person: me.person, closed: privately, near, behind, out, may_join: out, ended: me.ended ?? [], wrote: Object.fromEntries(Object.entries(record.lines()).map(([id, w]) => [id, { ...w, holds: me.shares.some((s) => s.id === w.share) }])), remembers: keeps(), visits: things.list("visit").map(({ data: { name, may, from, until } }) => ({ name, may, from, until })).sort((a, b) => b.from - a.from).slice(0, 20), shares: me.shares.map(({ id, name, what, may, at, visits: only }) => ({ id, name, what, may, at, ...(only && { visits: true }) })), doors: heard.doors, visitors: visits.list() } : { ok: true, world: null, closed: privately, may_join: Boolean(addressOf(address, true)) }); // without an address of its own nobody would find it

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
addEventListener("message", (e) => { if (e.source !== frame.contentWindow) return; if (e.data?.t === "void-again") return void setTimeout(() => location.reload(), 1000); if (e.data?.t !== "void-here") return; clearTimeout(late); words.hidden = true; frame.classList.add("here"); });`;
  /** Under why nobody can go in yet: the way in is tried until it is open, without a press. */
  const AGAIN = `${LEAVE}
const again = async () => { const r = await fetch(location.pathname).catch(() => null); if (r && !r.headers.has("void-later")) location.reload(); else setTimeout(again, 1000); };
setTimeout(again, 1000);`;
  const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d., %]+\))$/i;
  const toned = (name, or, now) => { const v = String(now[name] ?? ""); return COLOR.test(v) ? v : or; };
  const entered = (door, at) => ask("POST", "/pass", { share: door.share, ...(at !== me.address && isLoopback(at) && { from: at }) }, me, PRESS);
  /** A press on a door: the door as it is now, and the world's pass or why there is none. A door that was made anew while the line was cut leads to the same space. */
  async function enter(share, at) {
    const find = () => heard.doors.find((d) => d.share === share) ?? heard.doors.find((d) => d.address === known.get(share));
    let door = find(), d = door && (await entered(door, at));
    if (!door || d.status === 404) {
      const now = await soon(inTurn(async () => hear(await ask("GET", "/me", undefined, me, PRESS))));
      if (now.ok) { door = find(); d = door && (await entered(door, at)); } else d = now;
    }
    if (isAway(d)) wake();
    return { door, d };
  }
  const COME_IN = `(async () => {
  const words = document.querySelector("p"), here = () => parent.postMessage({ t: "void-here" }, "*"), pass = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  let why = "This visit is over. Press Home, then the door again.", waited = false;
  if (pass) try {
    for (;;) {
      const r = await fetch("/front", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pass }) });
      if (r.ok) return location.replace("/matrix");
      const d = await r.json();
      if (d.error !== "world_away") { why = d.message; if (d.again || (waited && d.error === "pass_over")) parent.postMessage({ t: "void-again" }, "*"); break; }
      waited = true;
      words.textContent = d.message;
      here();
      await new Promise((r) => setTimeout(r, 1000));
    }
  } catch { why = "This space does not answer now."; }
  words.textContent = why;
  here();
})();`;
  /** What stands around a visit, in this space's own look: whose space it is, what one may do there, and the way home. */
  function edge(door, inside, said = `${html(nameOf(door.by))} shares it with you. ${SAYS[door.may]}.`) {
    const color = colorOf(door.color) ?? "#8a8f9e", mine = look(); // the edge has this space's own look
    const ground = toned("--ground", "#fffdfb", mine), ink = toned("--space-ink", "#1b1a22", mine), muted = toned("--space-muted", "#6d6878", mine);
    const style = `*{box-sizing:border-box}html,body{height:100%;margin:0}body{display:grid;grid-template-rows:44px 1fr;background:${ground};color:${ink};font:15px/1.4 "DM Sans",system-ui,sans-serif;padding:0 7px 7px;gap:0}
header{display:flex;align-items:center;gap:10px;padding:0 6px;min-width:0}i{width:9px;height:9px;border-radius:50%;background:${color};flex:none}b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}span{color:${muted};white-space:nowrap}button{margin-left:auto;font:inherit;font-weight:600;color:inherit;background:none;border:1px solid color-mix(in srgb,${ink} 28%,transparent);border-radius:99px;padding:5px 16px;cursor:pointer}button:hover{border-color:currentColor}button:focus-visible{outline:2px solid ${color};outline-offset:2px}
main{position:relative;min-height:0;border-radius:14px;overflow:hidden;box-shadow:0 0 0 1px rgba(27,26,34,.12),0 12px 40px rgba(27,26,34,.18)}iframe{position:absolute;inset:0;width:100%;height:100%;border:0;opacity:0;transition:opacity .5s}iframe.here{opacity:1}p{position:absolute;inset:0;margin:0;display:grid;place-items:center;text-align:center;padding:24px;color:${muted}}@media (prefers-reduced-motion:reduce){iframe{transition:none}}`;
    return { style, body: `<header><i></i><b>${html(nameOf(door.name))}</b><span>${said}</span><button type="button">Home</button></header><main>${inside}</main>` };
  }
  function visit(door, pass) {
    const at = edge(door, `<p role="status">One moment…</p><iframe title="${html(nameOf(door.name))}" src="${door.address}/front#${html(pass)}" sandbox="allow-scripts allow-same-origin allow-forms" allow="" referrerpolicy="no-referrer"></iframe>`);
    return page(nameOf(door.name), at.style, at.body, VISIT, `frame-src ${door.address}; frame-ancestors 'self'`);
  }
  /** The edge around nothing: why nobody can go in, for now or for good. The way home is always there. */
  function closed(share, door, d) {
    const card = things.get(`door-${share}`)?.data, of = door ?? { name: card?.title || "A space", color: card?.color }, later = isAway(d);
    const at = edge(of, `<p role="status">${html(later ? AWAY : d?.message ?? "This door is not here any more.")}</p>`, door ? undefined : "");
    const r = page(nameOf(of.name), at.style, at.body, later ? AGAIN : LEAVE, `${later ? "connect-src 'self'; " : ""}frame-ancestors 'self'`);
    if (later) r.headers.set("Void-Later", "1");
    return !d || d.status === 404 ? new Response(r.body, { status: 404, headers: r.headers }) : r;
  }
  function front() {
    for (const [a, at] of left) if (Date.now() - at > goodbye || heard.guests.includes(a)) left.delete(a);
    const homes = [...heard.guests, ...left.keys()];
    const now = look(), ground = toned("--ground", "#fffdfb", now), ink = toned("--space-ink", "#372d49", now);
    return page("A space", `body{margin:0;min-height:100dvh;display:grid;place-items:center;text-align:center;color:${ink};background:radial-gradient(64% 58% at 22% 24%,${toned("--sky-glow-a", "transparent", now)},transparent 72%),radial-gradient(56% 52% at 82% 76%,${toned("--sky-glow-b", "transparent", now)},transparent 70%),${ground};font:18px/1.5 "DM Sans",system-ui,sans-serif}main{padding:24px;max-width:420px}p{margin:0}`,
      '<main><p role="status">One moment…</p></main>', COME_IN, `connect-src 'self'; ${framedBy([...homes, ...(homes.length ? OWN_COMPUTER : [])])}`);
  }
  /** Where a page of this space may stand. The empty one at the door, which says nothing, also where a guest has just left and in what runs on a guest's own computer, a visitor's in no more than the page there that their pass names. */
  const OWN_COMPUTER = ["http", "https"].flatMap((p) => ["127.0.0.1", "localhost", "*.localhost"].map((h) => `${p}://${h}:*`)), framedBy = (homes) => `frame-ancestors ${homes.join(" ") || "'none'"}`;
  /** Somebody at the door with a pass: a cookie for their visit, or why not. */
  async function comeIn(req) {
    const say = (d, more) => Response.json(d, { status: d.ok ? 200 : d.status, headers: { ...QUIET, ...more } });
    if (req.headers.get("origin") !== me.address) return say(fail(403, "foreign_origin", "Only the door itself lets somebody in."));
    if (Number(req.headers.get("content-length") ?? Infinity) > 4096) return say(fail(413, "too_long", "That is no pass."));
    const pass = (await req.json().catch(() => null))?.pass, p = readPass(me.world_key, pass), under = p ? CONTRACT : passContract(pass), now = Date.now(), guest = guestOf(req);
    for (const [nonce, at] of used) if (now - at > 2 * FRESH_MS) used.delete(nonce);
    if (under !== null && under !== CONTRACT) return say(fail(426, "other_contract", BEHIND[under < CONTRACT ? "world" : "here"]));
    // A pass from before their invitation was made is of one that ended. One from before this start may have been used then: nothing remembers it.
    if (!p || p.space !== me.space || Math.abs(now - p.at) > FRESH_MS || p.at < started || (guest && p.at <= guest.invited) || used.has(p.nonce)) return say(fail(403, "pass_over", "This visit is over. Press Home, then the door again."));
    used.set(p.nonce, now); // also when it is in the wrong hands: then nobody uses it any more
    // Tailscale says who is at the door, the world whose pass it is. Else one guest would come in, and be written down, as another.
    if (guest && guest.login !== p.login) return say(fail(403, "other_login", "Your world knows you by another address than the Tailscale login you come with. Whoever keeps your world can invite you again with that login."));
    // The line may be cut, or be coming back: then what was heard here says nothing, and the world is asked before anybody is sent away.
    if (!(near && holds(p.share)) && me.shares.some((s) => s.id === p.share)) {
      const now = await soon(tell(PRESS));
      if (isAway(now)) { used.delete(p.nonce); wake(); return say(fail(503, "world_away", AWAY)); }
      if (!now.ok) return say(fail(403, "not_shared", now.message));
    }
    // Shared with them anew while they were on their way: this pass opens nothing any more, and their own space gets the one that does.
    if (!me.shares.some((s) => s.id === p.share) && me.shares.some((s) => s.person === p.person)) return say({ ...fail(403, "not_shared", "This was shared with you anew a moment ago. The door opens again by itself."), again: true });
    const share = holds(p.share);
    if (!share || share.person !== p.person) return say(fail(403, "not_shared", "This space is not shared with you any more."));
    const came = visits.start({ person: p.person, name: nameOf(p.name), share: share.id, may: share.may, from: p.from, guest });
    void record.begin(came.who, share, p.nonce);
    return say({ ok: true }, { "Set-Cookie": came.cookie });
  }

  if (me) void listen();
  return {
    status, wrote: record.wrote,
    stop: () => { over = true; clearInterval(quiet); line?.abort(); visits.end(() => true); },
    /** The door as others see it, and the way in. It asks for no sign-in, so it says nothing. */
    front: (req, url) => (!me || url.pathname !== "/front" ? null : req.method === "GET" ? front() : req.method === "POST" ? comeIn(req) : null),
    /** Who asks, when it is a visitor, and why they may not. */
    visitor(req, url) {
      const person = me && visits.who(req);
      return person ? { person, refusal: visits.refusal(person, req, url.pathname) } : null;
    },
    /** Who is invited to the private address only to visit, by the share that says so: { login, invited }, or null. It ends with the share. */
    invites(login) {
      const who = canonicalLogin(login), s = who && privately && me && !out && me.shares.find((one) => one.visits === who);
      return s ? { login: who, invited: s.at } : null;
    },
    /** Whether the owner of this space keeps the world it is in. */
    keeper: () => Boolean(me?.person?.keeper && !out),
    /** Ends the visits of who came through the private door by an invitation that is over. `guest`: (login) => its invitation now. */
    ends: (guest) => visits.end((v) => v.guest && !sameGuest(v.guest, guest(v.guest.login))),
    /** The page of a visit that is over, inside somebody's home, goes back to the door. */
    outside: (req, url) => Boolean(me && isPage(url.pathname) && req.headers.get("sec-fetch-dest") === "iframe"),
    /** What says where a page of this space may stand, or null while it is in no world. */
    framedBy: (human) => (me ? framedBy(human?.role === "visitor" ? [...heard.guests, ...(human.from ? [human.from] : [])] : ["'self'"]) : null),
    async handleHttp(req, url, { human, headers = {} }) {
      const asked = /^\/visit\/([a-z0-9]+)$/.exec(url.pathname)?.[1];
      if (!asked && !/^\/api\/doors(\/|$)/.test(url.pathname)) return null;
      const say = ({ status: s = 200, ...d }) => Response.json(d, { status: d.ok ? 200 : s, headers });
      if (!isOwner(human)) return say(fail(403, "owner_only", "Only the owner goes in and out, and shares.")); // a visit is made as them
      if (asked) {
        const { door, d } = req.method === "GET" && me ? await enter(asked, url.origin) : {};
        return d?.ok ? visit(door, d.pass) : closed(asked, door, d);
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
