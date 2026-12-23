/**
 * Void away from its computer: the owner's phone, at one private https address.
 *
 * `tailscale serve` takes that address on this computer's name in the owner's Tailscale network and passes each request
 * on to the bridge. Two settings turn it on, and without both nobody comes in that way:
 *   VOID_AWAY_ORIGIN   that address, as https://name:port
 *   VOID_AWAY_LOGIN    the one Tailscale login that may use it
 *
 * Being in the network is not being allowed: Void has terminals, so whoever gets in owns this computer. Every request
 * that was passed on, whatever it asks for, needs all of this:
 *   1. Tailscale says it is that login. `tailscale serve` takes away such a header from whoever sends one and writes its own.
 *   2. It is for that address, over https, and not from the open internet (Funnel).
 *   3. No other website sends it. The other computers of the network count as the same site to a browser, so cookies go
 *      along with what their pages ask for: Origin and Sec-Fetch-Site decide.
 *   4. The phone signed in, with a code from the computer that works once.
 * Who fails 1 or 2 always gets the same short refusal, for pages and files, too.
 *
 * A program on this computer can write those headers itself. It gains nothing: that way is narrower than the one it has.
 */
import crypto from "node:crypto";
import { endPhoneSession, phoneSession, startPhoneSession } from "./auth.mjs";
import { qr } from "./qr.mjs";

const CODE_MS = 120_000, DOOR = "/auth/phone", COOKIE = "__Host-void_phone", MONTH = 30 * 24 * 3600;
const LOOPBACK = ["127.0.0.1", "localhost", "::1", "[::1]"];
/** Where a link from somewhere else may lead. */
const PAGES = ["/", "/matrix", "/matrix/", DOOR];
/** The frame of every face: a file without anything of the owner's. Inside another face it is asked for by nobody's page, so without a sign-in. */
const FACE = "/matrix/dist/face.html";
/** The agents' ways in, and every sign-in but the code. They stay on the computer. */
const CLOSED = /^\/(mcp|signin|join|\.well-known|auth|api\/(agent|mcp|phone))(\/|$)/;

const SCRIPT = `(async () => {
  const say = (t) => { document.querySelector("p").textContent = t; };
  const code = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  try {
    if (code) {
      const r = await fetch("${DOOR}", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      if (r.ok) return location.replace("/matrix");
      return say("This code is over. Make a new one on your computer and scan it.");
    }
    if ((await fetch("/auth/session")).ok) return location.replace("/matrix");
    say("This phone is not signed in. On your computer, open Void, press your picture, then Open on your phone, and scan the code.");
  } catch { say("Void does not answer. Try again."); }
})();`;
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Void</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;text-align:center;color:#372d49;background:#fffdfb;font:18px/1.5 system-ui,sans-serif}main{padding:24px;max-width:340px}h1{font:500 52px Georgia,serif;margin:0 0 20px}@media(prefers-color-scheme:dark){body{color:#f9f2ff;background:#16121f}}</style></head>
<body><main><h1>Void</h1><p role="status">One moment…</p></main><script>${SCRIPT}</script></body></html>`;
const PAGE_CSP = `default-src 'none'; script-src 'sha256-${crypto.createHash("sha256").update(SCRIPT).digest("base64")}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

const quiet = { "Cache-Control": "no-store" };
const refusal = () => new Response("This is not open to you.\n", { status: 403, headers: { ...quiet, "Content-Type": "text/plain; charset=utf-8" } });
const json = (body, status, more) => Response.json(body, { status, headers: { ...quiet, ...more } });
const cookieOf = (sid, age) => ({ "Set-Cookie": `${COOKIE}=${sid}; Max-Age=${age}; Path=/; HttpOnly; Secure; SameSite=Lax` });
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function read(text) {
  try { const u = new URL(text); return u.protocol === "https:" && u.origin === text.replace(/\/$/, "") && !LOOPBACK.includes(u.hostname) ? u : null; } catch { return null; }
}

