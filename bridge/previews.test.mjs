/** Previews at a name of their own: which name belongs to what, for how long, and what goes through it. */
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createPreviews } from "./previews.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-previews-")), file = path.join(dir, "previews.json");
const until = async (is, what) => { for (const end = Date.now() + 5000; Date.now() < end; await Bun.sleep(10)) if (await is()) return; throw new Error(`not in time: ${what}`); };

// ---- An agent's server, and the front of a Void ----
const seen = [], hung = [];
const serve = (says, port = 0, hostname = "127.0.0.1") => Bun.serve({ hostname, port, idleTimeout: 0, async fetch(req, srv) {
  const url = new URL(req.url), headers = Object.fromEntries(req.headers);
  if (url.pathname === "/refused") return new Response("no", { status: 403 });
  if (headers.upgrade) return srv.upgrade(req, { data: { headers }, headers: new Headers(headers["sec-websocket-protocol"] ? { "Sec-WebSocket-Protocol": headers["sec-websocket-protocol"].split(/, */).at(-1) } : {}) }) ? undefined : new Response("no", { status: 400 });
  seen.push({ method: req.method, path: url.pathname + url.search, headers, body: await req.text() });
  if (url.pathname === "/cookies") return new Response("", { headers: [["Set-Cookie", "a=1; Path=/; Domain=localhost; HttpOnly"], ["Set-Cookie", "b=2, 3"]] });
  if (url.pathname === "/own") return new Response(null, { status: 302, headers: { Location: `http://127.0.0.1:${srv.port}/there?x=1#y` } });
  if (url.pathname === "/next") return new Response(null, { status: 307, headers: { Location: "/there" } });
  if (url.pathname === "/far") return new Response(null, { status: 302, headers: { Location: "https://example.com/a" } });
  if (url.pathname === "/zip") return new Response(Bun.gzipSync("small ".repeat(50)), { headers: { "Content-Encoding": "gzip" } });
  if (url.pathname === "/none") return new Response(null, { status: 204 });
  if (url.pathname === "/same") return new Response(null, { status: 304, headers: { ETag: "x" } });
  if (url.pathname === "/slow") { let tick; return new Response(new ReadableStream({ start(c) { c.enqueue("one\n"); tick = setInterval(() => c.enqueue("more\n"), 50); }, cancel() { clearInterval(tick); hung.push("slow"); } }), { headers: { "Content-Type": "text/event-stream" } }); }
  return new Response(says, { status: url.pathname === "/lost" ? 404 : 200 });
}, websocket: { open(ws) { ws.send("connected"); }, message(ws, m) { if (m === "bye") ws.close(4001, "enough"); else if (m === "who") ws.send(JSON.stringify(ws.data.headers)); else ws.send(m); }, close(_, code) { hung.push(code); } } });
const first = serve("the first"), second = serve("the second"), six = serve("on the newer kind of address", 0, "::1");

const VOID = "void_session=real", world = new Map();
let previews, clock = Date.parse("2026-01-01T10:00:00Z");
const front = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0,
  fetch: (req, srv) => { const url = new URL(req.url); return previews.owns(url.hostname) ? previews.pass(req, srv, url) : new Response("Void itself"); },
  websocket: { open: (ws) => previews.socket.open(ws), message: (ws, m) => previews.socket.message(ws, m), close: (ws, code, why) => previews.socket.close(ws, code, why) } });
const start = () => createPreviews({ file, port: front.port, ownPorts: [front.port], task: (id) => world.get(id) ?? null, signedIn: (cookie) => cookie.includes(VOID), now: () => clock });
previews = start();

const at = (s) => new Date(Date.parse("2026-01-01T10:00:00Z") + s * 1000).toISOString();
const put = (id, data) => world.set(id, { id, data });
const agent = (id, title, s, url, more) => ({ id, title, started_at: at(0), ended_at: null, preview_url: url && String(url), preview_at: url ? at(s) : null, ...more });
let crew = [];
const look = () => previews.look([...world.values()], crew);
const nameIn = (address) => new URL(address).hostname;
const get = (host, where = "/", options = {}) => fetch(`http://127.0.0.1:${front.port}${where}`, { redirect: "manual", ...options, headers: { Host: `${host}:${front.port}`, ...options.headers } });
/** Exactly what goes over the line. */
const raw = (text) => new Promise((done) => { let all = ""; const s = net.connect(front.port, "127.0.0.1", () => s.write(text)); s.on("data", (d) => { all += d; }).on("close", () => done(all)); setTimeout(() => s.destroy(), 400); });

