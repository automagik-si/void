/**
 * The pages shown on the canvas: which addresses a tab may open, that pictures come only as fast as they are drawn,
 * who may look, and that Chrome never outlives the bridge. A real Chrome; skipped where there is none.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTabs, findChrome, pageUrl } from "./tabs.mjs";

// 1. http and https only, and never a port of Void's, under any name.
const own = [7777, 7743, 7788];
for (const url of ["http://127.0.0.1:5173/a?b#c", "https://example.com/", "http://localhost:3000/"]) assert.equal(pageUrl(url, own), url);
for (const url of ["file:///etc/hostname", "chrome://version", "data:text/html,x", "view-source:http://example.com/", "javascript:alert(1)", "ws://127.0.0.1:5173/",
  "about:blank", "words", "", null, "http://127.0.0.1:7777/", "http://localhost:7743/", "http://void.localhost:7743/", "http://[::1]:7788/", "http://127.1:7777/", "https://example.com:7777/"]) {
  assert.equal(pageUrl(url, own), null, String(url));
}
assert.equal(pageUrl("http://example.com/", [80]), null, "a default port is a port");

// 2. Just after a navigation Chrome may refuse to give pictures: a tab asks again. A stand-in that refuses twice.
{
  const stand = fs.mkdtempSync(path.join(os.tmpdir(), "void-tabs-stand-"));
  const program = path.join(stand, "chrome");
  fs.writeFileSync(program, `#!${process.execPath}
    const fs = require("node:fs");
    const say = (m) => fs.writeSync(4, JSON.stringify(m) + "\\0");
    let refusals = 2, rest = "";
    fs.createReadStream(null, { fd: 3, encoding: "utf8" }).on("end", () => process.exit(0)).on("data", (data) => {
      const parts = (rest + data).split("\\0");
      rest = parts.pop();
      for (const part of parts) {
        const { id, method, sessionId } = JSON.parse(part);
        if (method === "Page.startScreencast" && refusals-- > 0) { say({ id, error: { message: "Not attached to an active page" } }); continue; }
        say({ id, result: { "Target.createTarget": { targetId: "t" }, "Target.attachToTarget": { sessionId: "s" }, "Browser.getWindowForTarget": { windowId: 1 }, "Page.getNavigationHistory": { currentIndex: 0, entries: [] } }[method] || {} });
        if (method === "Page.startScreencast") say({ method: "Page.screencastFrame", params: { sessionId: 1, data: "aGk=" }, sessionId });
      }
    });
  `, { mode: 0o700 });
  const tabs = createTabs({ dir: path.join(stand, "profile"), ownPorts: own, chrome: program, gpu: false, log: () => {} });
  let pictures = 0;
  const view = tabs.view((data) => { if (typeof data !== "string") pictures++; });
  view.message(JSON.stringify({ type: "open", url: "https://example.com/", w: 640, h: 400, scale: 1, dpr: 1 }));
  for (const end = Date.now() + 5000; !pictures && Date.now() < end;) await Bun.sleep(25);
  assert.equal(pictures, 1, "a refused screencast was not asked for again");
  await tabs.close();
  fs.rmSync(stand, { recursive: true, force: true });
}

// ...and Chrome does not end under a tab still opening, when another view is done with it in the meantime. The second tab is slow to attach.
{
  const stand = fs.mkdtempSync(path.join(os.tmpdir(), "void-tabs-stand-"));
  const program = path.join(stand, "chrome");
  fs.writeFileSync(program, `#!${process.execPath}
    const fs = require("node:fs");
    const say = (m) => fs.writeSync(4, JSON.stringify(m) + "\\0");
    let attached = 0, rest = "";
    fs.createReadStream(null, { fd: 3, encoding: "utf8" }).on("end", () => process.exit(0)).on("data", (data) => {
      const parts = (rest + data).split("\\0");
      rest = parts.pop();
      for (const part of parts) {
        const { id, method, sessionId } = JSON.parse(part);
        const result = { "Target.createTarget": { targetId: "t" }, "Target.attachToTarget": { sessionId: "s" + attached }, "Browser.getWindowForTarget": { windowId: 1 } }[method] || {};
        const answer = () => {
          say({ id, result });
          if (method === "Page.startScreencast") say({ method: "Page.screencastFrame", params: { sessionId: 1, data: "aGk=" }, sessionId });
        };
        if (method === "Target.attachToTarget" && ++attached === 2) setTimeout(answer, 500); else answer();
      }
    });
  `, { mode: 0o700 });
  const tabs = createTabs({ dir: path.join(stand, "profile"), ownPorts: own, chrome: program, gpu: false, idleMs: 50, log: () => {} });
  let pictures = 0;
  const open = JSON.stringify({ type: "open", url: "https://example.com/", w: 640, h: 400, scale: 1, dpr: 1 });
  const first = tabs.view(() => {}), second = tabs.view((data) => { if (typeof data !== "string") pictures++; });
  first.message(open);
  second.message(open);
  first.close();
  for (const end = Date.now() + 15_000; !pictures && Date.now() < end;) await Bun.sleep(25);
  assert.equal(pictures, 1, "Chrome ended under a tab still opening");
  await tabs.close();
  fs.rmSync(stand, { recursive: true, force: true });
}

if (!findChrome()) {
  console.log("tabs.test.mjs: the address rule passed; no Chrome here, the rest is skipped");
  process.exit(0);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-tabs-"));
const profile = path.join(dir, "tabs-profile");
/** The processes of a Chrome that uses `where` as its profile. */
const chromes = (where) => fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => {
  try { return fs.readFileSync(`/proc/${p}/cmdline`, "utf8").includes(`--user-data-dir=${where}`); } catch { return false; }
});
async function until(check, what, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    assert.ok(Date.now() < end, what);
    await Bun.sleep(25);
  }
}

