/**
 * Visitors: people whose own space is elsewhere, in this one by a share the owner made (doors.mjs, docs/WORLD.md).
 *
 * Everything a visitor can ask for is in the list below, with how much their share must say for it. Whatever is not in
 * it is refused before the rest of the bridge hears of it, so a new route is closed to them until somebody opens it here.
 * What the list lets through still meets the bridge's own rules for people who do not manage this Void.
 */
import { endVisits, startVisit, visitOf, visitorId, visitors, personColor } from "./auth.mjs";

const COOKIE = "__Host-void_visit", MAYS = ["see", "comment", "edit"];
const OPEN = [
  // The page and its files. Nothing in them is anybody's.
  ["GET", /^\/(matrix\/?|matrix\/index\.html)?$/, "see"], ["GET", /^\/(matrix|ds|vendor\/xterm)\/[^/]/, "see"], ["GET", /^\/auth\/session$/, "see"],
  // What stands here and what happens, each without what is private.
  ["GET", /^\/api\/(canvas|things|things\/face|things\/history|matrix\/events|matrix\/world|copilot|spaces)$/, "see"],
  ["POST", /^\/api\/river$/, "see"], // the live values that are for everybody (river.mjs)
  ["POST", /^\/api\/matrix\/walk$/, "see"], ["GET", /^\/ws\/walk$/, "see"], // where their ship is
  ["POST", /^\/api\/matrix\/say$/, "comment"],
  ["POST", /^\/api\/(canvas\/move|things\/act|notes)$/, "edit"],
];
/** Whoever writes here is a stranger's page at worst: words, and no way to fill the memory. A request of the page is far smaller. */
const MOST = 64 * 1024;
const no = (status, error, message) => Response.json({ ok: false, error, message }, { status, headers: { "Cache-Control": "no-store" } });
const plain = (name) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Whether two came through the private door by the same invitation; both by none counts. */
export const sameGuest = (a, b) => a?.login === b?.login && a?.invited === b?.invited;
export const isPage = (path) => OPEN[0][1].test(path);

/** `taken`: () => names a visitor cannot go by. `changed` hears when somebody comes or goes, `gone` who went. `guestOf(req)`: the invitation somebody came through the private door with, { login, invited }, or null: a visit goes on only with the one it began with. */
export function createVisits({ taken = () => [], changed = () => {}, gone = () => {}, guestOf = () => null } = {}) {
  /** At once, with all they have open. */
  const end = (which) => { const them = visitors().filter(which), n = endVisits(which); for (const v of them) gone(v.id); if (n) changed(); return n; };
  const sidOf = (req) => new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)(?:;|$)`).exec(req.headers.get("cookie") || "")?.[1];
  return {
    /** The cookie of a new visit, and who came. A browser gives it back only inside the page of the same home (Partitioned). */
    start({ person, name, share, may, from = "", guest = null }) {
      const id = visitorId(person), called = name.slice(0, 39) || "Somebody";
      end((v) => v.person === person); // one visit at a time: whoever comes in again leaves nothing open behind them
      const as = taken().some((n) => plain(String(n)) === plain(called)) ? `${called} (visitor)` : called, sid = startVisit({ id, name: as, color: personColor(id), person, share, may, from, guest });
      changed();
      return { who: { id, name: as }, cookie: `${COOKIE}=${sid}; Path=/; Secure; HttpOnly; SameSite=None; Partitioned` };
    },
    /** Who asks, when it is a visitor. */
    who: (req) => { const sid = sidOf(req), one = sid ? visitOf(sid) : null; return one && sameGuest(one.guest, guestOf(req)) ? one : null; },
    /** Why not, or null when they may ask for it. */
    refusal(person, req, path) {
      const open = OPEN.find(([method, way]) => method === req.method && way.test(path));
      if (!open) return no(403, "not_for_visitors", "That is not open to visitors.");
      if (MAYS.indexOf(person.may) < MAYS.indexOf(open[2])) return no(403, "not_shared", open[2] === "edit" ? "You can look here, and not change anything." : "You can look here, and not write.");
      const size = req.headers.get("content-length");
      if (req.method === "POST" && !(size !== null && Number(size) <= MOST)) return no(413, "too_long", "That is too long.");
      return null;
    },
    end,
    list: () => visitors().map(({ id, name, share, may, joinedAt }) => ({ id, name, share, may, since: joinedAt })),
  };
}
