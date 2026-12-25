/**
 * Automagik ID OIDC (PKCE S256 + EdDSA Ed25519 JWKS) + Signed Metaverse Invitations + People Registry
 *
 * Matches alex-wt-automagik-id contract:
 *   DEFAULT_OIDC_ISSUER = https://id.automagik.si/api/auth
 *   Ed25519 JWKS verification + atomic first-login owner claim (oidc_owner.json)
 *   + HMAC-SHA256 signed role-scoped invitations for humans & delegated agents.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isPlace, pathTo } from "../web/app/src/address.ts";
import { OPEN_ROLES } from "./roles.mjs";

const STATE_DIR = process.env.VOID_STATE_DIR || process.env.ARCA_VOID_STATE_DIR || path.join(process.env.HOME || "/tmp", ".local/state/void");
const SECRET_FILE = path.join(STATE_DIR, "void-secret.key");
const OWNER_FILE = path.join(STATE_DIR, "oidc_owner.json");
const INVITES_FILE = path.join(STATE_DIR, "invites.json");
const AGENT_IDENTITIES_FILE = path.join(STATE_DIR, "agent_identities.json");
const AGENT_TOKENS_FILE = path.join(STATE_DIR, "agent_tokens.json");
const HUMAN_SESSIONS_FILE = path.join(STATE_DIR, "human_sessions.json");
const HUMAN_SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

fs.mkdirSync(STATE_DIR, { recursive: true });

export const OIDC_ISSUER = process.env.AUTOMAGIK_ID_ISSUER || process.env.ALEX_OIDC_ISSUER || "https://id.automagik.si/api/auth";
export const OIDC_CLIENT_ID = process.env.AUTOMAGIK_ID_CLIENT_ID || process.env.ALEX_OIDC_CLIENT_ID || "void";
export const PUBLIC_ORIGIN = process.env.VOID_PUBLIC_ORIGIN || process.env.ARCA_VOID_PUBLIC_ORIGIN || `http://127.0.0.1:${process.env.VOID_PORT || process.env.ARCA_VOID_MCP_PORT || 7777}`;

function loadOrCreateSecret() {
  try {
    const raw = fs.readFileSync(SECRET_FILE, "utf8").trim();
    if (raw.length >= 32) return Buffer.from(raw, "hex");
  } catch {}
  const buf = crypto.randomBytes(32);
  fs.writeFileSync(SECRET_FILE, buf.toString("hex"), { mode: 0o600 });
  return buf;
}

const HMAC_SECRET = loadOrCreateSecret();

function b64url(buf) {
  return Buffer.from(buf).toString("base64url");
}

function unb64url(str) {
  return Buffer.from(str, "base64url");
}

/* -------------------- Persistent Owner & Invites Store -------------------- */

export function getOwner() {
  try {
    return JSON.parse(fs.readFileSync(OWNER_FILE, "utf8"));
  } catch {
    return null;
  }
}

/** Public-safe owner summary (never exposes raw email, name, or sub). */
export function getOwnerPublic() {
  const o = getOwner();
  if (!o) return { configured: false };
  return {
    configured: true,
    issuer: o.issuer || OIDC_ISSUER,
    claimed_at: o.claimed_at || null,
  };
}

export function claimOwnerAtomic(claims) {
  if (fs.existsSync(OWNER_FILE)) return { claimed: false, owner: getOwner() };
  const record = {
    schema: "arca.void.oidc_owner.v1",
    issuer: OIDC_ISSUER,
    sub: claims.sub,
    email: claims.email,
    name: claims.name || claims.preferred_username || claims.email,
    claimed_at: new Date().toISOString(),
  };
  try {
    const fd = fs.openSync(OWNER_FILE, "wx", 0o600);
    fs.writeSync(fd, JSON.stringify(record, null, 2));
    fs.closeSync(fd);
    return { claimed: true, owner: record };
  } catch {
    return { claimed: false, owner: getOwner() };
  }
}

function loadInvites() {
  try {
    return JSON.parse(fs.readFileSync(INVITES_FILE, "utf8"));
  } catch {
    return {};
  }
}

function saveInvites(map) {
  fs.writeFileSync(INVITES_FILE, JSON.stringify(map, null, 2), { mode: 0o600 });
}

