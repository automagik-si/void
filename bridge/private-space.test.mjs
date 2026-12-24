/**
 * A space on its owner's own computer, in a world with its private address: who may visit it, from where one goes out of it, and
 * that its door is as closed as before. Asked as `tailscale serve` asks. Needs a kernel binary, as visits.test.mjs.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { sameGuest } from "./visits.mjs";

const root = path.resolve(import.meta.dirname, ".."), dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-private-"));
async function until(what, get) { for (const end = Date.now() + 30_000; Date.now() < end; await Bun.sleep(40)) { const v = await Promise.resolve().then(get).catch(() => null); if (v) return v; } assert.fail(`not in time: ${what}`); }
const both = spawn(process.execPath, [path.join(root, "scripts/two-spaces.mjs"), "--dir", dir, "--private"], { stdio: ["ignore", "pipe", "inherit"] });
const over = new Promise((r) => both.on("exit", r));
const NO = "This is not open to you.\n";

/** Not fetch: it writes Host and the Sec-Fetch headers as it likes. */
const send = (port, method, route, headers = {}, body) => new Promise((done, failed) => {
  const text = body === undefined ? undefined : JSON.stringify(body), req = http.request({ host: "127.0.0.1", port, method, path: route, headers: { ...headers, ...(text && { "content-type": "application/json", "content-length": Buffer.byteLength(text) }) } }, (r) => {
    let all = "";
    const res = { code: r.statusCode, h: r.headers, get text() { return all; }, over: false };
    r.on("data", (d) => { all += d; if (/event-stream/.test(r.headers["content-type"])) done(res); });
    r.on("end", () => { res.over = true; done(res); }).on("error", () => { res.over = true; }).on("close", () => { res.over = true; });
  });
  req.on("error", failed).end(text);
});