export function createAway({ origin = "", login = "", host = "", publicOrigin = "", onEvent = () => {}, now = Date.now, log = console.error } = {}) {
  const wanted = origin.trim(), who = login.trim(), at = read(wanted);
  // Bound to more than this computer, anybody could reach the bridge past Tailscale and write the header themselves.
  const wrong = !wanted ? "" : !at ? "VOID_AWAY_ORIGIN must be https://name:port and nothing after it" : !/^[\x21-\x7e]+$/.test(who) ? "VOID_AWAY_LOGIN must be the one Tailscale login that may come in"
    : !LOOPBACK.includes(host) ? "VOID_HOST must be 127.0.0.1" : "";
  const on = Boolean(wanted && !wrong);
  if (wrong) log(`[void-bridge] Void is closed from away: ${wrong}.`);
  // Without a public address nothing stands in front of Void, so what was passed on comes from a `tailscale serve` that was
  // left on. It would look like a program of this computer, which needs no sign-in. A Void behind the owner's own proxy stays as it was.
  const alone = wanted || !publicOrigin || LOOPBACK.includes(new URL(publicOrigin).hostname);
  const people = new WeakMap(), noted = new Set();
  let pending = null; // the one code that works: { code, owner, until }

  const note = (why) => { if (!noted.has(why)) { noted.add(why); log(`[void-bridge] refused from away: ${why}. Said once.`); } };
  const urlOf = (req) => { try { return new URL(req.url); } catch { return null; } };
  /** Whether it came over the network and not from this computer. `tailscale serve` always says for whom it asks, but lets the caller write any Host. */
  const passedOn = (req, url) => !url || (at && url.host === at.host) || [...req.headers.keys()].some((k) => k.startsWith("tailscale-") || k.startsWith("x-forwarded-") || k === "forwarded");

  function whyNot(req, url) {
    const h = req.headers;
    if (!on) return "it is not turned on";
    if (h.has("tailscale-funnel-request")) return "it came from the open internet";
    if (url?.host !== at.host || h.get("x-forwarded-proto") !== "https") return "it was for another address";
    if (!h.has("tailscale-user-login")) return "Tailscale did not say whose device it is";
    return h.get("tailscale-user-login") === who ? "" : "it was somebody else's device";
  }

  /** A page of another website, or of another computer in the network, sends this from the owner's browser. */
  function foreign(req, url) {
    const from = req.headers.get("origin"), site = req.headers.get("sec-fetch-site");
    if (from !== null) return from !== at.origin;
    if (!["GET", "HEAD"].includes(req.method) || req.headers.has("upgrade")) return true; // a browser says who asks
    if (site === null || site === "same-origin" || site === "none") return false;
    return !(PAGES.includes(url.pathname) && req.headers.get("sec-fetch-mode") === "navigate" && req.headers.get("sec-fetch-dest") === "document");
  }

  async function signIn(req) {
    const { code } = await req.json().catch(() => ({})) || {};
    const p = pending;
    if (!p || typeof code !== "string" || p.until <= now() || p.owner.disconnect?.signal.aborted || !same(code, p.code)) return json({ ok: false, error: "code_over" }, 403);
    pending = null;
    const sid = startPhoneSession(p.owner);
    onEvent({ type: "phone" });
    return json({ ok: true }, 200, cookieOf(sid, MONTH));
  }

  /** What nobody around the page may do with it, whatever the bridge says at home. */
  function closeUp(res, path) {
    for (const name of [...res.headers.keys()]) if (name.startsWith("access-control-")) res.headers.delete(name);
    res.headers.set("Cross-Origin-Resource-Policy", "same-origin");
    if (path !== FACE) res.headers.set("X-Frame-Options", "SAMEORIGIN");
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
      if (foreign(req, url)) return refusal();
      if (path === DOOR && req.method === "POST") return signIn(req);
      const sid = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)(?:;|$)`).exec(req.headers.get("cookie") || "")?.[1];
      const person = sid ? phoneSession(sid) : null;
      if (path === DOOR || (!person && PAGES.includes(path))) return new Response(PAGE, { headers: { ...quiet, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": PAGE_CSP } });
      if (!person) return json({ ok: false, error: "phone_not_signed_in" }, 401);
      if (path === "/auth/logout" && req.method === "POST") {
        endPhoneSession();
        onEvent({ type: "phone" });
        return new Response(null, { status: 303, headers: { ...quiet, Location: DOOR, ...cookieOf("", 0) } });
      }
      if (path !== "/auth/session" && CLOSED.test(path)) return json({ ok: false, error: "only_on_the_computer" }, 404);
      people.set(req, person);
      const res = await next(req, srv);
      return res && closeUp(res, path); // nothing to answer once it is a WebSocket
    },
    /** Who asks, when it is the signed-in phone. */
    person: (req) => people.get(req) || null,
    /** /api/phone, for the owner's page on the computer: how it stands, a new code, and signing the phone out. */
    handleHttp(req, url, { human = null, corsHeaders = {} } = {}) {
      if (url.pathname !== "/api/phone") return null;
      if (human?.role !== "owner") return json({ ok: false, error: "owner_only" }, 403, corsHeaders);
      if (!on) return json({ ok: true, on: false }, 200, corsHeaders);
      if (req.method === "POST") {
        pending = { code: crypto.randomBytes(16).toString("base64url"), owner: human, until: now() + CODE_MS };
        // Behind a #, so that it is in no log and no preview of the address can use it up.
        const link = `${at.origin}${DOOR}#${pending.code}`;
        return json({ ok: true, link, qr: qr(link), for_ms: CODE_MS }, 200, corsHeaders);
      }
      if (req.method === "DELETE") { pending = null; endPhoneSession(); onEvent({ type: "phone" }); }
      return json({ ok: true, on: true, signed_in: Boolean(phoneSession()) }, 200, corsHeaders);
    },
  };
}