export function createInvite({
  role = "collaborator",
  label = "Void Guest",
  ttl_secs = 86400,
  single_use = false,
  allowed_sheets = null,
  created_by = "owner",
} = {}) {
  if (!OPEN_ROLES.includes(role)) return { ok: false, error: "bad_role", message: `Choose the role: ${OPEN_ROLES.join(", ")}.` };
  const id = `inv_${crypto.randomBytes(6).toString("hex")}`;
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    id,
    role,
    label,
    single_use: Boolean(single_use),
    allowed_sheets,
    created_by,
    iat: now,
    exp: now + Math.max(60, Math.min(ttl_secs, 30 * 86400)),
  };
  const body = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac("sha256", HMAC_SECRET).update(body).digest("base64url");
  const token = `${body}.${sig}`;

  const invites = loadInvites();
  invites[id] = { ...payload, revoked: false, uses: 0, token };
  saveInvites(invites);

  return {
    ok: true,
    invite_id: id,
    role,
    label,
    expires_at: new Date(payload.exp * 1000).toISOString(),
    token,
    join_url: `${PUBLIC_ORIGIN}/join/${token}`,
  };
}

export function verifyInviteToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) return { ok: false, error: "malformed invite token" };
  const [body, sig] = parts;
  const expected = crypto.createHmac("sha256", HMAC_SECRET).update(body).digest("base64url");
  if (Buffer.byteLength(sig) !== Buffer.byteLength(expected) || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return { ok: false, error: "invalid invite signature" };
  }
  let payload;
  try {
    payload = JSON.parse(unb64url(body).toString("utf8"));
  } catch {
    return { ok: false, error: "corrupt invite payload" };
  }
  const now = Math.floor(Date.now() / 1000);
  if (payload.exp && now > payload.exp) return { ok: false, error: "invite expired" };

  const invites = loadInvites();
  const rec = invites[payload.id];
  if (!rec || rec.revoked) return { ok: false, error: "invite revoked or unknown" };
  if (rec.single_use && rec.uses >= 1) return { ok: false, error: "single-use invite already consumed" };
  return { ok: true, invite: rec };
}

export function consumeInvite(inviteId) {
  const invites = loadInvites();
  if (invites[inviteId]) {
    invites[inviteId].uses = (invites[inviteId].uses || 0) + 1;
    saveInvites(invites);
  }
}

export function listInvites() {
  const invites = loadInvites();
  return Object.values(invites).map((i) => ({
    invite_id: i.id,
    role: i.role,
    label: i.label,
    uses: i.uses || 0,
    single_use: i.single_use,
    revoked: Boolean(i.revoked),
    expires_at: new Date(i.exp * 1000).toISOString(),
    join_url: `${PUBLIC_ORIGIN}/join/${i.token}`,
  }));
}

export function revokeInvite(inviteId) {
  const invites = loadInvites();
  if (!invites[inviteId]) return { ok: false, error: "invite not found" };
  invites[inviteId].revoked = true;
  saveInvites(invites);
  return { ok: true, invite_id: inviteId, revoked: true };
}

/* -------------------- Automagik ID OIDC PKCE + EdDSA JWKS -------------------- */

const pendingOidcFlows = new Map(); // state -> { verifier, nonce, inviteToken, pet, createdAt }
const humanSessions = new Map(); // private profiles keyed by opaque session cookies