// A port of Void's: whatever reaches it is written down.
const reached = [];
const voidLike = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) { reached.push(new URL(req.url).pathname); return new Response("void"); } });
const said = [];
let ticks = 0;
const html = (body) => new Response(`<!doctype html><meta charset=utf-8><body style="margin:0;font:16px sans-serif">${body}`, { headers: { "content-type": "text/html", "x-frame-options": "DENY" } });
function pages(port = 0) {
  return Bun.serve({
    hostname: "127.0.0.1", port,
    fetch(req) {
      const url = new URL(req.url), v = voidLike.port;
      if (url.pathname === "/said") { said.push(url.search.slice(1)); return new Response("ok"); }
      if (url.pathname === "/tick") { ticks++; return new Response("ok"); }
      if (url.pathname === "/redirect") return Response.redirect(`http://127.0.0.1:${v}/redirected`, 302);
      if (url.pathname === "/moving") return html(`<div id=b style="width:99px;height:99px;background:#d97757;position:relative"></div><script>let i=0;(function f(){b.style.left=(i++%300)+"px";if(i%10==0)fetch("/tick");requestAnimationFrame(f)})()</script>`);
      if (url.pathname === "/two") return html(`<title>Two</title>two`);
      return html(`<title>One</title>
        <input id=field style="position:fixed;left:0;top:0;width:200px;height:40px" oninput="fetch('/said?value='+encodeURIComponent(value))">
        <a href="/two" style="position:fixed;left:0;top:60px;width:200px;height:40px;display:block">two</a>
        <a href="http://localhost:${v}/clicked" target=_blank style="position:fixed;left:0;top:120px;width:200px;height:40px;display:block">void</a>
        <div style="height:3000px"></div><script>onscroll=()=>fetch("/said?scrolled="+(scrollY>0));
        fetch("http://127.0.0.1:${v}/fetched",{mode:"no-cors"}).catch(()=>{});new WebSocket("ws://127.0.0.1:${v}/socket");</script>
        <iframe src="http://x.localhost:${v}/framed" style="position:fixed;left:300px;top:0"></iframe>`);
    },
  });
}
let server = pages();
const here = `http://127.0.0.1:${server.port}`;