try {
  // ---- The name ----
  put("paint", { title: "Paint", agent: "Painter", state: "now" });
  put("other", { title: "Other", agent: "o1", state: "now" });
  crew = [agent("p1", "Painter", 1, `${first.url}room?x=1#top`), agent("o1", "Other")];
  let open = await look();
  assert.deepEqual(Object.keys(open), ["paint"], "only where there is a page");
  assert.match(open.paint, new RegExp(`^http://[a-z]+-[a-z]+-\\d{4}\\.localhost:${front.port}/room\\?x=1#top$`));
  const name = nameIn(open.paint);
  assert.equal(await (await get(name)).text(), "the first");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(nameIn((await look()).paint), name, "the same one at every look");
  crew[0] = agent("p1", "Painter", 2, second.url);
  assert.equal(nameIn((await look()).paint), name, "and at another port");
  assert.equal(await (await get(name)).text(), "the second");
  previews = start();
  assert.equal(await (await get(name)).text(), "the second", "a restarted Void knows it before it knows anything else");
  assert.equal(nameIn((await look()).paint), name);

  // ---- What is not passed on ----
  for (const host of ["calm-river-0000.localhost", "calm-river-4821.localhost"]) {
    const none = await get(host);
    assert.equal(none.status, 404);
    assert.match(await none.text(), /<p>There is no preview at this address, or it has ended\.<\/p>/);
  }
  assert.equal(await (await get("localhost")).text(), "Void itself");
  assert.equal(await (await get("void.localhost")).text(), "Void itself");
  assert.equal((await get(name, "/", { headers: { "X-Forwarded-For": "192.0.2.7" } })).status, 404, "not by way of a server before Void");
  const far = { requestIP: () => ({ address: "192.0.2.7" }) }, asked = new Request(`http://${name}/`);
  assert.equal((await previews.pass(asked, far, new URL(asked.url))).status, 404, "nor for another computer");
  crew[1] = agent("o1", "Other", 3, front.url);
  assert.deepEqual(Object.keys(await look()), ["paint"], "Void itself is never behind a name");
  crew[1] = agent("o1", "Other");

  // ---- What goes through ----
  await get(name, "/form?a=1&b=%2F", { method: "POST", body: "x=1", headers: { Origin: `http://${name}:${front.port}`, Cookie: "own=1", "Content-Type": "text/plain" } });
  let last = seen.at(-1);
  assert.deepEqual([last.method, last.path, last.body, last.headers.host, last.headers.origin, last.headers.cookie, last.headers["content-length"]], ["POST", "/form?a=1&b=%2F", "x=1", `${name}:${front.port}`, `http://${name}:${front.port}`, "own=1", "3"]);
  await get(name, "/", { headers: { Cookie: `own=1; ${VOID}; void_login=x` } });
  assert.equal(seen.at(-1).headers.cookie, "own=1", "a sign-in to Void stays here");
  await get(name, "/", { headers: { Cookie: "void_session=its-own" } });
  assert.equal(seen.at(-1).headers.cookie, "void_session=its-own", "one of a Void that is being made is its own");
  await raw(`GET //example.com/x HTTP/1.1\r\nHost: ${name}\r\nConnection: close\r\n\r\n`);
  assert.match(seen.at(-1).path, /^\/+example\.com\/x$/, "a path is never another host");
  assert.deepEqual((await get(name, "/cookies")).headers.getSetCookie(), ["a=1; Path=/; HttpOnly", "b=2, 3"]);
  for (const [where, to] of [["/own", `http://${name}:${front.port}/there?x=1#y`], ["/next", "/there"], ["/far", "https://example.com/a"]]) assert.equal((await get(name, where)).headers.get("location"), to);
  const zip = await raw(`GET /zip HTTP/1.1\r\nHost: ${name}\r\nAccept-Encoding: gzip\r\nConnection: close\r\n\r\n`);
  assert.match(zip, /content-encoding: gzip/i);
  assert.equal(await (await get(name, "/zip")).text(), "small ".repeat(50), "packed once");
  assert.deepEqual([(await get(name, "/none")).status, (await get(name, "/same")).status, (await get(name, "/lost")).status], [204, 304, 404]);
  const head = await raw(`HEAD / HTTP/1.1\r\nHost: ${name}\r\nConnection: close\r\n\r\n`), plain = await raw(`GET / HTTP/1.1\r\nHost: ${name}\r\nConnection: close\r\n\r\n`);
  assert.match(head, /^HTTP\/1\.1 200/);
  assert.ok(!(/transfer-encoding/i.test(plain) && /content-length/i.test(plain)) && plain.includes("the second"), plain);
  const slow = new AbortController(), reader = (await get(name, "/slow", { signal: slow.signal })).body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), "one\n", "a stream comes as it is made");
  slow.abort();
  await until(() => hung.includes("slow"), "who leaves is gone at the agent's server, too");

  // ---- A line that stays open, as for hot reload ----
  const line = (where = "/hmr", protocols = ["one", "two"]) => { const ws = new WebSocket(`ws://127.0.0.1:${front.port}${where}`, { headers: { Host: `${name}:${front.port}`, Origin: `http://${name}`, Cookie: `own=1; ${VOID}` }, protocols }), got = []; ws.binaryType = "nodebuffer"; ws.onmessage = (e) => got.push(e.data); ws.onclose = (e) => { ws.over = [e.code, e.reason]; }; return { ws, got }; };
  const a = line();
  await until(() => a.got.length === 1, "what the server says first");
  assert.deepEqual([a.got[0], a.ws.protocol], ["connected", "two"]);
  a.ws.send("words"); a.ws.send(Buffer.from([0, 255])); a.ws.send("who");
  await until(() => a.got.length === 4, "both ways");
  assert.deepEqual([a.got[1], [...a.got[2]]], ["words", [0, 255]]);
  const to = JSON.parse(a.got[3]);
  assert.deepEqual([to.host, to.origin, to.cookie], [`${name}:${front.port}`, `http://${name}`, "own=1"]);
  a.ws.send("bye");
  await until(() => a.ws.over, "the server hangs up");
  assert.deepEqual(a.ws.over, [4001, "enough"]);
  const none = line("/hmr", []);
  await until(() => none.got.length === 1, "without a protocol of its own");
  none.ws.close();
  const b = line("/refused");
  await until(() => b.ws.over, "a refusal");
  assert.equal(b.got.length, 0);

  // ---- The server is away, and back ----
  const { port } = second;
  second.stop(true);
  const away = await get(name);
  assert.equal(away.status, 502);
  assert.match(await away.text(), /This preview is not answering right now\./);
  assert.deepEqual(await look(), {}, "no button");
  clock += 600_000;
  await look();
  let back = serve("again", port);
  assert.equal(nameIn((await look()).paint), name, "while somebody works on it, however long it took");

  // ---- After its agent, until the person said Yes ----
  crew = [];
  assert.equal(nameIn((await look()).paint), name, "also when nobody remembers the agent");
  const watching = line(), going = (await get(name, "/slow")).body.getReader();
  await until(() => watching.got.length, "a page that is open");
  put("paint", { title: "Paint", agent: "Painter", state: "done", done_at: at(10), proof: [{ label: "It", url: "/" }], verdicts: [{ happy: true, at: at(11) }] });
  assert.equal((await get(name)).status, 404, "at once");
  assert.deepEqual(await look(), {});
  await until(() => watching.ws.over, "what was open ends");
  await (async () => { while (!(await going.read()).done); })().catch(() => {});
  assert.equal(await (await fetch(back.url)).text(), "again", "the server itself is left alone");
  previews = start();
  assert.equal((await get(name)).status, 404, "also after a restart");
  put("paint", { title: "Paint", agent: "Painter", state: "now" });
  assert.equal(nameIn((await look()).paint), name, "taken up again it has its name again");

  // ---- A port that may be anybody's ----
  back.stop(true);
  await look();
  clock += 30_000;
  back = serve("again", port);
  assert.ok((await look()).paint, "a short while is nothing");
  back.stop(true);
  await look();
  clock += 61_000;
  await look();
  back = serve("somebody else's", port);
  assert.deepEqual(await look(), {}, "nobody works on it and it was silent: what is there now is not its page");
  assert.equal((await get(name)).status, 404);
  crew = [agent("p1", "Painter", 700, back.url), agent("o1", "Other")];
  assert.equal(nameIn((await look()).paint), name, "until an agent of it names one");
  crew[1] = agent("o1", "Other", 710, back.url);
  open = await look();
  assert.deepEqual(Object.keys(open), ["other"], "the port is of who named it last");
  assert.notEqual(nameIn(open.other), name);
  assert.equal((await get(name)).status, 404);

  // ---- From the card made by itself to the one that was written ----
  world.clear();
  put("agent-x1", { title: "Build", agent: "x1", auto: true, state: "now" });
  put("old", { title: "Build", agent: "Build", state: "done", done_at: at(-100) });
  crew = [agent("x1", "Build", 800, first.url)];
  open = await look();
  assert.deepEqual(Object.keys(open), ["agent-x1"], "a task that was over before is about another agent of that name");
  const auto = nameIn(open["agent-x1"]);
  world.delete("agent-x1");
  put("build", { title: "Build it", agent: "Build", state: "now" });
  assert.equal(nameIn((await look()).build), auto);
  world.clear();
  await look();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {}, "a task that is gone leaves nothing");

  put("six", { title: "Six", agent: "s6", state: "now" });
  crew = [agent("s6", "Six", 900, `http://localhost:${six.port}/`)];
  assert.equal(await (await get(nameIn((await look()).six))).text(), "on the newer kind of address");
  back.stop(true);
} finally {
  for (const s of [first, second, six, front]) s.stop(true);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log("previews ok");
process.exit(0);
