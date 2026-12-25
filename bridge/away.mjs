/**
 * Void away from its computer: the owner's phone and other devices, and the people they invited, at one private https address.
 *
 * `tailscale serve` takes that address on this computer's name in the owner's Tailscale network and passes each request
 * on to the bridge. Two settings turn it on, and without both nobody comes in that way:
 *   VOID_AWAY_ORIGIN   that address, as https://name:port
 *   VOID_AWAY_LOGIN    the one Tailscale login that may use it
 * A third one is for the owner's devices that Tailscale names no person for, because they carry a tag:
 *   VOID_AWAY_DEVICES  their Tailscale addresses, IPv4 and IPv6, with commas between them
 *
 * People the owner invited (people.mjs) come in with their own login, as themselves, and with a session of their own kind.
 *
 * The code for a next device is made on the computer or on any device that is in, and lets in only a device of the same person:
 * the owner's for the owner's login, an invited person's for theirs. It dies with the sign-in it was made in. The owner sees each
 * of their devices that is in, and takes out one or all, on any of them.
 *
 * Being in the network is not being allowed: Void has terminals, so whoever gets in owns this computer. Every request
 * that was passed on, whatever it asks for, needs all of this:
 *   1. Tailscale says it is that login or an invited one, or names nobody and says it comes from one of those addresses. `tailscale serve`
 *      takes away such headers from whoever sends them and writes its own; an address belongs to one device's key.
 *   2. It is for that address, over https, and not from the open internet (Funnel).
 *   3. No other website sends it. The other computers of the network count as the same site to a browser, so cookies go
 *      along with what their pages ask for: Origin and Sec-Fetch-Site decide.
 *   4. The device signed in, with a code or an invitation's link. Each works once, and only for its own login.
 * A visit from another space (doors.mjs) is the one other way past 4: only with an invited person's login, by a share and a
 * pass of the world, which works once. Whoever comes so is a visitor, with no more than a visitor has, whatever they are else.
 * Somebody can be invited only to visit: by the share itself, with no link, code or sign-in. Nothing below the visits hears them.
 * Who fails 1 or 2 always gets the same short refusal, for pages and files, too.
 *
 * One way is for programs: agents on the owner's other computers that lead a project (overseers.mjs). They sign in nowhere, so
 * 1 and 2 hold for them, never as an invited person, and in place of 3 and 4: no browser sends it, it asks for one of LEADS, and
 * `leads` knows the computer at that address and takes the code or the pass.
 *
 * A program on this computer can write those headers itself. It gains nothing: that way is narrower than the one it has.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { endOtherPhones, endPhone, endPhoneSession, phoneId, phoneList, phoneSession, startPhoneSession } from "./auth.mjs";
import { FORM } from "../web/app/src/address.ts";
import { qr } from "./qr.mjs";
import { isOwner, manages, ROLES } from "./roles.mjs";

/** Whether the owner's own signed-in phone makes the code for their next device, as an admin's does, or only the computer. The owner chose it; this is the one place to change it. */
const OWNER_ADDS_AWAY = true;
/** The one page for every code: a device of the owner's, of an invited person's, and an invitation. The code says which it is. */
const ADD = "/add";
/** Where codes were used before. Links that were sent still open the page. */
const BEFORE = ["/auth/phone", "/auth/invite"];
/** An invitation is typed only by somebody who is told it now. Its link holds for a day (people.mjs). */
const TYPED_MS = 15 * 60_000;
const CODE_MS = 120_000, COOKIE = "__Host-void_phone", BADGE = "__Host-void_person", MONTH = 30 * 24 * 3600;
/** For who types the code: letters and digits nobody mixes up, 40 bits, and few tries. */
const LETTERS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ", TRIES = 5;
const letters = () => Array.from({ length: 8 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join("");
const apart = (short) => short.replace(/^.{4}/, "$&-"), tidy = (typed) => typed.toUpperCase().replace(/[\s-]/g, "");
const LOOPBACK = ["127.0.0.1", "localhost", "::1", "[::1]"];
/** Where a link from somewhere else may lead. */
const PAGES = ["/", "/matrix", "/matrix/", ADD, ...BEFORE];
/** What a page sends by itself all the time: nobody did it. */
const BY_ITSELF = /^(\/ws\/walk|\/api\/(canvas\/(view|measure)|things\/said|matrix\/(ui\/ack|walk)|copilot\/preflight))$/;
/** The frame of every face: a file without anything of the owner's. Inside another face it is asked for by nobody's page, so without a sign-in. */
const FACE = "/matrix/dist/face.html";
/** Void's icon. A phone that installs the app asks for it without its cookies, so a device that may come in gets it before it signed in. */
const ICONS = /^\/matrix\/app\/[a-z]+-\d+\.png$/;
/** All that a program may ask for. */
const LEADS = ["/api/overseers/join", "/mcp"];
/** The agents' ways in, and every sign-in but the code. They stay on the computer. */
const CLOSED = /^\/(mcp|signin|join|\.well-known|auth|api\/(agent|mcp|phone))(\/|$)/;

/** What is scanned from a screen is used at once. An invitation waits for a press: chat programs open links by themselves, in a browser of their own. */
const SCRIPT = `(async () => {
  // A link to a place in Void ends there once the device is in. Nothing but such a place goes along.
  const at = new URLSearchParams(location.search).get("at"), inside = "/matrix" + (${FORM}.test(at ?? "") ? "?at=" + at : "");
  const form = document.querySelector("form"), field = document.querySelector("input"), come = document.querySelector("#come");
  const say = (t, typed) => { document.querySelector("p").textContent = t; form.hidden = !typed; come.hidden = true; };
  const enter = async (code, no) => {
    try {
      const r = await fetch("${ADD}", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      if (r.ok) return location.replace(inside);
      field.value = "";
      if ((await r.json().catch(() => ({}))).error === "for_them") return say("This is for the person you invited. It works only on a device of theirs.");
      say(no, true);
    } catch { say("Void does not answer. Try again.", true); }
  };
  form.onsubmit = (e) => { e.preventDefault(); void enter(field.value, "That code does not work. Look again, or ask for a new one: each works once, for a few minutes."); };
  const code = location.hash.slice(1), sent = /^person=/.test(code) || location.pathname === "/auth/invite";
  if (code) history.replaceState(null, "", "${ADD}");
  addEventListener("hashchange", () => location.reload()); // another link, opened in this same tab
  if (code && sent) {
    say("This opens Void on this device. The link works once, so open it in the browser you want to use.");
    come.hidden = false;
    come.onclick = () => { come.disabled = true; void enter(code.replace(/^person=/, ""), "This link is over. Ask for a new one: it works once, for a day."); };
    return;
  }
  if (code) return enter(code, "This code is over: it works once, for two minutes. Make a new one, then scan it or type it here.");
  try {
    if ((await fetch("/auth/session")).ok) return location.replace(inside);
    say("This device is not signed in. Where you are in already, press your picture, then Add a device. Scan the code, or type it here.", true);
  } catch { say("Void does not answer. Try again.", true); }
})();`;
const pageOf = (inside, script) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Void</title><link rel="icon" href="data:,">
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;text-align:center;color:#372d49;background:#fffdfb;font:18px/1.5 system-ui,sans-serif}main{padding:24px;max-width:340px}h1{font:500 52px Georgia,serif;margin:0 0 20px}input,button{font:inherit;padding:12px;border-radius:14px;border:1px solid #8886;box-sizing:border-box;width:100%;margin-top:10px;background:none;color:inherit}input{text-align:center;text-transform:uppercase;letter-spacing:3px}button{background:#136879;color:#fff;border:0}@media(prefers-color-scheme:dark){body{color:#f9f2ff;background:#16121f}}</style></head>
<body><main><h1>Void</h1><p role="status">One moment…</p>${inside}</main><script>${script}</script></body></html>`;
const cspOf = (script) => `default-src 'none'; script-src 'sha256-${crypto.createHash("sha256").update(script).digest("base64")}'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
const ENTRY = pageOf('<button id="come" hidden>Come in</button><form hidden><input aria-label="The code" placeholder="ABCD-EFGH" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" required><button>Sign in</button></form>', SCRIPT);
const entry = () => new Response(ENTRY, { headers: { ...quiet, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": cspOf(SCRIPT) } });

const quiet = { "Cache-Control": "no-store" };
const ONLY_VISITS = () => new Response("You can visit this space from your own: press its door there. Nothing else here is open to you.\n", { status: 403, headers: { ...quiet, "Content-Type": "text/plain; charset=utf-8" } });
const refusal = () => new Response("This is not open to you.\n", { status: 403, headers: { ...quiet, "Content-Type": "text/plain; charset=utf-8" } });
const json = (body, status, more) => Response.json(body, { status, headers: { ...quiet, ...more } });
const cookieOf = (sid, age, name = COOKIE) => ({ "Set-Cookie": `${name}=${sid}; Max-Age=${age}; Path=/; HttpOnly; Secure; SameSite=Lax` });
const same = (a, b) => { const [x, y] = [a, b].map((t) => Buffer.from(t)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** What a device is, in words of ours, by what its browser says of itself. */
function deviceOf(req) {
  const ua = req.headers.get("user-agent") ?? "", first = (pairs) => pairs.find(([is]) => is.test(ua))?.[1];
  const kind = first([[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android.*Mobile/, "Android phone"], [/Android/, "Android tablet"], [/Windows/, "Windows"], [/Macintosh/, "Mac"], [/CrOS/, "Chromebook"], [/Linux/, "Linux"]]);
  const browser = first([[/Edg/, "Edge"], [/SamsungBrowser/, "Samsung Internet"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]]);
  return [kind, browser].filter(Boolean).join(", ");
}

function read(text) {
  try { const u = new URL(text); return u.protocol === "https:" && u.origin === text.replace(/\/$/, "") && !LOOPBACK.includes(u.hostname) ? u : null; } catch { return null; }
}

const plainAddress = (text) => { try { return new URL(text.includes(":") ? `http://[${text}]` : `http://${text}`).hostname.replace(/^\[|\]$/g, ""); } catch { return ""; } };
/** An address Tailscale gives to a device, as it writes it: 100.64.0.0/10 or fd7a:115c:a1e0::/48. */
export const deviceAddress = (text) => { const a = plainAddress(text); return a === text.toLowerCase() && (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(a) || a.startsWith("fd7a:115c:a1e0:")) ? a : null; };

export function createAway({ origin = "", login = "", devices = "", host = "", publicOrigin = "", people = null, diary = null, leads = async () => null, visits = () => null, ownerAddsAway = OWNER_ADDS_AWAY, onEvent = () => {}, now = Date.now, log = console.error } = {}) {
  const wanted = origin.trim(), who = login.trim(), at = read(wanted), own = devices.split(",").map((d) => d.trim()).filter(Boolean).map(deviceAddress);
  // Bound to more than this computer, anybody could reach the bridge past Tailscale and write the header themselves.
  const wrong = !wanted ? "" : !at ? "VOID_AWAY_ORIGIN must be https://name:port and nothing after it" : !/^[\x21-\x7e]+$/.test(who) ? "VOID_AWAY_LOGIN must be the one Tailscale login that may come in"
    : own.includes(null) ? "VOID_AWAY_DEVICES must be Tailscale addresses, with commas between them"
    : !LOOPBACK.includes(host) ? "VOID_HOST must be 127.0.0.1" : "";
  const on = Boolean(wanted && !wrong);
  if (wrong) log(`[void-bridge] Void is closed from away: ${wrong}.`);
  // Without a public address nothing stands in front of Void, so what was passed on comes from a `tailscale serve` that was
  // left on. It would look like a program of this computer, which needs no sign-in. A Void behind the owner's own proxy stays as it was.
  const alone = wanted || !publicOrigin || LOOPBACK.includes(new URL(publicOrigin).hostname);
  const asking = new WeakMap(), came = new WeakMap(), noted = new Set();
  // The one code of each person that works: "" for the owner, else their login -> { code, short, of, until, tries }. `of`: the session it was made in.
  const codes = new Map();
  // An invitation's code to type, by the login it is for -> { short, code, until, tries }. A restart ends it, and the link holds.
  const typed = new Map();
  /** The invitation's own code, for the letters that were typed. Any other goes on as it is. */
  function spelled(login, code) {
    const p = typed.get(login);
    if (!p || p.until <= now() || typeof code !== "string" || code.length > 12) return code;
    if (same(tidy(code), p.short)) { typed.delete(login); return p.code; }
    if (++p.tries >= TRIES) typed.delete(login);
    return code;
  }
  function makeCode(login, of) {
    const made = { code: crypto.randomBytes(16).toString("base64url"), short: letters(), of, until: now() + CODE_MS, tries: 0 };
    codes.set(login, made);
    // Behind a #, so that it is in no log and no preview of the address can use it up.
    const link = `${at.origin}${ADD}#${made.code}`;
    return { ok: true, link, qr: qr(link), address: at.origin, short: apart(made.short), for_ms: CODE_MS };
  }
  /** Uses up the code of this login: who made it, or null. */
  function useCode(login, code) {
    const p = codes.get(login);
    if (!p || typeof code !== "string" || p.until <= now() || p.of.disconnect?.signal.aborted || p.of.expiresAt <= now()) return null;
    if (!same(code, p.code) && !same(tidy(code), p.short)) {
      if (++p.tries >= TRIES) codes.delete(login);
      return null;
    }
    codes.delete(login);
    return p.of;
  }

  const note = (why) => { if (!noted.has(why)) { noted.add(why); log(`[void-bridge] refused from away: ${why}. Said once.`); } };
  const urlOf = (req) => { try { return new URL(req.url); } catch { return null; } };
  /** Whether it came over the network and not from this computer. `tailscale serve` always says for whom it asks, but lets the caller write any Host. */
  const passedOn = (req, url) => !url || (at && url.host === at.host) || [...req.headers.keys()].some((k) => k.startsWith("tailscale-") || k.startsWith("x-forwarded-") || k === "forwarded");

  function whyNot(req, url) {
    const h = req.headers;
    if (!on) return "it is not turned on";
    if (h.has("tailscale-funnel-request")) return "it came from the open internet";
    if (url?.host !== at.host || h.get("x-forwarded-proto") !== "https") return "it was for another address";
    if (!h.has("tailscale-user-login")) return own.includes(h.get("x-forwarded-for")) ? "" : "Tailscale did not say whose device it is, and its address is not in VOID_AWAY_DEVICES";
    return h.get("tailscale-user-login") === who || invitation(h.get("tailscale-user-login")) ? "" : "it was somebody else's device";
  }

  /** A page of another website, or of another computer in the network, sends this from the owner's browser. */
  function foreign(req, url) {
    const from = req.headers.get("origin"), site = req.headers.get("sec-fetch-site");
    if (from !== null) return from !== at.origin;
    if (!["GET", "HEAD"].includes(req.method) || req.headers.has("upgrade")) return true; // a browser says who asks
    if (site === null || site === "same-origin" || site === "none") return false;
    return !(PAGES.includes(url.pathname) && req.headers.get("sec-fetch-mode") === "navigate" && req.headers.get("sec-fetch-dest") === "document");
  }

  /** No browser sends it: they all say what asks, or whose page it is. */
  const byProgram = (req) => ![...req.headers.keys()].some((k) => k === "origin" || k === "cookie" || k.startsWith("sec-"));
  /** The login of an invited person's device, or null when it is the owner's. */
  const invitedBy = (req) => { const login = req.headers.get("tailscale-user-login"); return login === null || login === who ? null : login; };
  /** With which invitation this login comes, { login, invited }, or null: only to visit, or to sign in. A visit is of the first one, so the other can come and go beside it. */
  const invitation = (login) => visits()?.invites(login) ?? people?.guest(login) ?? null;
  /** What an invited person did, in their own name. Only that they did it: what they wrote is where they wrote it. */
  function noteDown(person, req, url) {
    if (!diary || (["GET", "HEAD"].includes(req.method) && !url.pathname.startsWith("/ws/")) || BY_ITSELF.test(url.pathname)) return;
    try { fs.appendFileSync(diary, `${JSON.stringify({ at: new Date(now()).toISOString(), id: person.id, name: person.name, did: `${req.method} ${url.pathname}` })}\n`, { mode: 0o600 }); } catch (e) { log(`[void-bridge] ${e.message}`); }
  }
  async function comeIn(req, login) {
    const { code } = await req.json().catch(() => ({})) || {};
    // By an invitation, or as another device of somebody who is in.
    const maker = useCode(login, code), entered = maker ? people.another(login) : people.enter(login, spelled(login, code));
    if (!entered) return json({ ok: false, error: "code_over" }, 403);
    const before = sidOf(req, BADGE);
    if (before) people.leave(before);
    onEvent({ type: "people" });
    if (maker) { noteDown(maker, req, new URL(req.url)); onEvent({ type: "phone", of: maker.id }); }
    return json({ ok: true }, 200, cookieOf(entered.sid, Math.floor((entered.until - now()) / 1000), BADGE));
  }

  /**
   * /api/phone, for the owner: a new code, which devices are in, and taking out one, { id }, or all. `sid`: the device that asks,
   * which never takes itself out here; none at the computer.
   */
  async function ownersDevices(req, person, sid = null, more = {}) {
    const me = sid && phoneId(sid);
    if (!["GET", "POST", "DELETE"].includes(req.method)) return json({ ok: false, error: "method" }, 405, more);
    if (req.method === "POST") return json(makeCode("", person), 200, more);
    if (req.method === "DELETE") {
      const { id } = await req.json().catch(() => null) || {};
      if (id === undefined) { codes.delete(""); if (sid) endOtherPhones(sid); else endPhoneSession(); }
      else if (id === me || !endPhone(id)) return json({ ok: false, error: "not_there", message: "This device is not in any more." }, 404, more);
      onEvent({ type: "phone" });
    }
    const devices = phoneList().map((d) => (d.id === me ? { ...d, here: true } : d));
    return json({ ok: true, on: true, signed_in: devices.filter((d) => !d.here).length, devices }, 200, more);
  }
  /** /api/phone, for an invited person where they are in: a code for a next device of their own, and signing out all but this one. */
  function ownDevices(req, person, sid) {
    if (!manages(person)) return json({ ok: false, error: "owner_only" }, 403);
    if (req.method === "POST") return json(makeCode(person.login, person), 200);
    if (req.method === "DELETE") {
      codes.delete(person.login);
      if (people.others(sid, person.id, true)) onEvent({ type: "people" });
      onEvent({ type: "phone", of: person.id });
    }
    return json({ ok: true, on: true, signed_in: people.others(sid, person.id) }, 200);
  }

  const sidOf = (req, name = COOKIE) => new RegExp(`(?:^|;\\s*)${name}=([A-Za-z0-9_-]+)(?:;|$)`).exec(req.headers.get("cookie") || "")?.[1];

  async function signIn(req) {
    const { code } = await req.json().catch(() => ({})) || {};
    const owner = useCode("", code);
    if (!owner) return json({ ok: false, error: people?.invites(code) ? "for_them" : "code_over" }, 403); // the owner tries the link they are about to send
    const before = sidOf(req);
    if (before) endPhoneSession(before); // the same device again
    const sid = startPhoneSession(owner, deviceOf(req));
    onEvent({ type: "phone" });
    return json({ ok: true }, 200, cookieOf(sid, MONTH));
  }

  /** What nobody around the page may do with it, whatever the bridge says at home. */
  function closeUp(res, path, visitor = false) {
    for (const name of [...res.headers.keys()]) if (name.startsWith("access-control-")) res.headers.delete(name);
    res.headers.set("Cross-Origin-Resource-Policy", "same-origin");
    if (path !== FACE && !(visitor && /frame-ancestors/.test(res.headers.get("content-security-policy") ?? ""))) res.headers.set("X-Frame-Options", "SAMEORIGIN");
    return res;
  }

  return {
    /** In front of the whole bridge. What comes from this computer goes on to `next` as ever. */
    async admit(req, srv, next) {
      const url = urlOf(req);
      if (!passedOn(req, url) || !alone) return next(req, srv);
      const why = whyNot(req, url);
      if (why) { note(why); return refusal(); }
      const path = url.pathname;
      if (path === FACE && req.method === "GET") return closeUp(await next(req, srv), path);
      const invited = invitedBy(req), badge = invited ? BADGE : COOKIE, world = invited && visits();
      const lead = LEADS.includes(path) && invited === null && byProgram(req) ? await leads(req, path, req.headers.get("x-forwarded-for")) : null;
      if (lead) return closeUp(lead, path);
      if (world) came.set(req, invitation(invited));
      // The empty page at the door is opened from where the visitor is at home. All the rest its own page asks for.
      if (world && path === "/front" && req.method === "GET" && req.headers.get("sec-fetch-mode") === "navigate" && req.headers.get("sec-fetch-dest") === "iframe") { const res = world.front(req, url); return res ? closeUp(res, path, true) : refusal(); }
      if (foreign(req, url)) return refusal();
      if (world && (path === "/front" ? req.method === "POST" : world.visitor(req, url))) { const res = await next(req, srv); return res && closeUp(res, path, true); }
      if (world?.outside(req, url)) return new Response(null, { status: 302, headers: { ...quiet, Location: "/front" } });
      if (invited && !people?.knows(invited)) return req.method === "GET" && PAGES.includes(path) && req.headers.get("sec-fetch-dest") === "document" ? ONLY_VISITS() : refusal();
      if (ICONS.test(path) && req.method === "GET") return closeUp(await next(req, srv), path);
      if (req.method === "POST" && path === ADD) return invited ? comeIn(req, invited) : signIn(req);
      const sid = sidOf(req, badge);
      const person = !sid ? null : invited ? people.person(sid, invited) : phoneSession(sid);
      if (path === ADD || BEFORE.includes(path) || (!person && PAGES.includes(path))) return entry();
      if (!person) return json({ ok: false, error: "phone_not_signed_in" }, 401);
      if (path === "/auth/logout" && req.method === "POST") {
        if (invited) people.leave(sid); else endPhoneSession(sid);
        onEvent({ type: invited ? "people" : "phone" });
        if (invited) onEvent({ type: "phone", of: person.id });
        return new Response(null, { status: 303, headers: { ...quiet, Location: ADD, ...cookieOf("", 0, badge) } });
      }
      const adds = path === "/api/phone" && (invited || ownerAddsAway);
      if (path === "/api/phone" && !adds && req.method === "GET") return json({ ok: true, on: false, on_the_computer: true }, 200); // codes are made there
      if (path !== "/auth/session" && !adds && CLOSED.test(path)) return json({ ok: false, error: "only_on_the_computer" }, 404);
      if (invited) noteDown(person, req, url);
      if (adds) return closeUp(invited ? ownDevices(req, person, sid) : await ownersDevices(req, person, sid), path);
      asking.set(req, person);
      const res = await next(req, srv);
      return res && closeUp(res, path); // nothing to answer once it is a WebSocket
    },
    /** The private address, or "" while it is closed. */
    origin: on ? at.origin : "",
    /** Who asks, when it is a signed-in device. */
    person: (req) => asking.get(req) || null,
    /** With which invitation it came through this door, { login, invited }, or null. */
    guest: (req) => came.get(req) ?? null,
    /** The invitation this login has now, as above. */
    invitation,
    /** Ends what is over. The bridge calls it now and then. */
    tick() { if (people?.tick()) onEvent({ type: "people" }); },
    /** /api/people, for the owner on any device of theirs: who is invited and who is in, a new link, and ending one person at once. */
    async invitations(req, url, { human = null, corsHeaders = {} } = {}) {
      if (url.pathname !== "/api/people") return null;
      if (!isOwner(human)) return json({ ok: false, error: "owner_only" }, 403, corsHeaders);
      if (!on || !people) return json({ ok: true, on: false }, 200, corsHeaders);
      const stand = () => ({ ok: true, on: true, roles: ROLES, people: people.list() });
      if (req.method === "GET") return json(stand(), 200, corsHeaders);
      const body = await req.json().catch(() => null) || {};
      try {
        if (req.method === "DELETE") {
          const its = people.list().find((p) => p.id === body.id)?.login, ended = people.end(body.id);
          if (ended) onEvent({ type: "people" });
          return json(ended ? { ...stand(), visits: Boolean(visits()?.invites(its)) } : { ok: false, error: "not_found", message: "This person is not in the list any more." }, ended ? 200 : 404, corsHeaders);
        }
        if (req.method !== "POST") return json({ ok: false, error: "method" }, 405, corsHeaders);
        const { code, status = 200, ...made } = people.invite(body, [human.name]);
        if (made.ok) onEvent({ type: "people" });
        if (!made.ok) return json(made, status, corsHeaders);
        const link = `${at.origin}${ADD}#person=${code}`, short = letters(); // behind a #, as the owner's own code is
        typed.set(made.login, { short, code, until: now() + TYPED_MS, tries: 0 });
        return json({ ...stand(), id: made.id, until: made.until, link, qr: qr(link), address: at.origin, short: apart(short) }, status, corsHeaders);
      } catch (e) {
        log(`[void-bridge] ${e.message}`);
        return json({ ok: false, error: "not_kept", message: "Void could not write it down. Try again." }, 500, corsHeaders);
      }
    },
    /** /api/phone, for the owner's page on the computer. */
    handleHttp(req, url, { human = null, corsHeaders = {} } = {}) {
      if (url.pathname !== "/api/phone") return null;
      if (!isOwner(human)) return json({ ok: false, error: "owner_only" }, 403, corsHeaders);
      if (!on) return json({ ok: true, on: false }, 200, corsHeaders);
      return ownersDevices(req, human, null, corsHeaders);
    },
  };
}