/** A window of Void, standing in: it keeps what it was sent, and draws only when told to. */
function look(tabs, url, more = {}) {
  const seen = { states: [], pictures: [], drawing: true };
  const view = tabs.view((data) => {
    if (typeof data === "string") return void seen.states.push(JSON.parse(data));
    seen.pictures.push(data);
    if (seen.drawing) queueMicrotask(() => view.message('{"type":"ack"}'));
  });
  const send = (m) => view.message(JSON.stringify(m));
  send({ type: "open", url, w: 640, h: 400, scale: 1, dpr: 1, ...more });
  const click = (x, y) => { for (const kind of ["mousePressed", "mouseReleased"]) send({ type: "pointer", kind, x, y, button: "left", buttons: kind === "mousePressed" ? 1 : 0, clicks: 1 }); };
  return Object.assign(seen, { view, send, click, state: () => seen.states.at(-1) || {} });
}
const sizeOf = (jpeg) => {
  for (let i = 2; i < jpeg.length; ) {
    if (jpeg[i + 1] >= 0xc0 && jpeg[i + 1] <= 0xc3) return `${jpeg.readUInt16BE(i + 7)}x${jpeg.readUInt16BE(i + 5)}`;
    i += 2 + jpeg.readUInt16BE(i + 2);
  }
};

