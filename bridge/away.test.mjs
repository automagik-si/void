/**
 * Void at its private address: only the owner's own devices get in. The real bridge, asked as `tailscale serve` asks it.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-away-")), state = path.join(dir, "state"), bin = path.join(dir, ".local/bin");
const AWAY = "https://void.example.test:7443", HOST = "void.example.test:7443", LOGIN = "ada@example.test", MAC = "100.64.0.77", MAC6 = "fd7a:115c:a1e0::4d:77";
const [owner, guest] = ["owner", "guest"].map((id, i) => ({ sid: `awaytest0000000000000000000000${i}`, id }));
const person = (id) => ({ id, name: id, role: id === "owner" ? "owner" : "collaborator", kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 });
fs.mkdirSync(state, { recursive: true });
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(state, "human_sessions.json"), JSON.stringify(Object.fromEntries([owner, guest].map((p) => [p.sid, person(p.id)]))));
fs.writeFileSync(path.join(bin, "hc"), `#!/bin/sh\ncase $1 in ls) echo '{"terminals":[{"address":"t01","state":"live","name":"shell"}]}' ;; attach) echo "attached $2"; cat ;; *) exit 1 ;; esac\n`, { mode: 0o755 });

const running = [];
const free = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
async function bridge(env) {
  const port = await free(), here = `http://127.0.0.1:${port}`;
  const proc = Bun.spawn([process.execPath, path.join(import.meta.dirname, "void-bridge.mjs")], {
    env: { ...process.env, HOME: dir, PATH: `${bin}:${process.env.PATH}`, VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_PUBLIC_ORIGIN: "",
      VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: "http://127.0.0.1:1", VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", VOID_AWAY_ORIGIN: "", VOID_AWAY_LOGIN: "", VOID_AWAY_DEVICES: "", ...env },
    stdout: "ignore", stderr: "ignore",
  });
  running.push(proc);
  const end = Date.now() + 60_000;
  while (!(await fetch(`${here}/health`).catch(() => null))?.ok) { assert.ok(proc.exitCode === null && Date.now() < end, "the bridge did not start"); await Bun.sleep(50); }
  return { here, proc };
}
async function until(check, what) { for (const end = Date.now() + 5000; !(await check());) { assert.ok(Date.now() < end, what); await Bun.sleep(20); } }

/** What `tailscale serve` adds for a person's device, after it took away what the caller wrote. */
const passed = { host: HOST, "x-forwarded-host": HOST, "x-forwarded-proto": "https", "x-forwarded-for": "100.64.0.9" };
const mine = { ...passed, "tailscale-user-login": LOGIN, "tailscale-user-name": "Ada", "tailscale-headers-info": "https://tailscale.com/s/serve-headers" };
const page = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" };
const opened = { "sec-fetch-site": "none", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
const without = (headers, ...names) => Object.fromEntries(Object.entries(headers).filter(([k]) => !names.includes(k)));
const NO = "This is not open to you.\n";
const ROUTES = ["/", "/matrix", "/signin", "/health", "/auth/phone", "/auth/oidc/start", "/auth/window", "/matrix/matrix.js", "/matrix/dist/face.html", "/ds/fonts.css", "/vendor/xterm/xterm/lib/xterm.js", "/favicon.ico",
  "/matrix/app/icon-192.png", "/matrix/app/manifest.webmanifest", "/matrix/app/worker.js",
  "/mcp", "/api/agent/claim", "/api/matrix/world", "/api/matrix/events", "/ws/hc/t01", "/ws/tab", "/no-such-thing"];

try {
  const { here, proc } = await bridge({ VOID_AWAY_ORIGIN: AWAY, VOID_AWAY_LOGIN: LOGIN, VOID_AWAY_DEVICES: `${MAC}, ${MAC6}` });
  const send = (route, headers = {}, method = "GET", body) => fetch(here + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  const atHome = (p, more) => ({ cookie: `void_session=${p.sid}`, origin: here, ...more });
  const refused = async (who, headers) => {
    for (const route of ROUTES) for (const method of ["GET", "POST", "OPTIONS"]) {
      const r = await send(route, headers, method, method === "POST" ? {} : undefined);
      assert.deepEqual([r.status, await r.text(), r.headers.get("set-cookie")], [403, NO, null], `${who}: ${method} ${route}`);
    }
  };

  // ---- A code, made at the computer ----
  const code = async () => { const r = await (await send("/api/phone", atHome(owner), "POST")).json(); assert.ok(r.link.startsWith(`${AWAY}/add#`), JSON.stringify(r)); return r.link.split("#")[1]; };
  const use = (value, headers = { ...mine, ...page, origin: AWAY }) => send("/add", headers, "POST", { code: value });
  assert.deepEqual(await (await send("/api/phone", atHome(owner))).json(), { ok: true, on: true, signed_in: 0, devices: [] });
  for (const method of ["GET", "POST", "DELETE"]) {
    assert.equal((await send("/api/phone", atHome(guest), method)).status, 403, `a guest: ${method}`);
    assert.equal((await send("/api/phone", {}, method)).status, 401, `nobody: ${method}`);
  }
  assert.equal((await send("/api/phone", atHome(owner, { origin: "https://evil.example" }), "POST")).status, 403, "another website asks for a code");

  const first = await code();
  assert.ok(first.length >= 22);
  assert.equal((await use(first, { ...page, cookie: `void_session=${owner.sid}`, origin: here })).status, 404, "a code used at the computer's own address");
  assert.equal((await use(first, { ...mine, ...page, "tailscale-user-login": "bob@example.test", origin: AWAY })).status, 403, "a code in somebody else's hands");
  assert.equal((await use(first, { ...mine, "sec-fetch-site": "same-site", origin: "https://other.example.test" })).status, 403, "a code sent by a neighbour's page");
  assert.equal((await use(first, { ...mine })).status, 403, "a code sent by no page");
  assert.equal((await use("A".repeat(first.length))).status, 403, "a wrong code");
  const second = await code();
  assert.equal((await use(first)).status, 403, "a new code ends the one before");
  const entered = await use(second), cookie = entered.headers.get("set-cookie");
  assert.equal(entered.status, 200, "the owner's phone");
  assert.equal((await use(second)).status, 403, "the same code again");
  assert.match(cookie, /^__Host-void_phone=[A-Za-z0-9_-]{32}; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  const sid = /=([^;]+)/.exec(cookie)[1], phone = { ...mine, ...page, cookie: `__Host-void_phone=${sid}` }, writes = { ...phone, origin: AWAY };
  const kept = JSON.parse(fs.readFileSync(path.join(state, "human_sessions.json"), "utf8"))[`phone.${sid}`];
  assert.ok(Math.abs(kept.expiresAt - Date.now() - 30 * 86_400_000) < 60_000, "for 30 days");
  assert.equal((await (await send("/api/phone", atHome(owner))).json()).signed_in, 1);

  // ---- A link to a place gives nobody more than the bare address does, and says nothing of whether there is such a place ----
  for (const at of ["question", "card-4k2m9x1q", "https://evil.example"]) {
    const signedOut = { ...mine, ...opened, "sec-fetch-site": "cross-site" }, [bare, led] = await Promise.all(["/matrix", `/matrix?at=${encodeURIComponent(at)}`].map(async (r) => { const got = await send(r, signedOut); return [got.status, got.headers.get("location"), await got.text()]; }));
    assert.deepEqual(led, bare, "a device that is not signed in gets the same page");
    assert.ok(!led[2].includes("evil"), "nothing of the address is written into it");
    const other = await send(`/matrix?at=${encodeURIComponent(at)}`, { ...signedOut, "tailscale-user-login": "bob@example.test" });
    assert.deepEqual([other.status, await other.text()], [403, NO], "somebody else");
    // At the computer's own address it goes along into the sign-in, when it is a place.
    const home = await send(`/matrix?at=${encodeURIComponent(at)}`, opened);
    assert.deepEqual([home.status, home.headers.get("location")], [302, `/auth/oidc/start?return_to=matrix${at.startsWith("https") ? "" : `&at=${at}`}`]);
  }

  // ---- Everybody else gets one refusal, whatever they ask for, also with the phone's own cookie ----
  const stolen = { cookie: phone.cookie, ...page, origin: AWAY };
  await refused("a device without a person", { ...passed, ...stolen });
  // The owner's devices without a person get in by their address alone, exactly as Tailscale writes it.
  for (const from of ["100.64.0.7", "100.64.0.770", "100.64.0.78", `${MAC}, 100.64.0.9`, `100.64.0.9, ${MAC}`, "fd7a:115c:a1e0::4d:78", "fd7a:115c:a1e0::4d:7", "127.0.0.1", ""]) await refused(`a device from ${from || "nowhere"}`, { ...passed, ...stolen, "x-forwarded-for": from });
  for (const from of [MAC, MAC6]) {
    const there = { ...passed, ...stolen, "x-forwarded-for": from };
    await refused("the owner's address, somebody else's login", { ...there, "tailscale-user-login": "bob@example.test" });
    await refused("the owner's address, an empty login", { ...there, "tailscale-user-login": "" });
    await refused("the owner's address from the open internet", { ...there, "tailscale-funnel-request": "?1" });
    await refused("the owner's address without https", { ...there, "x-forwarded-proto": "http" });
    await refused("the owner's address, another Host", { ...there, host: here.slice(7) });
  }
  await refused("somebody else", { ...mine, ...stolen, "tailscale-user-login": "bob@example.test" });
  await refused("two logins at once", { ...mine, ...stolen, "tailscale-user-login": `bob@example.test, ${LOGIN}` });
  await refused("nearly the owner", { ...mine, ...stolen, "tailscale-user-login": `${LOGIN}.evil.test` });
  await refused("the open internet", { ...passed, ...stolen, "tailscale-funnel-request": "?1" });
  await refused("the open internet with a login", { ...mine, ...stolen, "tailscale-funnel-request": "?1" });
  await refused("without https", { ...mine, ...stolen, "x-forwarded-proto": "http" });
  // `tailscale serve` finds the way by the name in the certificate and lets the caller write any Host.
  for (const host of [here.slice(7), "localhost", "127.0.0.1", "calm-river-4821.localhost", `other.example.test:7443`, "void.example.test"]) {
    await refused(`the owner's device, Host ${host}`, { ...mine, ...stolen, host });
    await refused(`a device without a person, Host ${host}`, { ...passed, host, "x-forwarded-host": host });
  }
  await refused("only what a proxy writes", { "x-forwarded-for": "100.64.0.9" });
  await refused("the address without Tailscale", { host: HOST, ...stolen });

  // ---- Another program on this computer writes the header itself: it has no phone's cookie, and more is not open to it ----
  const forged = { ...mine, ...page, origin: AWAY };
  for (const route of ROUTES.filter((r) => !["/", "/matrix", "/auth/phone", "/matrix/dist/face.html", "/matrix/app/icon-192.png"].includes(r))) {
    for (const headers of [forged, { ...forged, cookie: `void_session=${owner.sid}` }, { ...forged, cookie: `__Host-void_phone=${owner.sid}` }, { ...forged, cookie: `x__Host-void_phone=${sid}` }]) assert.equal((await send(route, headers)).status, 401, `forged: ${route}`);
  }
  for (const route of ["/", "/matrix", "/add", "/auth/phone", "/auth/invite"]) {
    const r = await send(route, { ...mine, ...opened });
    assert.equal(r.status, 200);
    assert.match(await r.text(), /press your picture, then Add a device/, `${route} says how to sign in`);
    assert.match(r.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  }
  assert.equal((await send("/matrix/dist/face.html", { ...mine, "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" })).status, fs.existsSync(path.join(import.meta.dirname, "../web/matrix/dist/face.html")) ? 200 : 401, "a face inside a face");

  // ---- Void as an app: the icon alone needs no sign-in, on a device that may come in. The phone asks for it without cookies ----
  for (const who of [mine, { ...passed, "x-forwarded-for": MAC }]) {
    for (const icon of ["icon-192", "icon-512", "maskable-512", "touch-180"]) {
      const r = await send(`/matrix/app/${icon}.png`, { ...who, "sec-fetch-site": "same-origin", "sec-fetch-dest": "image" }), drawn = Buffer.from(await r.arrayBuffer());
      assert.deepEqual([r.status, r.headers.get("content-type"), r.headers.get("cross-origin-resource-policy")], [200, "image/png", "same-origin"], icon);
      assert.deepEqual([drawn.readUInt32BE(16), drawn.readUInt32BE(20)], Array(2).fill(Number(icon.split("-")[1])), `${icon} is as large as it says`);
    }
    for (const route of ["/matrix/app/", "/matrix/app/icon-1.png", "/matrix/app/../matrix.js", "/matrix/app/%2e%2e/matrix.js", "/matrix/app/x/icon-192.png", "/matrix/app/icon-192.png/../../matrix.js"]) assert.ok([401, 404].includes((await send(route, { ...who, ...page })).status), route);
    assert.equal((await send("/matrix/app/icon-192.png", { ...who, ...page, origin: AWAY }, "POST", {})).status, 401, "only to look at");
    assert.equal((await send("/matrix/app/icon-192.png", { ...who, "sec-fetch-site": "same-site", "sec-fetch-dest": "image" })).status, 403, "a neighbour's page");
  }
  const app = await send("/matrix/app/manifest.webmanifest", phone), worker = await send("/matrix/app/worker.js", phone);
  assert.deepEqual([app.status, app.headers.get("content-type"), (await app.json()).start_url], [200, "application/manifest+json", "/matrix"]);
  assert.deepEqual([worker.status, worker.headers.get("content-type"), worker.headers.get("service-worker-allowed"), worker.headers.get("cache-control")], [200, "application/javascript; charset=utf-8", "/matrix", "no-store"]);
  assert.equal((await send("/matrix/matrix.js", phone)).headers.get("service-worker-allowed"), null);

  // ---- What the phone's session is good for, and where ----
  assert.equal((await send("/api/phone", { cookie: `void_session=${sid}`, origin: here })).status, 401, "the phone's session at the computer");
  assert.equal((await send("/api/phone", { cookie: `void_session=phone.${sid}`, origin: here })).status, 401, "the same by its key");
  assert.equal((await send("/api/hc/terminals", { cookie: phone.cookie })).status, 401, "the phone's cookie at the computer");
  assert.equal((await send("/auth/session", phone)).status, 204);
  assert.match(await (await send("/matrix", { ...phone, ...opened })).text(), /<canvas id="dust"/);
  for (const route of ["/matrix/matrix.js", "/ds/fonts.css", "/api/hc/terminals", "/api/copilot", "/api/version"]) assert.equal((await send(route, phone)).status, 200, route);
  assert.equal((await (await send("/chat", writes, "POST", { text: "from the phone" })).json()).message.sender_id, "owner");
  // The agents' ways in and every other sign-in stay on the computer.
  for (const route of ["/mcp", "/mcp/", "/api/agent/mint-claim", "/api/agent/claim", "/auth/agent/pair", "/auth/agent/pair/poll", "/auth/oidc/start", "/auth/oidc/callback", "/auth/window", "/signin", "/join/x", "/.well-known/oauth-protected-resource", "/api/mcp/join-config"]) {
    for (const method of ["GET", "POST", "DELETE"]) assert.equal((await send(route, writes, method)).status, 404, `closed to the phone: ${method} ${route}`);
  }
  const stand = await (await send("/api/phone", phone)).json();
  assert.deepEqual([stand.on, stand.signed_in, stand.devices.length, stand.devices[0].here], [true, 0, 1, true], "the phone sees itself");
  assert.ok(!JSON.stringify(stand).includes(sid), "what the page knows a device by is not what lets it in");
  for (const method of ["PUT", "PATCH"]) assert.equal((await send("/api/phone", writes, method)).status, 405, method);
  // Nobody else gets a code, sees a device or takes one out: no sign-in, a made-up one, the computer's own, and a page of somebody else.
  for (const [who, headers] of [["nobody", { ...writes, cookie: "" }], ["a made-up sign-in", { ...writes, cookie: `__Host-void_phone=${"A".repeat(32)}` }], ["the computer's sign-in", { ...writes, cookie: `void_session=${owner.sid}` }], ["the computer's as a phone's", { ...writes, cookie: `__Host-void_phone=${owner.sid}` }],
    ["a guest's", { ...writes, cookie: `__Host-void_phone=${guest.sid}` }], ["another login", { ...writes, "tailscale-user-login": "bob@example.test" }], ["the open internet", { ...writes, "tailscale-funnel-request": "?1" }], ["a neighbour's page", { ...writes, origin: "https://other.example.test", "sec-fetch-site": "same-site" }], ["no page", without(writes, "origin")]]) {
    for (const method of who === "no page" ? ["POST", "DELETE"] : ["GET", "POST", "DELETE"]) { const r = await send("/api/phone", headers, method, method === "DELETE" ? { id: stand.devices[0].id } : undefined); assert.ok([401, 403].includes(r.status) && !/short|devices/.test(await r.text()), `${who}: ${method} ${r.status}`); }
  }
  assert.equal((await send("/auth/session", phone)).status, 204, "and the phone is still in");
  assert.equal((await (await send("/api/approvals/approve", { ...writes, "content-type": "application/json" }, "POST", {})).json()).error, "other_window", "an approval from the phone");

  // ---- Another website, or a neighbour's page: the browser sends the phone's cookie along ----
  for (const origin of ["https://evil.example", "https://other.example.test:7443", "https://void.example.test", "https://void.example.test:5177", "http://void.example.test:7443", "null", here]) {
    for (const [method, route] of [["POST", "/chat"], ["GET", "/chat"], ["GET", "/ws/hc/t01"], ["GET", "/api/matrix/events"], ["POST", "/auth/logout"], ["OPTIONS", "/chat"]]) assert.equal((await send(route, { ...phone, "sec-fetch-site": "same-site", origin }, method, method === "POST" ? { text: "x" } : undefined)).status, 403, `${origin}: ${method} ${route}`);
  }
  assert.equal((await send("/chat", phone, "POST", { text: "x" })).status, 403, "a change without a page behind it");
  for (const site of ["same-site", "cross-site"]) {
    assert.equal((await send("/api/hc/terminals", { ...phone, "sec-fetch-site": site })).status, 403, `${site}: read`);
    assert.equal((await send("/matrix/matrix.js", { ...phone, "sec-fetch-site": site, "sec-fetch-dest": "script" })).status, 403, `${site}: a script`);
    assert.equal((await send("/matrix", { ...phone, "sec-fetch-site": site, "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" })).status, 403, `${site}: a frame`);
    assert.equal((await send("/api/matrix/leave", { ...phone, ...opened, "sec-fetch-site": site })).status, 403, `${site}: a link to something else`);
    assert.equal((await send("/matrix", { ...phone, ...opened, "sec-fetch-site": site })).status, 200, `${site}: a link to Void`);
    assert.match(await (await send("/matrix?at=question", { ...phone, ...opened, "sec-fetch-site": site })).text(), /<canvas id="dust"/, `${site}: a link to a place in it`);
  }
  const answer = await send("/api/version", phone);
  assert.deepEqual([...answer.headers.keys()].filter((k) => k.startsWith("access-control-")), []);
  assert.deepEqual([answer.headers.get("x-frame-options"), answer.headers.get("cross-origin-resource-policy")], ["SAMEORIGIN", "same-origin"]);

  // ---- The terminal and the event stream, until the computer signs the phone out ----
  const line = (headers) => { const ws = new WebSocket(`${here.replace("http", "ws")}/ws/hc/t01`, { headers }), seen = { ws, text: "", closed: false }; ws.binaryType = "arraybuffer"; ws.onmessage = (e) => (seen.text += typeof e.data === "string" ? e.data : new TextDecoder().decode(e.data)); ws.onclose = () => (seen.closed = true); return seen; };
  const socket = without({ ...phone, origin: AWAY }, ...Object.keys(page));
  for (const [who, headers] of [["a neighbour's page", { ...socket, origin: "https://other.example.test" }], ["no page", without(socket, "origin")], ["no cookie", without(socket, "cookie")], ["somebody else", { ...socket, "tailscale-user-login": "bob@example.test" }], ["no login", without(socket, "tailscale-user-login")]]) {
    const l = line(headers);
    await until(() => l.closed, who);
    assert.equal(l.text, "", who);
  }
  const terminal = line(socket);
  await until(() => terminal.text.includes("attached t01"), "the phone's terminal");
  const stream = await send("/api/matrix/events", phone), reader = stream.body.getReader();
  let heard = "";
  const listening = (async () => { for (;;) { const { done, value } = await reader.read(); if (done) return; heard += new TextDecoder().decode(value); } })();
  await until(() => heard.includes('"viewer":{"id":"owner"'), "the phone's events");
  assert.equal(stream.headers.get("access-control-allow-origin"), null);
  assert.equal((await (await send("/api/phone", atHome(owner), "DELETE")).json()).signed_in, 0);
  await until(() => terminal.closed, "the terminal goes with the sign-in");
  await listening;
  assert.match(heard, /signed_out/);
  assert.equal((await send("/auth/session", phone)).status, 401);
  assert.equal((await send("/auth/session", atHome(owner))).status, 204, "the computer stays signed in");

  // ---- Two devices, each with a code and a sign-in of its own; one has no person and types the code ----
  const cookieFrom = (r) => r.headers.get("set-cookie").split(";")[0], signedIn = async (device) => (await send("/auth/session", device)).status;
  const mac = { ...passed, "x-forwarded-for": MAC, ...page }, typing = { ...mac, origin: AWAY };
  assert.equal((await send("/matrix", { ...mac, ...opened })).status, 200, "the Mac, not signed in, is told how");
  assert.deepEqual([(await send("/api/version", mac)).status, (await send("/mcp", typing, "POST", {})).status], [401, 401], "its address alone opens nothing");
  const make = async () => (await send("/api/phone", atHome(owner), "POST")).json();
  const old = { ...phone, cookie: cookieFrom(await use(await code())) };
  const shown = await make();
  assert.match(shown.short, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
  assert.equal(shown.address, AWAY);
  assert.equal((await use(shown.short, { ...typing, "x-forwarded-for": "100.64.0.78" })).status, 403, "the right code on a device that is not on the list");
  assert.equal((await use(shown.short, { ...typing, origin: "https://other.example.test" })).status, 403, "typed on another website");
  const byHand = await use(` ${shown.short.toLowerCase().replace("-", " ")} `, typing);
  assert.equal(byHand.status, 200, "the code, typed as people type");
  assert.equal((await use(shown.link.split("#")[1], typing)).status, 403, "the scanned form of a code that was typed");
  let next = { ...mac, cookie: cookieFrom(byHand) };
  assert.deepEqual([await signedIn(old), await signedIn(next), (await (await send("/api/phone", atHome(owner))).json()).signed_in], [204, 204, 2]);
  const macTerminal = line({ ...without(next, ...Object.keys(page)), origin: AWAY });
  await until(() => macTerminal.text.includes("attached t01"), "the Mac's terminal");
  // The same device again gets a new sign-in in place of its own.
  const again = { ...next, cookie: cookieFrom(await use(await code(), { ...next, origin: AWAY })) };
  assert.deepEqual([await signedIn(old), await signedIn(next), await signedIn(again)], [204, 401, 204]);
  next = again;
  await until(() => macTerminal.closed, "the terminal of the sign-in before");
  // Few tries.
  for (const [wrong, status] of [[4, 200], [5, 403]]) {
    const { short } = await make();
    for (let i = 0; i < wrong; i++) assert.equal((await use(i ? "AAAA-AAAA" : "\u00e9".repeat(8), typing)).status, 403);
    const r = await use(short, { ...next, origin: AWAY });
    assert.equal(r.status, status, `after ${wrong} wrong ones`);
    if (r.ok) next = { ...next, cookie: cookieFrom(r) };
  }

  // ---- A device that is in lets in the owner's next one, and the owner takes out the one they choose ----
  const makes = async (device) => (await send("/api/phone", { ...device, origin: AWAY }, "POST")).json(), list = async (device) => (await (await send("/api/phone", device ?? atHome(owner))).json()).devices;
  const theirs = await makes(old), iphone = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1" };
  assert.ok(theirs.link.startsWith(`${AWAY}/add#`) && theirs.for_ms === 120_000);
  for (const [who, headers] of [["another login", { "tailscale-user-login": "bob@example.test" }], ["a neighbour's page", { origin: "https://other.example.test" }], ["the open internet", { "tailscale-funnel-request": "?1" }]]) assert.equal((await use(theirs.short, { ...mine, ...page, origin: AWAY, ...headers })).status, 403, `the phone's code: ${who}`);
  assert.equal((await use(theirs.short, { ...without(typing, "x-forwarded-for"), "x-forwarded-for": "100.64.0.78" })).status, 403, "the phone's code on a device of nobody");
  const letIn = await use(theirs.short, { ...mine, ...page, origin: AWAY, ...iphone }), newer = { ...phone, ...iphone, cookie: cookieFrom(letIn) };
  assert.deepEqual([letIn.status, (await use(theirs.short)).status, (await use(theirs.link.split("#")[1])).status], [200, 403, 403], "once");
  assert.deepEqual([await signedIn(newer), await signedIn(old)], [204, 204]);
  const seen = await list(newer);
  assert.deepEqual([seen.length, seen.filter((d) => d.here).map((d) => d.name)], [3, ["iPhone, Safari"]], "each device is there, by what it is");
  assert.deepEqual(await list(), seen.map(({ here, ...d }) => d), "at the computer, too");
  assert.equal((await send("/api/phone", { ...newer, origin: AWAY }, "DELETE", { id: seen.find((d) => d.here).id })).status, 404, "a device does not take itself out here");
  for (const id of ["", null, 7, {}, "zz", sid, `phone.${sid}`]) assert.equal((await send("/api/phone", { ...newer, origin: AWAY }, "DELETE", { id })).status, 404, `no such device: ${JSON.stringify(id)}`);
  assert.deepEqual([await signedIn(old), await signedIn(next), await signedIn(newer)], [204, 204, 204], "and nobody went by that");
  // Taken out: what is open on it closes, and what it made or makes lets nobody in.
  const oldId = (await list(old)).find((d) => d.here).id, pending = await makes(old), oldTerminal = line({ ...without(old, ...Object.keys(page)), origin: AWAY });
  await until(() => oldTerminal.text.includes("attached t01"), "its terminal");
  const left = await (await send("/api/phone", { ...newer, origin: AWAY }, "DELETE", { id: oldId })).json();
  assert.deepEqual([left.signed_in, left.devices.some((d) => d.id === oldId)], [1, false]);
  await until(() => oldTerminal.closed, "its terminal goes with it");
  assert.deepEqual([await signedIn(old), await signedIn(next), await signedIn(newer)], [401, 204, 204], "only that one");
  assert.equal((await use(pending.short)).status, 403, "a code it made before");
  assert.equal((await send("/api/phone", { ...old, origin: AWAY }, "POST")).status, 401, "and it makes none");
  const own = await makes(newer);
  assert.equal((await send("/auth/logout", { ...newer, origin: AWAY }, "POST")).status, 303);
  assert.equal((await use(own.short)).status, 403, "a code of a device that signed itself out");
  old.cookie = cookieFrom(await use(await code()));

  // ---- A device signs itself out alone, the computer signs out all, and a code dies with the sign-in it was made from ----
  const out = await send("/auth/logout", { ...next, origin: AWAY }, "POST");
  assert.deepEqual([out.status, out.headers.get("location")], [303, "/add"]);
  assert.match(out.headers.get("set-cookie"), /^__Host-void_phone=; Max-Age=0; /);
  assert.deepEqual([await signedIn(next), await signedIn(old)], [401, 204]);
  const both = [old, { ...mac, cookie: cookieFrom(await use(await code(), typing)) }];
  assert.deepEqual(await Promise.all(both.map(signedIn)), [204, 204]);
  assert.equal((await (await send("/api/phone", atHome(owner), "DELETE")).json()).signed_in, 0);
  assert.deepEqual(await Promise.all(both.map(signedIn)), [401, 401]);
  const last = await code();
  await send("/auth/logout", atHome(owner), "POST");
  assert.equal((await use(last)).status, 403, "the computer signed out");
  proc.kill();

  // ---- Not set: at home all is as before, and a `tailscale serve` that was left on opens nothing ----
  const off = (await bridge({})).here;
  const ask = (route, headers = {}, method = "GET", body) => fetch(off + route, { method, headers, body, redirect: "manual" });
  assert.equal((await ask("/signin")).status, 200);
  assert.deepEqual(await (await ask("/api/phone", { cookie: `void_session=${guest.sid}` })).json(), { ok: false, error: "owner_only" });
  const call = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.equal((await ask("/mcp", {}, "POST", call)).status, 200, "an agent on this computer");
  for (const headers of [passed, mine, { ...passed, host: off.slice(7) }]) for (const route of ["/mcp", "/matrix", "/health"]) assert.equal((await ask(route, headers, "POST", call)).status, 403, route);

  // ---- The settings, and the two minutes ----
  process.env.VOID_STATE_DIR = path.join(dir, "alone");
  const { createAway } = await import("./away.mjs");
  const inside = async () => new Response("inside"), good = { origin: AWAY, login: LOGIN, host: "127.0.0.1", publicOrigin: "http://127.0.0.1:7777" };
  const at = async (settings, headers) => (await createAway({ log() {}, ...settings }).admit(new Request("http://x/health", { headers }), null, inside)).status;
  const door = (settings, more = {}) => createAway({ log() {}, ...good, ...settings }).admit(new Request(`http://${HOST}/add`, { headers: { ...without(mine, "host"), ...opened, ...more } }), null, inside).then((r) => r.status);
  assert.equal(await door({}), 200);
  assert.equal(await door({ devices: ` ${MAC} , ${MAC6},` }), 200);
  for (const bad of [...["macbook", "100.64.0", "100.64.0.0/10", "192.168.1.5", "127.0.0.1", "100.128.0.1", "::1", "fd7a:115c:a1e1::1", "*", `${MAC} ${MAC6}`, `${MAC},x`].map((devices) => ({ devices })), { login: "" }, { login: " " }, { login: "ada and bob" }, { host: "0.0.0.0" }, { host: "" }, { origin: "http://void.example.test:7443" }, { origin: `${AWAY}/void` }, { origin: "https://127.0.0.1:7443" }, { origin: "void" }]) assert.equal(await door(bad), 403, JSON.stringify(bad));
  assert.equal(await at({ publicOrigin: "https://void.example.org" }, passed), 200, "a Void behind the owner's own proxy stays as it was");
  assert.equal(await at({ ...good, publicOrigin: "https://void.example.org" }, passed), 403);
  let clock = 0;
  const timed = createAway({ log() {}, ...good, now: () => clock }), human = { ...person("owner"), disconnect: new AbortController() };
  const made = () => timed.handleHttp(new Request("http://x/api/phone", { method: "POST" }), new URL("http://x/api/phone"), { human }).then((r) => r.json()).then((r) => r.link.split("#")[1]);
  const enters = async (value) => (await timed.admit(new Request(`http://${HOST}/add`, { method: "POST", headers: { ...without(mine, "host"), ...page, origin: AWAY }, body: JSON.stringify({ code: value }) }), null, inside)).status;
  const [soon] = [await made()];
  clock += 119_000;
  assert.equal(await enters(soon), 200);
  const late = await made();
  clock += 120_000;
  assert.equal(await enters(late), 403, "after two minutes");

  const { createPeople } = await import("./people.mjs"), BOB = "bob@example.test";
  const asked = createAway({ log() {}, ...good, now: () => clock, people: createPeople({ owner: LOGIN, now: () => clock }) });
  for (const [after, status] of [[15 * 60_000 - 1, 200], [15 * 60_000, 403]]) {
    const url = new URL("http://x/api/people"), { short } = await (await asked.invitations(new Request(url, { method: "POST", body: JSON.stringify({ login: BOB, role: "admin", days: 1 }) }), url, { human })).json();
    clock += after;
    assert.equal((await asked.admit(new Request(`http://${HOST}/add`, { method: "POST", headers: { ...without(mine, "host"), ...page, origin: AWAY, "tailscale-user-login": BOB }, body: JSON.stringify({ code: short }) }), null, inside)).status, status, `an invitation typed after ${after} ms`);
  }

  // ---- Whether the owner's own phone makes the code: one choice, on. Its code, too, lasts two minutes, and no longer than its sign-in ----
  for (const ownerAddsAway of [undefined, false]) {
    clock = 0;
    const one = createAway({ log() {}, ...good, ...(ownerAddsAway === false && { ownerAddsAway }), now: () => clock }), ask = (route, method, more = {}, body) => one.admit(new Request(`http://${HOST}${route}`, { method, headers: { ...without(mine, "host"), ...page, origin: AWAY, ...more }, body }), null, inside);
    const first = await (await one.handleHttp(new Request("http://x/api/phone", { method: "POST" }), new URL("http://x/api/phone"), { human })).json();
    const phone = { cookie: (await ask("/add", "POST", {}, JSON.stringify({ code: first.short }))).headers.get("set-cookie").split(";")[0] };
    if (ownerAddsAway === false) {
      assert.deepEqual(await (await ask("/api/phone", "GET", phone)).json(), { ok: true, on: false, on_the_computer: true }, "off: the page is told where codes are made");
      for (const method of ["POST", "DELETE"]) assert.equal((await ask("/api/phone", method, phone)).status, 404, `off: ${method}`);
      continue;
    }
    for (const [after, status] of [[119_999, 200], [120_000, 403]]) {
      const { short } = await (await ask("/api/phone", "POST", phone)).json();
      clock += after;
      assert.equal((await ask("/add", "POST", {}, JSON.stringify({ code: short }))).status, status, `the phone's code after ${after} ms`);
    }
    const back = clock;
    clock = Date.now() + 31 * 86_400_000 - 1000;
    const atTheEnd = await (await ask("/api/phone", "POST", phone)).json();
    clock += 1000;
    assert.equal((await ask("/add", "POST", {}, JSON.stringify({ code: atTheEnd.short }))).status, 403, "its sign-in is over");
    clock = back;
    const next = await (await ask("/api/phone", "POST", phone)).json();
    const other = { cookie: (await ask("/add", "POST", {}, JSON.stringify({ code: next.short }))).headers.get("set-cookie").split(";")[0] };
    assert.equal((await ask("/health", "GET", other)).status, 200, "a next device, by the phone's code");
    assert.equal((await ask("/api/phone", "POST")).status, 401, "a device that is not signed in");
    const before = (await (await one.handleHttp(new Request("http://x/api/phone"), new URL("http://x/api/phone"), { human })).json()).signed_in;
    assert.equal((await (await ask("/api/phone", "GET", phone)).json()).signed_in, before - 1, "it counts the others");
    await ask("/api/phone", "DELETE", phone);
    assert.deepEqual([(await ask("/health", "GET", phone)).status, (await ask("/health", "GET", other)).status], [200, 401], "it signs out the others and not itself");
  }

  // ---- The drawing of the address, checked once against another encoder and a reader ----
  const { qr } = await import("./qr.mjs");
  assert.equal(crypto.createHash("sha256").update(qr("https://void.example.test:7777/auth/phone#AAAAAAAAAAAAAAAAAAAAAA").flat().join("")).digest("hex"), "fc02c1ea4998b2f86e6dd6449dbd9b9159b1b455d880c94654961244100bdf6a");
  assert.throws(() => qr("x".repeat(181)));
  console.log("Void from away: who gets in, the code, the phone's session and the settings passed");
} finally {
  for (const p of running) p.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