try {
  const line = await Promise.race([new Promise((r) => both.stdout.once("data", (d) => r(String(d)))), over.then(() => null)]);
  assert.ok(line, "the two spaces did not start");
  const { spaces } = JSON.parse(line), ada = spaces.ada, ben = spaces.ben, portOf = (one) => Number(new URL(one.near).port);
  const HOST = new URL(ada.at).host, mine = Object.fromEntries(["ada", "ben"].map((id) => [id, `void_session=${Object.keys(JSON.parse(fs.readFileSync(path.join(dir, id, "state/human_sessions.json"), "utf8")))[0]}`]));
  const home = (who, method, route, body, near = spaces[who].near) => send(portOf(spaces[who]), method, route, { host: new URL(near).host, cookie: mine[who], ...(method !== "GET" && { origin: near }) }, body);
  const passed = { host: HOST, "x-forwarded-host": HOST, "x-forwarded-proto": "https", "x-forwarded-for": "100.64.0.9" }, as = (login) => ({ ...passed, "tailscale-user-login": login });
  const BEN = as("ben@example.org"), CAT = as("cat@example.org"), ADA = as("ada@example.org");
  const framed = (site = "cross-site") => ({ "sec-fetch-site": site, "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" }), own = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty", origin: ada.at };
  const door = (method, route, headers, body) => send(portOf(ada), method, route, headers, body);
  const doorOf = (who) => until("a door", async () => JSON.parse((await home(who, "GET", "/api/doors/")).text).doors[0]);
  const visit = async (who, near) => home(who, "GET", `/visit/${(await doorOf(who)).share}`, undefined, near), passIn = (r) => /front#([\w-]+)"/.exec(r.text)?.[1];
  const invite = async () => { const r = await home("ada", "POST", "/api/people", { login: "ben@example.org", name: "Benjamin", role: "admin", days: 30 }); assert.equal(r.code, 200, r.text); return JSON.parse(r.text).id; };

  // ---- What the world knows ----
  const status = JSON.parse((await home("ada", "GET", "/api/doors/")).text);
  assert.deepEqual([status.closed, status.address, JSON.parse((await home("ben", "GET", "/api/doors/")).text).closed], [true, ada.at, false]);
  assert.equal((await doorOf("ben")).address, ada.at, "others know it by its private address");
  console.log("1. known by its private address alone: ok");

  // ---- Not invited: a valid share changes nothing ----
  const all = [["GET", "/front", framed()], ["GET", "/front", framed("same-site")], ["GET", "/matrix", framed("same-origin")], ["GET", "/matrix/matrix.js", own], ["GET", "/api/things", own], ["GET", "/ws/tab", own]];
  const pass = passIn(await visit("ben"));
  for (const who of [BEN, CAT, passed]) {
    for (const [method, route, more] of all) { const r = await door(method, route, { ...who, ...more }); assert.deepEqual([r.code, r.text], [403, NO], route); }
    const r = await door("POST", "/front", { ...who, ...own }, { pass });
    assert.deepEqual([r.code, r.text, r.h["set-cookie"]], [403, NO, undefined], "not even with a pass");
  }
  console.log("2. with a share and no invitation nobody comes in: ok");

  // ---- Invited: in, and as a visitor only ----
  const id = await invite();
  const front = await door("GET", "/front", { ...BEN, ...framed() });
  assert.deepEqual([front.code, front.h["x-frame-options"], /frame-ancestors ([^;]+)/.exec(front.h["content-security-policy"])[1].split(" ")[0]], [200, undefined, ben.at]);
  assert.equal((await door("GET", "/front", { ...CAT, ...framed() })).text, NO);
  assert.equal((await door("POST", "/front", { ...BEN, ...own, origin: ben.at }, { pass })).text, NO, "only the door's own page brings a pass");
  assert.equal((await door("POST", "/front", { ...ADA, ...own }, { pass })).code, 401, "the owner's own login visits nobody here");
  assert.match((await door("POST", "/front", { ...BEN, ...own }, { pass })).text, /"pass_over"/, "a pass from before he was invited does not count");
  const came = await door("POST", "/front", { ...BEN, ...own }, { pass: passIn(await visit("ben")) });
  assert.equal(came.code, 200, came.text);
  const cookie = came.h["set-cookie"][0].split(";")[0], inside = (method, route, body, more) => door(method, route, { ...BEN, ...own, cookie, ...more }, body);
  const page = await inside("GET", "/matrix", undefined, framed("same-origin"));
  assert.deepEqual([page.code, page.h["x-frame-options"], page.h["content-security-policy"]], [200, undefined, `frame-ancestors ${ben.at}`]);
  for (const [method, route] of [["GET", "/api/doors/"], ["GET", "/api/phone"], ["GET", "/api/people"], ["GET", "/ws/tab"], ["GET", "/mcp"], ["POST", "/auth/phone"], ["POST", "/auth/invite"], ["GET", "/api/settings"]]) assert.equal((await inside(method, route, method === "POST" ? {} : undefined)).code, route === "/mcp" ? 404 : 403, route);
  assert.equal((await inside("GET", "/api/things")).code, 200);
  const wrote = await inside("POST", "/api/notes", { x: 0, y: 0 });
  assert.equal(wrote.code, 200, wrote.text);
  for (const more of [{ origin: ben.at }, { origin: undefined, "sec-fetch-site": "same-site" }]) assert.equal((await door("GET", "/api/things", Object.fromEntries(Object.entries({ ...BEN, ...own, cookie, ...more }).filter(([, v]) => v)))).text, NO, "no other page asks with it");
  assert.equal((await door("GET", "/api/things", { ...CAT, ...own, cookie })).text, NO);
  assert.equal((await door("GET", "/api/things", { ...ADA, ...own, cookie })).code, 401, "a visit is of the login it began with");
  assert.equal((await send(portOf(ada), "GET", "/api/things", { host: new URL(ada.near).host, cookie })).code, 401, "and only through that door");
  // Without a visit the door asks for a sign-in, as ever, and no page of it stands in another one.
  const bare = await door("GET", "/matrix", { ...BEN, "sec-fetch-site": "none", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" });
  assert.deepEqual([bare.code, /Come in/.test(bare.text), bare.h["x-frame-options"] ?? /frame-ancestors 'none'/.test(bare.h["content-security-policy"])], [200, true, true]);
  assert.equal((await door("GET", "/matrix", { ...BEN, ...framed() })).text, NO);
  const gone = await door("GET", "/matrix", { ...BEN, ...framed("same-origin") });
  assert.deepEqual([gone.code, gone.h.location], [302, "/front"], "a visit that is over goes back to the door");
  const live = await inside("GET", "/api/matrix/events?client_id=page-ben");
  assert.ok(live.code === 200 && !live.over);
  await until("his first news", () => /"viewer":/.test(live.text));
  assert.match(live.text, /"viewer":\{[^}]*"role":"visitor"/, "an admin of this space visits as a visitor");
  assert.doesNotMatch(live.text, /@example|BEN|tailscale/, "and no login is told");
  assert.equal((await home("ada", "DELETE", "/api/people", { id })).code, 200);
  await until("his line is cut", () => live.over);
  assert.equal((await inside("GET", "/api/things")).text, NO, "whoever is not invited any more is out at once");
  console.log("3. invited: in, as a visitor, until the invitation ends: ok");

  // ---- Out of it: from this computer, and from its private address ----
  const outTo = async (near) => {
    const r = await visit("ada", near), at = spaces.ben;
    assert.equal(r.code, 200, r.text);
    assert.match(r.h["content-security-policy"], new RegExp(`frame-src ${at.at.replaceAll(".", "\\.")}; frame-ancestors 'self'`));
    const got = passIn(r), said = JSON.parse(Buffer.from(got, "base64url")), c = await send(portOf(at), "POST", "/front", { host: new URL(at.at).host, origin: at.at }, { pass: got });
    assert.equal(c.code, 200, c.text);
    const p = await send(portOf(at), "GET", "/matrix", { host: new URL(at.at).host, cookie: c.h["set-cookie"][0].split(";")[0] });
    return { from: said.from, may: p.h["content-security-policy"] };
  };
  const near = await outTo(ada.near);
  assert.deepEqual(near, { from: ada.near, may: `frame-ancestors ${ada.at} ${ada.near}` }, "the page on this computer, by its own port, and the private one");
  const kept = fs.readdirSync(path.join(dir, "world"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), "utf8")).join("\n");
  assert.ok(kept.includes(ada.at) && !kept.includes(ada.near), "the world writes down the private address, and not the one on this computer");
  const door2 = await send(portOf(ben), "GET", "/front", { host: new URL(ben.at).host }), homes = /frame-ancestors ([^;]+)/.exec(door2.h["content-security-policy"])[1].split(" ");
  assert.ok(homes[0] === ada.at && homes.slice(1).every((h) => /^https?:\/\/(127\.0\.0\.1|localhost|\*\.localhost):\*$/.test(h)), `the empty page at the door stands nowhere else: ${homes}`);
  console.log("4. out of it from both addresses, and framed by no third one: ok");

  // ---- Invitation, share and pass: any one missing, or any one alone, is not enough ----
  const knock = async (pass, who = BEN) => { const r = await door("POST", "/front", { ...who, ...own }, { pass }); assert.equal(Boolean(r.h["set-cookie"]), r.code === 200); return r.code === 200 ? "in" : r.text === NO ? "door" : JSON.parse(r.text).error; };
  const fresh = async () => passIn(await visit("ben")), inOther = async (who = BEN) => (await door("GET", "/api/things", { ...who, ...own })).code;
  const shareNow = async () => JSON.parse((await home("ada", "GET", "/api/doors/")).text).shares.find((x) => x.name === "Ben");
  assert.equal(await knock(await fresh()), "door", "share and pass, no invitation");
  const again = await invite();
  for (const none of [undefined, "", pass]) assert.equal(await knock(none), "pass_over", "invitation and share, no pass that still counts");
  assert.equal(await inOther(), 401, "and nothing is open without one");
  const unused = await fresh();
  assert.equal((await home("ada", "DELETE", "/api/people", { id: again })).code, 200);
  assert.equal(await knock(unused), "door", "a pass nobody used yet ends with the invitation");
  await invite();
  const held = await fresh(), share = (await shareNow()).id;
  assert.equal((await home("ada", "POST", "/api/doors/take_back", { share })).code, 200);
  assert.equal(await knock(held), "not_shared", "invitation and pass, no share");
  assert.deepEqual([await knock(""), await inOther()], ["pass_over", 401], "the invitation alone");
  await home("ada", "DELETE", "/api/people", { id: again });
  assert.equal(await knock(held), "door", "a pass alone");
  assert.equal((await home("ada", "POST", "/api/doors/share", { handle: "ben@example.org", may: "edit" })).code, 200);
  await doorOf("ben");
  assert.deepEqual([await knock(""), await inOther()].map(String), ["door", "403"], "a share alone");
  await invite();
  const whole = await fresh();
  assert.deepEqual([await knock(whole), await knock(whole)], ["in", "pass_over"], "all three let him in, once");
  console.log("5. invitation, share and pass, all three or nothing: ok");

  // ---- A pass is of one person and of one invitation. Each is tried by itself, so that one failing hides no other ----
  const wrong = [], holds = async (what, run) => { try { await run(); } catch (err) { wrong.push(`${what}: ${err.message.split("\n")[0]}`); } };
  const people = async (method, body) => { const r = await home("ada", method, "/api/people", body); assert.equal(r.code, 200, r.text); return JSON.parse(r.text); };
  const ben_ = (await people("GET")).people.find((p) => p.login === "ben@example.org").id;
  await people("POST", { login: "cat@example.org", name: "Cat", role: "admin", days: 30 });
  await holds("another guest comes in with Ben's pass", async () => {
    const his = await fresh();
    assert.equal(await knock(his, CAT), "other_login");
    assert.equal(await knock(his), "pass_over", "and a pass that was in other hands is over");
    assert.equal(await knock(await fresh()), "in", "he comes in with a new one");
    assert.equal(await knock(await fresh(), as("Ben@Example.org")), "in", "however his login is written");
  });
  await holds("a new invitation revives a pass from before it", async () => {
    const before = await fresh();
    await people("DELETE", { id: ben_ });
    await invite();
    assert.equal(await knock(before), "pass_over");
    assert.equal(await knock(await fresh()), "in");
  });
  await holds("a second link to the same invitation", async () => {
    const his = await fresh();
    await invite();
    assert.equal(await knock(his), "in", "ends nothing: it is the same invitation");
  });
  await holds("a visit from before the invitation ended", async () => {
    const r = await door("POST", "/front", { ...BEN, ...own }, { pass: await fresh() }), his = r.h["set-cookie"][0].split(";")[0];
    assert.equal((await door("GET", "/api/things", { ...BEN, ...own, cookie: his })).code, 200);
    await people("DELETE", { id: ben_ });
    await invite();
    assert.equal((await door("GET", "/api/things", { ...BEN, ...own, cookie: his })).code, 401, "does not go on under a new one");
  });
  // An invitation that ran out by itself and was made anew is another one, too.
  assert.deepEqual([[{ login: "a", invited: 1 }, { login: "a", invited: 1 }], [{ login: "a", invited: 1 }, { login: "a", invited: 2 }], [{ login: "a", invited: 1 }, { login: "b", invited: 1 }], [{ login: "a", invited: 1 }, null], [null, null]].map(([a, b]) => sameGuest(a, b)), [true, false, false, false, true]);
  assert.deepEqual(wrong, []);
  console.log("6. a pass is of one login and one invitation: ok");
} finally {
  both.kill("SIGTERM");
  await over;
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