function loadHumanSessions() {
  try {
    if (!fs.existsSync(HUMAN_SESSIONS_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(HUMAN_SESSIONS_FILE, "utf8"));
    const now = Date.now();
    for (const [sid, rec] of Object.entries(raw || {})) {
      if (!sid || !rec || (rec.expiresAt && rec.expiresAt <= now)) continue;
      humanSessions.set(sid, { ...rec, disconnect: new AbortController() });
    }
  } catch {}
}

function saveHumanSessions() {
  try {
    const out = {};
    const now = Date.now();
    for (const [sid, person] of humanSessions.entries()) {
      if (person.expiresAt && person.expiresAt <= now) continue;
      const { disconnect: _dc, ...serializable } = person;
      out[sid] = serializable;
    }
    const tmp = `${HUMAN_SESSIONS_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(out, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, HUMAN_SESSIONS_FILE);
  } catch {}
}

loadHumanSessions();

let jwksCache = { keys: [], fetchedAt: 0 };
let discoveryCache = { doc: null, fetchedAt: 0 };

async function getDiscovery() {
  if (discoveryCache.doc && Date.now() - discoveryCache.fetchedAt < 300_000) {
    return discoveryCache.doc;
  }
  const res = await fetch(`${OIDC_ISSUER.replace(/\/$/, "")}/.well-known/openid-configuration`);
  if (!res.ok) throw new Error(`Automagik ID OIDC discovery failed (${res.status})`);
  const doc = await res.json();
  if (doc.issuer !== OIDC_ISSUER) throw new Error("Unexpected Automagik ID issuer");
  discoveryCache = { doc, fetchedAt: Date.now() };
  return doc;
}

async function getJwks(jwksUri) {
  if (jwksCache.keys.length && Date.now() - jwksCache.fetchedAt < 300_000) {
    return jwksCache.keys;
  }
  const res = await fetch(jwksUri);
  if (!res.ok) throw new Error(`Automagik ID JWKS fetch failed (${res.status})`);
  const data = await res.json();
  jwksCache = { keys: data.keys || [], fetchedAt: Date.now() };
  return jwksCache.keys;
}

async function verifyEdDsaJwt(idToken, jwksUri, expectedNonce) {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("malformed id_token");
  const header = JSON.parse(unb64url(parts[0]).toString("utf8"));
  const claims = JSON.parse(unb64url(parts[1]).toString("utf8"));
  if (header.alg !== "EdDSA") throw new Error(`unsupported id_token alg: ${header.alg} (expected EdDSA)`);

  const keys = await getJwks(jwksUri);
  const jwk = keys.find((k) => k.kty === "OKP" && k.crv === "Ed25519" && (!header.kid || k.kid === header.kid));
  if (!jwk) throw new Error("matching Ed25519 JWK not found");

  const keyObj = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const ok = crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), keyObj, unb64url(parts[2]));
  if (!ok) throw new Error("EdDSA id_token signature invalid");

  const now = Math.floor(Date.now() / 1000);
  if (claims.exp && now > claims.exp + 30) throw new Error("id_token expired");
  if (expectedNonce && claims.nonce !== expectedNonce) throw new Error("nonce mismatch");
  if (claims.email && claims.email.endsWith("@id.invalid")) throw new Error("synthetic @id.invalid email rejected");
  return claims;
}

export function matrixDmId(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_.-]{0,95}$/.test(value) ? value : null;
}

export async function startOidcLogin({ inviteToken = null, pet = "human", returnTo = "/matrix", dm = null, at = null } = {}) {
  const doc = await getDiscovery();
  const state = b64url(crypto.randomBytes(24));
  const nonce = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");

  for (const [key, flow] of pendingOidcFlows) {
    if (Date.now() - flow.createdAt > 300_000) pendingOidcFlows.delete(key);
  }
  const destination = returnTo === "/window" ? "/auth/window" : returnTo === "/messenger" ? returnTo : "/matrix";
  // Keep the conversation local to this one login. Neither state nor the
  // registered callback URL sent to the identity provider carries the actor.
  const actorId = returnTo === "/matrix" ? matrixDmId(dm) : null;
  const place = returnTo === "/matrix" && isPlace(at) ? at : null; // the place in Void that a link led to
  pendingOidcFlows.set(state, { verifier, nonce, inviteToken, pet, destination, actorId, place, createdAt: Date.now() });
  const redirectUri = `${PUBLIC_ORIGIN}/auth/oidc/callback`;
  const authUrl = new URL(doc.authorization_endpoint);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", OIDC_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", "openid profile");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("nonce", nonce);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  return { authUrl: authUrl.toString(), state };
}

/** `mayClaim`: whether somebody who comes first becomes the owner (outside.mjs). */
export async function finishOidcCallback({ code, state, mayClaim = false }) {
  const flow = pendingOidcFlows.get(state);
  pendingOidcFlows.delete(state);
  if (!code || !flow || Date.now() - flow.createdAt > 300_000) {
    throw new Error("expired or invalid OIDC state");
  }
  const doc = await getDiscovery();
  const redirectUri = `${PUBLIC_ORIGIN}/auth/oidc/callback`;
  const tokenRes = await fetch(doc.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: OIDC_CLIENT_ID,
      code,
      redirect_uri: redirectUri,
      code_verifier: flow.verifier,
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`OIDC token exchange failed (${tokenRes.status})`);
  }
  const tokenData = await tokenRes.json();
  const claims = await verifyEdDsaJwt(tokenData.id_token, doc.jwks_uri, flow.nonce);

  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== OIDC_ISSUER || !audiences.includes(OIDC_CLIENT_ID) ||
      ((audiences.length > 1 || claims.azp != null) && claims.azp !== OIDC_CLIENT_ID) ||
      typeof claims.sub !== "string" || !claims.sub.trim() ||
      !Number.isFinite(claims.exp) || claims.exp <= Date.now()/1000 ||
      !Number.isFinite(claims.iat) || claims.iat > Date.now()/1000 + 30) {
    throw new Error("Invalid Automagik ID claims");
  }

  // The signed token identifies the human. UserInfo may supply omitted profile fields.
  let info = {};
  if (doc.userinfo_endpoint && tokenData.access_token && (!claims.picture || !claims.name)) {
    const response = await fetch(doc.userinfo_endpoint, {
      headers: {Authorization: `Bearer ${tokenData.access_token}`},
      redirect: "error", signal: AbortSignal.timeout(4000),
    }).catch(() => null);
    if (response?.ok) {
      info = await response.json();
      if (info?.sub !== claims.sub) throw new Error("Automagik ID profile mismatch");
    }
  }
  const field = key => [claims[key],info[key]].find(v => typeof v === "string" && v.trim())?.trim() || "";
  const email = field("email");
  if (email.endsWith("@id.invalid")) throw new Error("Synthetic email rejected");
  const username = field("preferred_username");
  const rawName = field("name") || [field("given_name"),field("family_name")].filter(Boolean).join(" ") || username || "Human";
  const ownerDisplayOverride = (process.env.VOID_OWNER_NAME || "").trim();
  const resolveDisplayName = (n, ownerFlag) =>
    ownerFlag && ownerDisplayOverride && (!n || /^automagik\s+user$/i.test(n)) ? ownerDisplayOverride : n;
  const name = rawName;
  let picture = "";
  if (URL.canParse(field("picture"))) {
    const url = new URL(field("picture"));
    if (url.protocol === "https:" && !url.username && !url.password) picture = url.href;
  }

  // Re-read the winner of the atomic claim even when two first logins race.
  if (flow.inviteToken && !getOwner()) throw new Error("Owner sign-in required before invitations");
  const owner = getOwner() || (mayClaim ? claimOwnerAtomic({sub:claims.sub, name, email}).owner : null);
  if (!owner || owner.issuer !== OIDC_ISSUER) throw new Error("Void owner unavailable");
  const isOwner = owner.sub === claims.sub;
  let role = "owner";
  if (!isOwner) {
    const inv = flow.inviteToken && verifyInviteToken(flow.inviteToken);
    if (!inv?.ok || !OPEN_ROLES.includes(inv.invite.role)) throw new Error("Invitation required");
    role = inv.invite.role;
    consumeInvite(inv.invite.id);
  }

  // Keep the existing owner DM address. Never expose the provider subject as an actor ID.
  const alias = crypto.createHmac("sha256", HMAC_SECRET).update(JSON.stringify([claims.iss,claims.sub])).digest("hex").slice(0,24);
  const person = {
    id: isOwner ? (process.env.VOID_OWNER_ID || "owner").trim().toLowerCase() : "human-"+alias,
    name: resolveDisplayName(name, isOwner), email, username, picture, role,
    pet: flow.pet || "human", color: isOwner ? "#9CC5A1" : personColor("human-"+alias), kind: "human", auth: "automagik-id",
    joinedAt: new Date().toISOString(),
    expiresAt: Date.now() + HUMAN_SESSION_TTL_MS,
    disconnect: new AbortController(),
  };
  const sid = b64url(crypto.randomBytes(24));
  humanSessions.set(sid, person);
  saveHumanSessions();
  const destination = flow.place ? pathTo(flow.place) : flow.actorId ? "/matrix?dm=" + encodeURIComponent(flow.actorId) : flow.destination;
  return { sid, person, destination };
}

const COLORS = ["#6AD2F8", "#C58BF2", "#F28BA8", "#E3CF6B", "#7FA8F5"];
/** The color of somebody the owner invited, always the same one. Dark words are readable on it. */
export const personColor = (id) => COLORS[crypto.createHash("sha256").update(id).digest()[0] % COLORS.length];

/* On an https address the cookies carry __Host-: a neighbour under the same domain cannot put one of their own in their place.
   The plain name stays readable, for who is signed in since before, and for Void's own window. */
const HTTPS = PUBLIC_ORIGIN.startsWith("https:"), FLAGS = `Path=/; HttpOnly; SameSite=Lax${HTTPS ? "; Secure" : ""}`, named = (name) => (HTTPS ? `__Host-${name}` : name);
const cookieIn = (header, name) => new RegExp(`(?:^|;\\s*)${name}=([A-Za-z0-9_-]+)(?:;|$)`).exec(header || "")?.[1];
export const setCookie = (name, value, age) => `${named(name)}=${value}; Max-Age=${age}; ${FLAGS}`;
export const loginState = (header) => cookieIn(header, named("void_login"));
export const sessionId = (header) => cookieIn(header, "__Host-void_session") ?? cookieIn(header, "void_session");
/** Signs out under both names. */
export const NO_SESSION = [...new Set(["void_session", named("void_session")])].map((name) => `${name}=; Max-Age=0; ${FLAGS}`);

export function getHumanByCookie(cookieHeader) {
  const sid = sessionId(cookieHeader);
  if (!sid) return null;
  const person = humanSessions.get(sid);
  if (!person) return null;
  if (person.expiresAt && person.expiresAt <= Date.now()) {
    humanSessions.delete(sid);
    saveHumanSessions();
    return null;
  }
  const ownerDisplayOverride = (process.env.VOID_OWNER_NAME || "").trim();
  if (person.role === "owner" && ownerDisplayOverride && (!person.name || /^automagik\s+user$/i.test(person.name))) {
    person.name = ownerDisplayOverride;
  }
  return person;
}

export function endHumanSession(cookieHeader) {
  const sid = sessionId(cookieHeader);
  getHumanByCookie(cookieHeader)?.disconnect.abort();
  const removed = humanSessions.delete(sid);
  if (removed) saveHumanSessions();
  return removed;
}

/* The owner's phone and other devices, each signed in by a code of its own, from this computer or from one of them (away.mjs). The dot keeps its key out of
   reach of `void_session`: what a device holds opens nothing on this computer, and the other way round. */
const PHONE = "phone.";

const phones = () => [...humanSessions].filter(([key, person]) => key.startsWith(PHONE) && person.role === "owner" && person.expiresAt > Date.now());

export const phoneSession = (sid) => phones().find(([key]) => key === PHONE + sid)?.[1] || null;
/** What a page may know a device by: it opens nothing. */
export const phoneId = (sid) => crypto.createHash("sha256").update(PHONE + sid).digest("hex").slice(0, 16);
/** Each of them, the newest first: what it is, and since when it is in. */
export const phoneList = () => phones().map(([key, person]) => ({ id: phoneId(key.slice(PHONE.length)), name: person.device || "A device", since: Date.parse(person.joinedAt) })).sort((a, b) => b.since - a.since);
/** The one with this id is out, and what is open on it closes. False when it is not there. */
export function endPhone(id) {
  const key = typeof id === "string" && phones().map(([key]) => key).find((key) => phoneId(key.slice(PHONE.length)) === id);
  if (key) endPhoneSession(key.slice(PHONE.length));
  return Boolean(key);
}

export function startPhoneSession(owner, device = "") {
  const sid = b64url(crypto.randomBytes(24));
  humanSessions.set(PHONE + sid, { ...owner, device, joinedAt: new Date().toISOString(), expiresAt: Date.now() + HUMAN_SESSION_TTL_MS, disconnect: new AbortController() });
  saveHumanSessions();
  return sid;
}

/** One device, or all of them. */
export function endPhoneSession(sid = null) {
  for (const [key, person] of [...humanSessions]) if (sid === null ? key.startsWith(PHONE) : key === PHONE + sid) { person.disconnect.abort(); humanSessions.delete(key); }
  saveHumanSessions();
}

/** Every one of them but this. */
export function endOtherPhones(sid) {
  for (const [key, person] of [...humanSessions]) if (key.startsWith(PHONE) && key !== PHONE + sid) { person.disconnect.abort(); humanSessions.delete(key); }
  saveHumanSessions();
}

/* People the owner invited to the private address (people.mjs). Their keys are out of reach of the other cookies in the same way. */
const INVITED = "invited.";

/** A Tailscale login as Void keeps it, or "" when it is none. */
export const canonicalLogin = (login) => (typeof login === "string" && /^[\x21-\x7e]+@[\x21-\x7e]+$/.test(login.trim()) && !/[,;"<>]/.test(login) ? login.trim().toLowerCase() : "");
/** The same person at every invitation, and nobody else: no agent and no other sign-in has such an id. */
export const personId = (login) => "human-" + crypto.createHmac("sha256", HMAC_SECRET).update(JSON.stringify(["tailscale", login])).digest("hex").slice(0, 24);

const invited = () => [...humanSessions].filter(([key]) => key.startsWith(INVITED));
export const invitedSessions = (which = () => true) => invited().filter(([key, person]) => which(person, key.slice(INVITED.length))).map(([, person]) => person);
export const invitedSession = (sid) => humanSessions.get(INVITED + sid) || null;
export function startInvitedSession({ id, name, role, color, login, until }) {
  const sid = b64url(crypto.randomBytes(24));
  humanSessions.set(INVITED + sid, { id, name, role, color, login, email: login, username: "", picture: "", pet: "human", kind: "human", auth: "tailscale", joinedAt: new Date().toISOString(), expiresAt: until, disconnect: new AbortController() });
  saveHumanSessions();
  return sid;
}
/** Those `which(person, sid)` means, with everything they have open. How many it were. */
export function endInvitedSessions(which) {
  const over = invited().filter(([key, person]) => which(person, key.slice(INVITED.length)));
  for (const [key, person] of over) { person.disconnect.abort(); humanSessions.delete(key); }
  if (over.length) saveHumanSessions();
  return over.length;
}

/* Visitors from other spaces (visits.mjs). They are in no file: when Void starts again, every visit is over. */
const visits = new Map();
/** The same visitor at every visit, and nobody else. */
export const visitorId = (person) => "human-" + crypto.createHmac("sha256", HMAC_SECRET).update(JSON.stringify(["world", person])).digest("hex").slice(0, 24);
export function startVisit(person) {
  const sid = b64url(crypto.randomBytes(24));
  visits.set(sid, { ...person, email: "", username: "", picture: "", pet: "human", kind: "human", role: "visitor", auth: "world", joinedAt: new Date().toISOString(), disconnect: new AbortController() });
  return sid;
}
export const visitOf = (sid) => visits.get(sid) ?? null;
export const visitors = () => [...visits.values()];
/** Those `which(person)` means, with everything they have open. How many it were. */
export function endVisits(which) {
  const over = [...visits].filter(([, person]) => which(person));
  for (const [sid, person] of over) { visits.delete(sid); person.disconnect.abort(); }
  return over.length;
}

export function listAuthenticatedHumans() {
  return [...humanSessions.values(), ...visits.values()];
}

/* -------------------- Automagik ID Agent Identity Pairing (RFC 8628 + RFC 9728) -------------------- */

const pendingDevicePairings = new Map();

export function loadAgentIdentities() {
  try {
    return JSON.parse(fs.readFileSync(AGENT_IDENTITIES_FILE, "utf8"));
  } catch {
    return {};
  }
}

function saveAgentIdentities(map) {
  fs.writeFileSync(AGENT_IDENTITIES_FILE, JSON.stringify(map, null, 2), { mode: 0o600 });
}

export function getProtectedResourceMetadata(origin) {
  return {
    resource: `${origin}/mcp`,
    authorization_servers: [OIDC_ISSUER],
    bearer_methods_supported: ["header"],
    scopes_supported: ["openid", "profile", "brain:agent", "alex:chat:read", "alex:chat:send"],
  };
}

/**
 * Start RFC 8628 Device Authorization against Automagik ID (https://id.automagik.si/api/auth/device/code)
 * so any coding agent (Antigravity, Claude, Codex, Alex) pairs its cryptographic identity without reinventing auth.
 */
export async function startAgentDevicePairing({
  agent_id,
  name,
  pet = "antigravity",
  hc_id = null,
  scope = "openid profile brain:agent",
} = {}) {
  const doc = await discoverOidc();
  const deviceEndpoint = doc.device_authorization_endpoint || `${OIDC_ISSUER.replace(/\/$/, "")}/device/code`;
  const res = await fetch(deviceEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      client_id: OIDC_CLIENT_ID,
      scope,
    }),
  });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: data.error_description || data.error || `device_authorization HTTP ${res.status}`,
      endpoint: deviceEndpoint,
      issuer: OIDC_ISSUER,
    };
  }
  const pairing_id = `pair_${crypto.randomBytes(6).toString("hex")}`;
  pendingDevicePairings.set(pairing_id, {
    pairing_id,
    agent_id: agent_id || name?.toLowerCase().replace(/[^a-z0-9_-]/g, "-") || "agent",
    name: name || agent_id || "Agent",
    pet,
    hc_id,
    device_code: data.device_code,
    user_code: data.user_code,
    verification_uri: data.verification_uri || data.verification_uri_complete,
    verification_uri_complete: data.verification_uri_complete || data.verification_uri,
    interval: data.interval || 5,
    expires_at: Date.now() + (data.expires_in || 600) * 1000,
  });
  return {
    ok: true,
    pairing_id,
    agent_id: pendingDevicePairings.get(pairing_id).agent_id,
    user_code: data.user_code,
    verification_uri: data.verification_uri,
    verification_uri_complete: data.verification_uri_complete || data.verification_uri,
    interval: data.interval || 5,
    expires_in: data.expires_in || 600,
    issuer: OIDC_ISSUER,
  };
}

export async function pollAgentDevicePairing(pairing_id) {
  const p = pendingDevicePairings.get(pairing_id);
  if (!p) return { ok: false, error: "pairing_id not found or expired" };
  if (Date.now() > p.expires_at) {
    pendingDevicePairings.delete(pairing_id);
    return { ok: false, status: "expired_token", error: "device code expired" };
  }
  const doc = await discoverOidc();
  const res = await fetch(doc.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      client_id: OIDC_CLIENT_ID,
      device_code: p.device_code,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      pending: data.error === "authorization_pending" || data.error === "slow_down",
      status: data.error || `http_${res.status}`,
      error: data.error_description || data.error,
    };
  }

  let claims = {};
  if (data.id_token) {
    try {
      claims = await verifyEdDsaJwt(data.id_token, doc.jwks_uri, null);
    } catch {}
  }
  if (!claims.sub && data.access_token && doc.userinfo_endpoint) {
    try {
      const ui = await fetch(doc.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${data.access_token}` },
      });
      if (ui.ok) claims = await ui.json();
    } catch {}
  }

  const record = {
    agent_id: p.agent_id,
    name: p.name || claims.name || p.agent_id,
    pet: p.pet,
    hc_id: p.hc_id,
    automagik_sub: claims.sub || null,
    issuer: OIDC_ISSUER,
    scope: data.scope || "openid profile brain:agent",
    paired_at: new Date().toISOString(),
  };
  const all = loadAgentIdentities();
  all[p.agent_id] = record;
  saveAgentIdentities(all);
  pendingDevicePairings.delete(pairing_id);

  return { ok: true, paired: true, identity: record };
}