const tabs = createTabs({ dir: profile, ownPorts: [voidLike.port], idleMs: 300, cap: 2, everyMs: 200, log: () => {} });
let child, bridge;
try {
  // 3. What may not be opened starts nothing.
  for (const url of ["file:///etc/hostname", "chrome://version", "data:text/html,x", "view-source:http://example.com/", `http://127.0.0.1:${voidLike.port}/`]) {
    const no = look(tabs, url);
    assert.equal(no.state().problem, "refused", url);
    no.view.close();
  }
  assert.equal((await tabs.status()).pid, null);

  // 4. A page that refuses frames shows, over a pipe and in the sandbox, at the size it is looked at.
  const one = look(tabs, `${here}/`);
  await until(() => one.pictures.length && one.state().title === "One", "no picture of the page");
  const { pid } = await tabs.status();
  const flags = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
  assert.match(flags, /--remote-debugging-pipe/);
  assert.doesNotMatch(flags, /--remote-debugging-port|--no-sandbox/);
  await until(() => sizeOf(one.pictures.at(-1)) === "640x400", "the picture is not the size shown");
  one.send({ type: "size", w: 640, h: 400, scale: 2 });
  await until(() => sizeOf(one.pictures.at(-1)) === "1280x800", "zoomed in, the picture has no more pixels");
  one.send({ type: "size", w: 640, h: 400, scale: 1 });

  // 5. A page's own requests never reach a port of Void's: not fetched, framed, connected, clicked or redirected.
  one.click(100, 140);
  await until(() => one.state().problem === "refused", "a click to Void's port was not refused");
  one.view.close();
  const redirected = look(tabs, `${here}/redirect`);
  await until(() => redirected.state().problem === "refused", "a redirect to Void's port was not refused");
  redirected.view.close();
  assert.deepEqual(reached, []);

  // 6. Typing, scrolling, following a link and going back.
  const used = look(tabs, `${here}/`);
  await until(() => used.state().title === "One" && used.state().loading === false, "the page did not load");
  used.click(100, 20);
  used.send({ type: "text", text: "Ada" });
  await until(() => said.includes("value=Ada"), "what was typed did not arrive");
  used.send({ type: "key", down: true, key: "!", code: "Digit1", keyCode: 49, text: "!", modifiers: 8 });
  used.send({ type: "key", down: false, key: "!", code: "Digit1", keyCode: 49, modifiers: 8 });
  await until(() => said.includes("value=Ada!"), "a key did not arrive");
  used.send({ type: "wheel", x: 300, y: 300, dx: 0, dy: 500 });
  await until(() => said.includes("scrolled=true"), "the page did not scroll");
  used.click(100, 80);
  await until(() => used.state().url === `${here}/two` && used.state().canBack, "the link was not followed");
  const beforeBack = used.pictures.length;
  used.send({ type: "back" });
  await until(() => used.state().url === `${here}/` && used.pictures.length > beforeBack, "it did not go back");

  // 7. A window that does not draw gets no queue of pictures.
  used.view.close();
  const slow = look(tabs, `${here}/moving`);
  await until(() => slow.pictures.length > 10, "the moving page does not move");
  slow.drawing = false;
  const drawn = slow.pictures.length, moved = ticks;
  // The page goes on for another hundred frames, however long that takes. Chrome holds back while more than two are unanswered: three are on the way at most.
  await until(() => ticks >= moved + 10, "the moving page stopped", 60_000);
  const stuck = slow.pictures.length;
  assert.ok(stuck - drawn <= 3, `${stuck - drawn} pictures came although none was drawn`);
  for (let i = 0; i < 4; i++) slow.send({ type: "ack" });
  slow.drawing = true;
  await until(() => slow.pictures.length > stuck + 3, "drawing did not bring the pictures back");

  // 8. Out of sight it sends nothing, and its page stops drawing: that is what an unseen page would cost.
  slow.send({ type: "see", visible: false });
  await Bun.sleep(300);
  const hidden = slow.pictures.length, ticked = ticks;
  await Bun.sleep(600);
  assert.equal(slow.pictures.length, hidden, "a tab nobody sees still sends pictures");
  assert.equal(ticks, ticked, "a page nobody sees still draws");
  slow.send({ type: "size", w: 500, h: 300, scale: 1 });
  slow.send({ type: "see", visible: true });
  await until(() => slow.pictures.length > hidden && ticks > ticked, "seen again, it does not go on");

  // 9. Only so many tabs: the one unseen the longest gives way, and comes back when it is looked at.
  const second = look(tabs, `${here}/two`);
  await until(() => second.pictures.length, "no second tab");
  const third = look(tabs, `${here}/two`);
  await until(() => third.state().problem === "busy", "a third tab was opened");
  slow.send({ type: "see", visible: false });
  await until(() => third.pictures.length, "the one out of sight did not give way");
  assert.equal((await tabs.status()).tabs, 2);
  second.send({ type: "see", visible: false });
  const gone = slow.pictures.length;
  slow.send({ type: "see", visible: true });
  await until(() => slow.pictures.length > gone, "the one that gave way did not come back");
  for (const each of [slow, second, third]) each.view.close();

  // 10. A server that was restarted is loaded again, but not while the person is in its page.
  const live = look(tabs, `${here}/two`);
  await until(() => live.state().title === "Two", "no page");
  live.send({ type: "focus", focused: true });
  server.stop(true);
  await until(() => live.state().problem === "gone", "a server that left was not noticed");
  server = pages(new URL(here).port);
  await until(() => live.state().problem === "restarted", "a restart was not told");
  live.send({ type: "focus", focused: false });
  await until(() => live.state().problem === null && live.state().loading === false, "it was not loaded again");
  live.view.close();

  // 11. A while after the last page closed, Chrome is gone.
  await until(async () => (await tabs.status()).pid === null && !chromes(profile).length, "Chrome stayed");

  // 12. ...and it never outlives the program that started it, even one killed outright.
  const orphan = path.join(dir, "orphan-profile");
  child = Bun.spawn([process.execPath, "-e", `
    const { createTabs } = await import(${JSON.stringify(path.join(import.meta.dirname, "tabs.mjs"))});
    createTabs({ dir: ${JSON.stringify(orphan)}, ownPorts: [] }).view((d) => { if (typeof d !== "string") console.log("seen"); })
      .message(JSON.stringify({ type: "open", url: ${JSON.stringify(`${here}/two`)}, w: 300, h: 200 }));
  `], { stdout: "pipe" });
  await child.stdout.getReader().read();
  assert.ok(chromes(orphan).length, "no Chrome to end");
  child.kill(9);
  await until(() => !chromes(orphan).length, "Chrome outlived the program");

  // 13. The real bridge: only the owner, from Void's own page, and not after signing out.
  const state = path.join(dir, "state");
  fs.mkdirSync(state);
  const session = (role, id) => ({ id, name: id, role, kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 });
  const sids = { owner: "tabowner000000000000000000000001", guest: "tabguest000000000000000000000001" };
  fs.writeFileSync(path.join(state, "human_sessions.json"), JSON.stringify({ [sids.owner]: session("owner", "owner"), [sids.guest]: session("collaborator", "human-guest") }));
  const as = (who) => ({ cookie: `void_session=${sids[who]}` });
  const free = () => { const s = Bun.serve({ port: 0, fetch: () => new Response() }); const { port } = s; s.stop(true); return port; };
  const port = free(), at = `http://127.0.0.1:${port}`;
  const start = async (env = {}) => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dirname, "void-bridge.mjs")], {
      env: { ...process.env, HOME: dir, VOID_STATE_DIR: state, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0",
        VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: "http://127.0.0.1:1", VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1", ...env },
      stdout: "ignore", stderr: "ignore",
    });
    await until(async () => (await fetch(`${at}/health`).catch(() => null))?.ok, "the bridge did not start");
    return proc;
  };
  bridge = await start();
  const socket = (headers) => {
    const ws = new WebSocket(`${at.replace("http", "ws")}/ws/tab`, { headers });
    const got = { ws, opened: false, closed: false, pictures: 0, states: [] };
    ws.binaryType = "arraybuffer";
    ws.onopen = () => (got.opened = true);
    ws.onclose = () => (got.closed = true);
    ws.onmessage = (e) => { if (typeof e.data === "string") got.states.push(JSON.parse(e.data)); else { got.pictures++; ws.send('{"type":"ack"}'); } };
    return got;
  };
  for (const [who, headers, status] of [["guest", as("guest"), 403], ["no login", {}, 401], ["another website", { ...as("owner"), origin: "https://evil.example" }, 403],
    ["another page of this computer", { ...as("owner"), origin: "http://127.0.0.1:1" }, 403]]) {
    assert.equal((await fetch(`${at}/ws/tab`, { headers })).status, status, who);
    const refused = socket(headers);
    await until(() => refused.closed, `${who} was not refused`);
    assert.equal(refused.opened, false, who);
  }
  const mine = socket({ ...as("owner"), origin: at });
  await until(() => mine.opened, "the owner was refused");
  mine.ws.send(JSON.stringify({ type: "open", url: `${here}/two`, w: 400, h: 300 }));
  await until(() => mine.pictures > 0, "the owner got no picture");
  mine.ws.send(JSON.stringify({ type: "open", url: `${at}/matrix`, w: 400, h: 300 }));
  await until(() => mine.states.some((s) => s.problem === "refused"), "Void's own port was not refused");
  await fetch(`${at}/auth/logout`, { method: "POST", headers: as("owner"), redirect: "manual" });
  await until(() => mine.closed, "signing out did not close it");
  assert.ok(chromes(path.join(state, "tabs-profile")).length);
  bridge.kill();
  await bridge.exited;
  await until(() => !chromes(path.join(state, "tabs-profile")).length, "Chrome outlived the bridge");

  // A practice world has no browser, whoever asks.
  const kernel = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ mode: "practice" }, { headers: { "Void-Guarded": "1" } }) });
  const logins = path.join(dir, "logins.json"), secret = path.join(dir, "secret");
  fs.writeFileSync(secret, "s");
  fs.writeFileSync(logins, JSON.stringify({ "practice-login-0000000000000000000001": "ada" }));
  try {
    bridge = await start({ VOID_PRACTICE: "1", VOID_PRACTICE_LOGINS_FILE: logins, VOID_KERNEL_URL: kernel.url.origin, VOID_KERNEL_TOKEN_FILE: secret });
    for (const headers of [as("owner"), {}]) assert.equal((await fetch(`${at}/ws/tab`, { headers })).status, 404);
  } finally {
    kernel.stop(true);
  }

  console.log("tabs.test.mjs: all passed");
} finally {
  child?.kill(9);
  bridge?.kill();
  await bridge?.exited;
  await tabs.close();
  server.stop(true);
  voidLike.stop(true);
  fs.rmSync(dir, { recursive: true, force: true });
}
