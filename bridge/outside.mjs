/**
 * What comes from this computer, and what comes from outside.
 *
 * Programs of this computer reach Void without a sign-in: the copilot, its helpers, `hc`. A proxy on the same computer looks
 * just like them, so an address is not enough. A request is from here only when it comes over loopback, is for a loopback
 * name, and carries no sign that somebody passed it on. Anything else needs a sign-in or a visit, and the agents' ways in are
 * closed to it. No header opens anything: each of them can only take away.
 *
 * A space with a public address (VOID_PUBLIC_ORIGIN) needs an owner before it opens. Whoever signs in first would own it, and
 * with it the computer. So VOID_OWNER_LOGIN names the Tailscale login that may, and until then the space answers nobody else.
 * `tailscale serve` takes that header away from whoever sends it and writes its own. So nothing else may stand in front.
 */
const LOOPBACK_IP = /^(127(\.\d{1,3}){3}|::1|::ffff:127(\.\d{1,3}){3})$/, LOOPBACK_NAME = /^(([a-z0-9-]+\.)*localhost|127(\.\d{1,3}){3}|\[::1\])$/i;
const PASSED_ON = /^(tailscale-.*|x-forwarded-.*|x-real-ip|forwarded|via|cf-.*)$/;
/** The agents' ways in. */
const AGENTS = /^\/(mcp|auth\/agent|api\/(agent|mcp|overseers\/join))(\/|$)/;
const say = (status, message, error) => Response.json({ ok: false, error, message }, { status, headers: { "Cache-Control": "no-store" } });

export const passedOn = (req) => [...req.headers.keys()].some((k) => PASSED_ON.test(k));

/** `owned`: () => whether this space has its owner. `ip`: (req, srv) => who is at the other end of the line. */
export function createOutside({ publicOrigin, ownerLogin = "", owned, ip = (req, srv) => srv?.requestIP?.(req)?.address ?? "", log = console.error }) {
  const home = new URL(publicOrigin), open = !LOOPBACK_NAME.test(home.hostname), who = ownerLogin.trim();
  let has = false;
  const isOwned = () => (has ||= owned());
  const loopback = (req, srv) => LOOPBACK_IP.test(ip(req, srv));
  const here = (req, srv) => loopback(req, srv) && !passedOn(req) && LOOPBACK_NAME.test(new URL(req.url).hostname);
  if (open && !who && !isOwned()) log("[void-bridge] This space has a public address and no owner. Set VOID_OWNER_LOGIN to the Tailscale login that may claim it: until then it opens to nobody.");
  /** Whether a first sign-in by this request makes its person the owner. */
  const mayClaim = (req, srv) => (!open ? here(req, srv)
    : Boolean(who) && loopback(req, srv) && new URL(req.url).host === home.host && req.headers.get("x-forwarded-proto") === "https" && req.headers.get("tailscale-user-login") === who && !req.headers.has("tailscale-funnel-request"));
  return {
    /** Whether this space has an address of its own out there. */
    open, here, mayClaim,
    /** Why this request goes no further, or null. In front of everything else. */
    refusal(req, srv, url) {
      if (here(req, srv)) return null;
      if (open && !isOwned() && !mayClaim(req, srv)) {
        return new Response(who ? "This space waits for its owner. It opens when they have signed in from their own device.\n" : "This space has no owner yet, and nobody has said who may be it. Set VOID_OWNER_LOGIN and start it again.\n",
          { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
      }
      if ((passedOn(req) || (open && url.host === home.host)) && AGENTS.test(url.pathname)) return say(404, "Agents come in on the computer Void runs on.", "only_on_the_computer");
      return null;
    },
    /** Another site's page asks, or that of a neighbour: names under one domain are one site to a browser, and the owner's cookie goes along. */
    neighbour(req, url) {
      const site = req.headers.get("sec-fetch-site");
      if (!url.pathname.startsWith("/api/") || site === null || site === "same-origin" || site === "none" || req.headers.get("origin") === publicOrigin) return false;
      return !(req.headers.get("sec-fetch-mode") === "navigate" && req.headers.get("sec-fetch-dest") === "document");
    },
    /** No page of a space out there stands in another one's, but for a visit, which says so itself, and the frame of a face, which is nobody's. */
    closeUp(res, path) {
      if (open && res && path !== "/matrix/dist/face.html" && /^text\/html/.test(res.headers.get("content-type") ?? "") && !/frame-ancestors/.test(res.headers.get("content-security-policy") ?? "")) res.headers.set("X-Frame-Options", "SAMEORIGIN");
      return res;
    },
  };
}
