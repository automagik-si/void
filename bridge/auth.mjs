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

const STATE_DIR = process.env.VOID_STATE_DIR || process.env.ARCA_VOID_STATE_DIR || path.join(process.env.HOME || "/tmp", ".local/state/void");
const SECRET_FILE = path.join(STATE_DIR, "void-secret.key");
const OWNER_FILE = path.join(STATE_DIR, "oidc_owner.json");
const INVITES_FILE = path.join(STATE_DIR, "invites.json");
const AGENT_IDENTITIES_FILE = path.join(STATE_DIR, "agent_identities.json");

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
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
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
const humanSessions = new Map();    // sid -> { id, sub, name, email, role, pet, color, kind: "human", joinedAt }

let jwksCache = { keys: [], fetchedAt: 0 };
let discoveryCache = { doc: null, fetchedAt: 0 };

async function getDiscovery() {
  if (discoveryCache.doc && Date.now() - discoveryCache.fetchedAt < 300_000) {
    return discoveryCache.doc;
  }
  const res = await fetch(`${OIDC_ISSUER.replace(/\/$/, "")}/.well-known/openid-configuration`);
  if (!res.ok) throw new Error(`Automagik ID OIDC discovery failed (${res.status})`);
  const doc = await res.json();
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

export async function startOidcLogin({ inviteToken = null, pet = "alex" } = {}) {
  const doc = await getDiscovery();
  const state = b64url(crypto.randomBytes(24));
  const nonce = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");

  pendingOidcFlows.set(state, { verifier, nonce, inviteToken, pet, createdAt: Date.now() });
  const redirectUri = `${PUBLIC_ORIGIN}/auth/oidc/callback`;
  const authUrl = new URL(doc.authorization_endpoint);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", OIDC_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", "openid profile email");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("nonce", nonce);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  return { authUrl: authUrl.toString(), state };
}

export async function finishOidcCallback({ code, state }) {
  const flow = pendingOidcFlows.get(state);
  pendingOidcFlows.delete(state);
  if (!flow || Date.now() - flow.createdAt > 300_000) {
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

  let role = "collaborator";
  let owner = getOwner();
  if (!owner) {
    const res = claimOwnerAtomic(claims);
    owner = res.owner;
    if (res.claimed) role = "owner";
  } else if (owner.sub === claims.sub) {
    role = "owner";
  } else if (flow.inviteToken) {
    const inv = verifyInviteToken(flow.inviteToken);
    if (!inv.ok) throw new Error(inv.error);
    role = inv.invite.role;
    consumeInvite(inv.invite.id);
  } else {
    throw new Error("invitation required to join this Void");
  }

  const sid = b64url(crypto.randomBytes(24));
  const person = {
    id: `human-${claims.sub.slice(0, 8)}`,
    sub: claims.sub,
    name: claims.name || claims.preferred_username || claims.email || "Human",
    email: claims.email || "",
    role,
    pet: flow.pet || "alex",
    color: "#9CC5A1",
    kind: "human",
    auth: "automagik-id",
    joinedAt: new Date().toISOString(),
  };
  humanSessions.set(sid, person);
  return { sid, person };
}

export function registerSessionPerson(person) {
  const sid = b64url(crypto.randomBytes(18));
  humanSessions.set(sid, person);
  return sid;
}

export function getHumanByCookie(cookieHeader) {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(/void_session=([^;]+)/);
  if (!match) return null;
  return humanSessions.get(match[1]) || null;
}

export function listAuthenticatedHumans() {
  return Array.from(humanSessions.values());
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

export async function verifyAgentBearerToken(authHeader) {
  if (!authHeader || !authHeader.toLowerCase().startsWith("bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    const doc = await discoverOidc();
    // Try direct EdDSA JWT verification first (fast, zero network round-trip once JWKS cached)
    if (token.split(".").length === 3) {
      try {
        const claims = await verifyEdDsaJwt(token, doc.jwks_uri, null);
        return { verified: true, sub: claims.sub, name: claims.name || claims.preferred_username, scope: claims.scope || "", issuer: OIDC_ISSUER };
      } catch {}
    }
    // Fallback to Automagik ID introspection / userinfo for opaque tokens
    if (doc.userinfo_endpoint) {
      const res = await fetch(doc.userinfo_endpoint, { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const u = await res.json();
        return { verified: true, sub: u.sub, name: u.name || u.preferred_username, scope: u.scope || "", issuer: OIDC_ISSUER };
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
  label { display:block; color:var(--muted); font-size:11px; text-transform:uppercase; letter-spacing:.08em; margin:12px 0 6px; }
  select, input { width:100%; background:#111216; border:1px solid var(--line); color:var(--fg); border-radius:10px; padding:10px 12px; font-size:14px; }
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
      <label for="pet">Choose Your Codex v2 Avatar Pet</label>
      <select id="pet" name="pet">
        <option value="alex">Alex Owl (Library Owl)</option>
        <option value="antigravity">Antigravity Prism</option>
        <option value="claude">Claude Sunburst</option>
        <option value="codex">Codex Hex</option>
      </select>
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
