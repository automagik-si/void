/**
 * The people the owner invited to Void's private address (away.mjs), each by their own Tailscale login.
 *
 * An invitation is a link that works once, for a day at most, and only for that login. Who comes in with it is a person of
 * their own: an id, a name, a role (roles.mjs) and an end date. A new link for the same login signs in another of their
 * devices, and so does a code from a device they are in on (away.mjs), which gives them no day more. Tailscale says who somebody is, at every request. Kept in a file of the state folder; of a link only its hash.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { canonicalLogin, endInvitedSessions, invitedSession, invitedSessions, personColor, personId, startInvitedSession } from "./auth.mjs";
import { ROLES } from "./roles.mjs";

const DAY = 24 * 3_600_000, LINK_MS = DAY, DAYS = [1, 7, 30], MOST = 50;
const NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'’-]{0,38}$/u;
const hash = (code) => crypto.createHash("sha256").update(code).digest("hex");
const same = (a, b) => { const [x, y] = [a, b].map((t) => Buffer.from(String(t))); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const plain = (name) => name.normalize("NFKC").replace(/\s+/g, " ").trim();
const fail = (error, message) => ({ ok: false, status: 400, error, message });
const nameOf = (login) => login.split("@")[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

export function createPeople({ file = "", owner = "", taken = [], now = Date.now } = {}) {
  let all = new Map(); // id -> { id, login, name, role, color, made, since, until, link: { hash, until, role, name, days } or null }
  const read = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return []; } };
  if (file) all = new Map(read().filter((p) => p?.id && p.id === personId(p.login) && Object.hasOwn(ROLES, p.role)).map((p) => [p.id, p]));
  function save() {
    if (!file) return;
    fs.writeFileSync(`${file}.tmp`, JSON.stringify([...all.values()], null, 2), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }

  const known = (login) => { const p = all.get(personId(canonicalLogin(login))); return p && p.until > now() ? p : null; };
  const linkOf = (p) => (p.link && p.link.until > now() ? p.link : null);
  const cut = (p) => endInvitedSessions((one) => one.id === p.id);

  return {
    /** Whether Void lets this login as far as its door. */
    knows: (login) => Boolean(known(login)),
    /** This login as it is written here, and since when it is invited; a new link changes nothing of that, an end does. Null: it is not. */
    guest(login) { const p = known(login); return p && { login: p.login, invited: p.made ?? 0 }; },
    invite({ login, name, role, days } = {}, names = []) {
      const who = canonicalLogin(login);
      if (!who) return fail("bad_login", "Write their Tailscale login, such as name@example.com.");
      if (who === canonicalLogin(owner)) return fail("own_login", "That is your own login. Your devices sign in with a code.");
      if (typeof role !== "string" || !Object.hasOwn(ROLES, role)) return fail("bad_role", "Choose what they may do.");
      if (!DAYS.includes(days)) return fail("bad_days", `Choose how long: ${DAYS.join(", ")} days.`);
      const called = plain(typeof name === "string" && name.trim() ? name : nameOf(who));
      if (!NAME.test(called)) return fail("bad_name", "Write their name: at most 39 letters.");
      const id = personId(who), other = [...taken, ...names, "owner", "void", ...[...all.values()].filter((p) => p.id !== id && p.until > now()).map((p) => p.name)];
      if (other.some((n) => plain(String(n)).toLowerCase() === called.toLowerCase())) return fail("name_taken", "Somebody here has that name already. Choose another one.");
      const had = known(who);
      if (!had && [...all.values()].filter((p) => p.until > now()).length >= MOST) return fail("too_many", "Too many people are invited. End somebody first.");
      const code = crypto.randomBytes(24).toString("base64url"), link = { hash: hash(code), until: now() + LINK_MS, role, name: called, days };
      // Who is in stays as they are until the new link is used.
      all.set(id, had ? { ...had, link, until: Math.max(had.until, link.until) } : { id, login: who, name: called, role, color: personColor(id), made: now(), since: null, until: link.until, link });
      save();
      return { ok: true, code, id, login: who, until: link.until };
    },
    /** The link was used, on a device of that login: { sid, person }, or null. */
    enter(login, code) {
      const p = known(login), link = p && linkOf(p);
      if (!link || typeof code !== "string" || !same(hash(code), link.hash)) return null;
      if (p.role !== link.role) cut(p); // no device keeps what the person may do no longer
      const next = { ...p, name: link.name, role: link.role, since: p.since ?? now(), until: now() + link.days * DAY, link: null };
      all.set(p.id, next);
      save(); // first: a link that could not be crossed out must not let anybody in
      const { id, name, role, color, until } = next;
      return { sid: startInvitedSession({ id, name, role, color, login: next.login, until }), until };
    },
    /** Whether this is the code of a link that works, whoever it is for. It stays as it is. */
    invites: (code) => typeof code === "string" && [...all.values()].some((p) => p.until > now() && linkOf(p) && same(hash(code), p.link.hash)),
    /** Another device of somebody who is in: as they are now, and until the same day. */
    another(login) {
      const p = known(login);
      if (!p) return null;
      const { id, name, role, color, until } = p;
      return { sid: startInvitedSession({ id, name, role, color, login: p.login, until }), until };
    },
    /** How many other devices this person is in on; `end`: no more. */
    others(sid, id, end = false) {
      const its = (one, key) => one.id === id && key !== sid;
      return end ? endInvitedSessions(its) : invitedSessions(its).filter((one) => one.expiresAt > now()).length;
    },
    /** Who has this session, if it is this login's and the owner did not end it. */
    person(sid, login) {
      const p = known(login), one = p && sid ? invitedSession(sid) : null;
      return one && one.id === p.id && one.login === p.login && one.role === p.role && one.expiresAt > now() ? one : null;
    },
    leave: (sid) => endInvitedSessions((_one, key) => key === sid),
    /** At once: the invitation, every device, and what is open on them. */
    end(id) {
      const p = all.get(id);
      if (!p) return false;
      all.delete(id);
      cut(p);
      save();
      return true;
    },
    list: () => [...all.values()].filter((p) => p.until > now()).map((p) => {
      const devices = invitedSessions().filter((one) => one.id === p.id && one.expiresAt > now()).length, link = linkOf(p);
      return { id: p.id, login: p.login, name: p.name, role: p.role, devices, state: devices ? "in" : link ? "invited" : "out", until: p.until, ...(link && { link_until: link.until }) };
    }),
    /** What is over ends by itself, also on a page that stays open. True when something did. */
    tick() {
      let some = false;
      for (const p of [...all.values()]) if (p.until <= now()) { all.delete(p.id); some = true; }
      if (some) try { save(); } catch (e) { console.error(`[people] ${e.message}`); }
      return endInvitedSessions((one) => one.expiresAt <= now() || !all.has(one.id)) > 0 || some;
    },
  };
}
