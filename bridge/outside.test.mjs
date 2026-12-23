/**
 * A space with an address out there: what a caller through the proxy gets, who may claim it, and what a neighbour's page can
 * do with the owner's sign-in. A real bridge, with the headers `tailscale serve` writes, and a made-up sign-in service.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-outside-")), HOST = "ada.tail.ts.net", AT = `https://${HOST}`, ADA = "ada@example.org";
const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });

// ---- The sign-in service: whoever `as` names has signed in ----
const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519"), encode = (d) => Buffer.from(JSON.stringify(d)).toString("base64url");
let as = "ada", nonce = "";
const signed = (claims) => { const data = `${encode({ alg: "EdDSA" })}.${encode(claims)}`; return `${data}.${crypto.sign(null, Buffer.from(data), privateKey).toString("base64url")}`; };
const claimsOf = (sub, more) => { const iat = Math.floor(Date.now() / 1000); return { iss: issuer, aud: "void", sub, name: sub, picture: "https://example.org/p.png", iat, exp: iat + 120, ...more }; };
const id = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
  const { pathname } = new URL(req.url);
  if (pathname.endsWith("openid-configuration")) return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
  if (pathname === "/keys") return Response.json({ keys: [publicKey.export({ format: "jwk" })] });
  if (pathname === "/token") return Response.json({ id_token: signed(claimsOf(as, { nonce })), access_token: "x" });
  return new Response("", { status: 404 });
} });
const issuer = id.url.origin;
const kernel = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => Response.json({ ok: true, path: new URL(req.url).pathname }, { headers: { "Void-Guarded": "1" } }) });

const running = [];
async function start(name, more = {}) {
  const state = path.join(dir, name), port = Number(more.VOID_PORT) || (await freePort());
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, "secret"), "s");
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(VOID|ARCA|HC|AUTOMAGIK|ALEX)_/.test(k)));
  const proc = Bun.spawn([process.execPath, path.join(import.meta.dirname, "void-bridge.mjs")], { stdout: "ignore", stderr: process.env.LOUD ? "inherit" : "ignore", env: { ...env, HOME: state, VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(state, "beings"),
    VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: kernel.url.origin, VOID_KERNEL_TOKEN_FILE: path.join(state, "secret"), VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", AUTOMAGIK_ID_ISSUER: issuer, VOID_PUBLIC_ORIGIN: AT, ...more } });
  running.push(proc);
  const send = async (route, headers = {}, method = "GET", body) => {
    const r = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers, redirect: "manual", ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }) });
    const text = await r.text();
    return { status: r.status, text, head: r.headers, cookies: r.headers.getSetCookie() };
  };
  for (const end = Date.now() + 60_000; !(await send("/health").catch(() => null))?.text.includes('"ok":true'); await Bun.sleep(50)) assert.ok(proc.exitCode === null && Date.now() < end, "the bridge did not start");
  /** As the browser of this Tailscale login, through `tailscale serve`. */
  const through = (login, more = {}) => ({ host: HOST, "x-forwarded-proto": "https", "x-forwarded-for": "100.64.0.9", "x-forwarded-host": HOST, ...(login && { "tailscale-user-login": login }), "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", ...more });
  /** The whole sign-in. `back`: the headers it comes back with. */
  async function signIn(person, headers, back = headers) {
    as = person;
    const go = await send("/auth/oidc/start?return_to=matrix", headers);
    if (go.status !== 302 || !go.cookies.length) return go;
    const to = new URL(go.head.get("location"));
    nonce = to.searchParams.get("nonce");
    return send(`/auth/oidc/callback?code=x&state=${to.searchParams.get("state")}`, { ...back, cookie: go.cookies[0].split(";")[0] });
  }
  return { state, send, through, signIn, owner: () => { try { return JSON.parse(fs.readFileSync(path.join(state, "oidc_owner.json"), "utf8")).sub; } catch { return null; } } };
}