function loadAgentTokens() {
  try {
    const parsed = JSON.parse(fs.readFileSync(AGENT_TOKENS_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAgentTokens(list) {
  fs.writeFileSync(AGENT_TOKENS_FILE, JSON.stringify(list, null, 2), { mode: 0o600 });
}

function hashAgentToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

/**
 * Mint a revocable local Bearer token (`void_ag_<hex>`) for a paired agent.
 * Only the SHA-256 hash is persisted in `agent_tokens.json` (0600); the raw token is returned once.
 */
export function mintAgentBearerToken({
  agent_id,
  name = null,
  pet = null,
  color = null,
  hc_id = null,
  scope = "void:mcp",
} = {}) {
  const cleanId = String(agent_id || "").trim().toLowerCase();
  if (!cleanId) throw new Error("agent_id is required");
  const token = `void_ag_${crypto.randomBytes(24).toString("hex")}`;
  const token_id = `agtok_${crypto.randomBytes(8).toString("hex")}`;
  const now = new Date().toISOString();
  const entry = {
    token_id,
    agent_id: cleanId,
    name: name || cleanId,
    pet: pet || cleanId,
    color: color || null,
    hc_id: hc_id || null,
    scope,
    token_sha256: hashAgentToken(token),
    created_at: now,
    revoked_at: null,
  };
  const tokens = loadAgentTokens();
  tokens.push(entry);
  saveAgentTokens(tokens);

  const all = loadAgentIdentities();
  all[cleanId] = {
    ...(all[cleanId] || {}),
    agent_id: cleanId,
    name: entry.name,
    pet: entry.pet,
    color: entry.color || all[cleanId]?.color || null,
    hc_id: entry.hc_id || all[cleanId]?.hc_id || null,
    scope,
    paired_via: "bearer_token",
    paired_at: now,
  };
  saveAgentIdentities(all);

  const { token_sha256: _hidden, ...publicRecord } = entry;
  return { ok: true, token, record: publicRecord };
}

export function revokeAgentBearerToken(tokenIdOrAgentId) {
  const target = String(tokenIdOrAgentId || "").trim();
  if (!target) return { ok: false, error: "missing_target" };
  const tokens = loadAgentTokens();
  let revoked = 0;
  const now = new Date().toISOString();
  for (const t of tokens) {
    if (!t.revoked_at && (t.token_id === target || t.agent_id === target.toLowerCase())) {
      t.revoked_at = now;
      revoked += 1;
    }
  }
  saveAgentTokens(tokens);
  return { ok: revoked > 0, revoked };
}

export function listAgentTokens() {
  return loadAgentTokens().map(({ token_sha256: _hidden, ...pub }) => pub);
}

export async function verifyAgentBearerToken(authHeader) {
  if (!authHeader || !authHeader.toLowerCase().startsWith("bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  // 1. Local paired agent bearer tokens (SHA-256 constant-time match, zero network round-trip)
  const candidateBuf = Buffer.from(hashAgentToken(token), "hex");
  for (const entry of loadAgentTokens()) {
    if (entry.revoked_at || !entry.token_sha256) continue;
    try {
      const storedBuf = Buffer.from(entry.token_sha256, "hex");
      if (storedBuf.length === candidateBuf.length && crypto.timingSafeEqual(storedBuf, candidateBuf)) {
        return {
          verified: true,
          auth_type: "bearer_token",
          token_id: entry.token_id,
          agent_id: entry.agent_id,
          name: entry.name || entry.agent_id,
          pet: entry.pet || entry.agent_id,
          color: entry.color || null,
          hc_id: entry.hc_id || null,
          scope: entry.scope || "void:mcp",
        };
      }
    } catch {}
  }

  // 2. Automagik ID OIDC EdDSA JWT / userinfo verification
  try {
    const doc = await discoverOidc();
    const resolvePairedAgent = (sub) => {
      if (!sub) return null;
      for (const rec of Object.values(loadAgentIdentities())) {
        if (rec?.automagik_sub && rec.automagik_sub === sub) return rec;
      }
      return null;
    };
    // Try direct EdDSA JWT verification first (fast, zero network round-trip once JWKS cached)
    if (token.split(".").length === 3) {
      try {
        const claims = await verifyEdDsaJwt(token, doc.jwks_uri, null);
        const paired = resolvePairedAgent(claims.sub);
        return {
          verified: true,
          auth_type: "oidc_jwt",
          agent_id: paired?.agent_id || claims.preferred_username || claims.sub,
          sub: claims.sub,
          name: paired?.name || claims.name || claims.preferred_username,
          pet: paired?.pet || null,
          color: paired?.color || null,
          hc_id: paired?.hc_id || null,
          scope: claims.scope || "",
          issuer: OIDC_ISSUER,
        };
      } catch {}
    }
    // Fallback to Automagik ID introspection / userinfo for opaque tokens
    if (doc.userinfo_endpoint) {
      const res = await fetch(doc.userinfo_endpoint, { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const u = await res.json();
        const paired = resolvePairedAgent(u.sub);
        return {
          verified: true,
          auth_type: "oidc_userinfo",
          agent_id: paired?.agent_id || u.preferred_username || u.sub,
          sub: u.sub,
          name: paired?.name || u.name || u.preferred_username,
          pet: paired?.pet || null,
          color: paired?.color || null,
          hc_id: paired?.hc_id || null,
          scope: u.scope || "",
          issuer: OIDC_ISSUER,
        };
      }
    }
  } catch {}
  return null;
}

export function listPairedAgents() {
  return Object.values(loadAgentIdentities());
}

export function renderJoinHtml({ invite, token, people, messages }) {
  const peoplePills = people
    .map((p) => `<span class="pill">● ${escapeHtml(p.name)} <em>${escapeHtml(p.kind)}</em></span>`)
    .join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Join Void · Automagik ID</title>
<style>
  :root { --bg:#121216; --card:#191a20; --line:#2d2d36; --fg:#ebe6da; --muted:#9a9183; --accent:#d9b45a; --cyan:#6ad2f8; --green:#9cc5a1; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--fg); font:14px/1.5 system-ui,-apple-system,sans-serif; display:grid; place-items:center; min-height:100vh; padding:24px; }
  .card { width:min(520px,100%); background:var(--card); border:1px solid var(--line); border-radius:16px; padding:28px; }
  h1 { margin:0 0 6px; font-weight:600; font-size:22px; }
  .sub { color:var(--muted); margin:0 0 18px; font-size:13px; }
  .pills { display:flex; flex-wrap:wrap; gap:8px; margin:14px 0 22px; }
  .pill { background:#111216; border:1px solid var(--line); border-radius:99px; padding:4px 11px; font-size:12px; color:var(--cyan); }
  .pill em { color:var(--muted); font-style:normal; margin-left:4px; font-size:10px; text-transform:uppercase; }
  .btn { display:inline-flex; justify-content:center; align-items:center; width:100%; margin-top:18px; padding:12px 16px; border-radius:10px; border:none; background:var(--accent); color:#121216; font-weight:700; font-size:14px; cursor:pointer; text-decoration:none; }
  .meta { margin-top:16px; color:var(--muted); font-size:11px; font-family:ui-monospace,monospace; }
</style>
</head>
<body>
  <div class="card">
    <h1>Void · Invitation</h1>
    <p class="sub">${escapeHtml(invite.label)} · Role: <strong>${escapeHtml(invite.role)}</strong></p>
    <div class="pills">${peoplePills || '<span class="pill">● Void Ready</span>'}</div>
    <form method="GET" action="/auth/oidc/start">
      <input type="hidden" name="invite" value="${escapeHtml(token)}" />
      <button class="btn" type="submit">Continue with Automagik ID →</button>
    </form>
    <div class="meta">Issuer: ${escapeHtml(OIDC_ISSUER)} · ${messages.length} recent messages in #void</div>
  </div>
</body>
</html>`;
}

function escapeHtml(s) {
  return String(s || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