try {
  // ---- Nobody has said whose it is: it opens to nobody ----
  const nobodys = await start("nobodys");
  for (const route of ["/", "/matrix", "/signin", "/auth/oidc/start", "/health", "/mcp", "/front", "/matrix/matrix.js"]) {
    const r = await nobodys.send(route, nobodys.through(ADA));
    assert.deepEqual([r.status, /VOID_OWNER_LOGIN/.test(r.text)], [503, true], route);
  }
  assert.equal((await nobodys.signIn("ada", nobodys.through(ADA))).status, 503);
  assert.equal((await nobodys.signIn("ada", { "sec-fetch-mode": "navigate" })).status, 302, "started on this computer it goes to the public address");
  assert.equal(nobodys.owner(), null);
  console.log("1. without a named owner it does not open: ok");

  // ---- Only this login may claim it ----
  const one = await start("ada", { VOID_OWNER_LOGIN: ADA }), mine = one.through(ADA);
  for (const [what, headers] of Object.entries({
    "another login": one.through("eve@example.org"), "no login": one.through(null), "the open internet": one.through(ADA, { "tailscale-funnel-request": "?1" }),
    "another address": one.through(ADA, { host: "eve.tail.ts.net" }), "not over https": one.through(ADA, { "x-forwarded-proto": "http" }), "the header alone": { "tailscale-user-login": ADA }, "two logins": one.through(`${ADA}, eve@example.org`),
  })) {
    assert.equal((await one.signIn("eve", headers)).status, 503, what);
    // Eve starts it as Ada and comes back as herself.
    assert.equal((await one.signIn("eve", mine, headers)).status, 503, `back as ${what}`);
  }
  assert.equal(one.owner(), null);
  const came = await one.signIn("ada", mine);
  assert.deepEqual([came.status, came.head.get("location"), one.owner()], [302, "/matrix", "ada"]);
  assert.match(came.cookies[0], /^__Host-void_session=[\w-]+; Max-Age=\d+; Path=\/; HttpOnly; SameSite=Lax; Secure$/);
  const cookie = came.cookies[0].split(";")[0];
  assert.equal((await one.signIn("eve", one.through("eve@example.org"))).status, 403, "now it is Ada's, and nobody else comes in uninvited");
  assert.equal((await one.signIn("eve", mine)).status, 403, "not on Ada's own device either");
  assert.equal(one.owner(), "ada");
  console.log("2. only the named login claims it, once: ok");

  // ---- Through the proxy nobody is this computer ----
  const call = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, json = { "content-type": "application/json" };
  assert.match((await one.send("/mcp?actor=copilot-claude&role=copilot", json, "POST", call)).text, /void_view/, "the copilot on this computer");
  const guises = { "through the proxy": { ...one.through(null), ...json }, "as the owner's device": { ...mine, ...json }, "with the owner's cookie": { ...mine, ...json, cookie }, "by the public name alone": { host: HOST, ...json },
    "with a loopback name": { ...one.through(null), ...json, host: "127.0.0.1" }, "with one header": { ...json, "x-forwarded-for": "127.0.0.1" }, "with Forwarded": { ...json, forwarded: "for=127.0.0.1" }, "with any token of the sign-in service": { ...one.through(null), ...json, authorization: `Bearer ${signed(claimsOf("eve"))}` } };
  for (const [how, headers] of Object.entries(guises)) {
    const h = Object.fromEntries(Object.entries(headers).filter(([k]) => !k.startsWith("sec-"))); // no browser: a program
    for (const [route, body] of [["/mcp", call], ["/mcp?actor=copilot-claude&role=copilot", call], ["/api/agent/mint-claim", { agent_id: "x" }], ["/api/agent/claim", { code: "x" }], ["/auth/agent/pair", { agent_id: "x" }], ["/auth/agent/pair/poll", {}], ["/api/overseers/join", "code=x"]]) {
      const r = await one.send(route, h, "POST", body);
      assert.deepEqual([r.status, JSON.parse(r.text).error], [404, "only_on_the_computer"], `${how}: ${route}`);
    }
    if (how === "with the owner's cookie") continue;
    for (const [route, method] of [["/api/matrix/world", "GET"], ["/api/matrix/walk", "POST"], ["/api/matrix/say", "POST"], ["/api/things", "GET"], ["/api/hc/terminals", "GET"]]) assert.equal((await one.send(route, h, method, method === "POST" ? { text: "x", sender_id: "owner" } : undefined)).status, 401, `${how}: ${route}`);
  }
  // A name that only looks like this computer's is not.
  for (const host of ["localhost.evil.example", "127.0.0.1.evil.example", "evil.example"]) assert.notEqual((await one.send("/mcp", { ...json, host }, "POST", call)).status, 200, host);
  console.log("3. through the proxy nobody is this computer: ok");

  // ---- A neighbour's page, in the owner's browser: one site to it, so the cookie goes along ----
  const her = { ...mine, cookie, "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" }, page = { ...her, origin: AT, "sec-fetch-site": "same-origin" }, neighbour = { ...her, origin: "https://ben.tail.ts.net", "sec-fetch-site": "same-site" };
  assert.equal((await one.send("/api/matrix/world", page)).status, 200, "her own page");
  assert.equal((await one.send("/api/matrix/say", { ...page, ...json }, "POST", { text: "hello" })).status, 200);
  for (const [what, from] of Object.entries({ "with Origin": neighbour, "a picture or a script": { ...neighbour, origin: undefined, "sec-fetch-mode": "no-cors", "sec-fetch-dest": "script" }, "another website": { ...neighbour, origin: "https://evil.example", "sec-fetch-site": "cross-site" }, "a page of nobody": { ...neighbour, origin: "null", "sec-fetch-site": "cross-site" } })) {
    const h = Object.fromEntries(Object.entries(from).filter(([, v]) => v !== undefined));
    for (const route of ["/api/matrix/world", "/api/things", "/api/doors/", "/api/copilot"]) assert.equal((await one.send(route, h)).status, 403, `${what}: ${route}`);
    for (const route of ["/api/matrix/say", "/api/doors/share", "/api/copilot/message", "/auth/logout"]) if (h.origin) assert.equal((await one.send(route, { ...h, "content-type": "text/plain" }, "POST", { text: "x" })).status, 403, `${what}: ${route}`);
    if (h.origin) assert.equal((await one.send("/ws/hc/t1", { ...h, connection: "upgrade", upgrade: "websocket" })).status, 403, `${what}: a terminal`);
  }
  for (const route of ["/", "/matrix", "/matrix/index.html", "/messenger"]) assert.equal((await one.send(route, { ...mine, cookie })).head.get("x-frame-options"), "SAMEORIGIN", `no neighbour frames ${route}`);
  assert.equal((await one.send("/matrix/dist/face.html", { ...mine, cookie })).head.get("x-frame-options"), null);
  // A cookie a neighbour puts on the whole domain stands behind her own.
  for (const both of [`void_session=evil; ${cookie}`, `${cookie}; void_session=evil`]) assert.equal((await one.send("/api/matrix/world", { ...page, cookie: both })).status, 200);
  const out = await one.send("/auth/logout", page, "POST");
  assert.deepEqual([out.status, out.cookies.length, (await one.send("/api/matrix/world", page)).status], [303, 2, 401]);
  console.log("4. a neighbour's page gets nothing: ok");

  // ---- On a computer without an address out there all is as it was ----
  const at = await freePort(), home = await start("home", { VOID_PORT: String(at), VOID_PUBLIC_ORIGIN: `http://127.0.0.1:${at}` });
  assert.equal((await home.signIn("eve", home.through("eve@example.org", { host: `127.0.0.1:${at}` }))).status, 403, "passed on, nobody claims it");
  assert.equal(home.owner(), null);
  const there = await home.signIn("ada", { "sec-fetch-mode": "navigate" });
  assert.deepEqual([there.status, home.owner(), /^void_session=/.test(there.cookies[0])], [302, "ada", true]);
  console.log("outside: ok");
} finally {
  for (const p of running) p.kill("SIGKILL");
  id.stop(true); kernel.stop(true);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
