/**
 * The page an agent is making, at an address of its own: http://calm-river-4821.localhost:7777/. Browsers send every
 * *.localhost name to this computer, so it needs no setup, and to a browser each name is another site: what Void keeps
 * for itself (its sign-in is a cookie of Void's own name) does not go there, and a page there can not use it.
 *
 * A name belongs to a task, for as long as the task is there: also after a restart, when its agent ended and when the
 * agent's server moves to another port. Behind it is only what an agent of that task named last in a `Preview:` line
 * (crew.mjs): one port of this computer, never one of Void's. It ends when the person said Yes, when somebody else's
 * preview has the port, or when nothing answers for a while and nobody works on it. The server itself is not touched.
 * Only a browser on this computer gets anything, whatever address Void listens on.
 */
import { randomInt } from "node:crypto";
import fs from "node:fs";
import { finishedAt, isDone, isRead } from "../web/app/src/queue.ts";
import { listens } from "./tabs.mjs";

const HOW = "amber bold brave bright calm clear cool crisp eager early fair fresh gentle glad golden green happy keen kind light lively lucky mellow merry mild neat noble plain proud quick quiet rapid ready shiny silver smooth soft sunny swift warm".split(" ");
const WHAT = "anchor apple bay beacon bird breeze bridge brook canyon cedar cloud comet coral creek dune falcon fern field forest garden harbor hill island lake lantern leaf maple meadow moon orchard pebble pine planet pond reef river shore star stone valley".split(" ");
const NAME = /^([a-z]+-[a-z]+-\d{4})\.localhost\.?$/;
const LOCAL = ["127.0.0.1", "localhost"];
// What belongs to one connection and not to what is said over it, and what this end says itself.
const HOP = ["connection", "keep-alive", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"];
const SOCKET = ["sec-websocket-key", "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-protocol"];
const NOTHING = "There is no preview at this address, or it has ended.", SILENT = "This preview is not answering right now.";

const pick = (words) => words[randomInt(words.length)];
const portOf = (one) => Number(new URL(one.url).port);
const namesOf = (agent) => [agent].flat().map((n) => n?.id ?? n);
const without = (headers, names) => { const out = new Headers(headers); for (const name of names) out.delete(name); return out; };
const say = (words, status) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Preview</title>
<body style="display:grid;place-items:center;min-height:90vh;margin:0 24px;font:400 20px/1.45 'DM Sans',system-ui,sans-serif"><p>${words}</p>`, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });

/** The same stream. One that breaks off breaks off here too, without a word in Void's log: agents stop their servers all the time. */
function calm(body) {
  const from = body.getReader();
  return new ReadableStream({ async pull(to) { try { const { done, value } = await from.read(); if (done) to.close(); else to.enqueue(value); } catch { to.error(); } }, cancel: (why) => from.cancel(why) });
}

export function createPreviews({
  file, // which name each task has, for after a restart
  port, // where this Void answers
  ownPorts, // Void's own: never behind a name
  task = () => null, // (id) => the task as it is now, or null
  signedIn = () => false, // (cookie) => whether somebody is signed in to this Void with it
  gone = 60_000, // after so long without an answer, and with nobody at work, the port may be anybody's
  now = Date.now,
}) {
  let kept = {}, told = "{}"; // task id -> { name, url, at: when the agent named it, over: why it ended or null }
  try { kept = JSON.parse(told = fs.readFileSync(file, "utf8")); } catch {}
  const silent = new Map(), going = new Map(); // task id -> since when nothing answers; name -> what ends all that goes through it

  function save() {
    const next = JSON.stringify(kept);
    if (next === told) return;
    try { fs.writeFileSync(`${file}.tmp`, next, { mode: 0o600 }); fs.renameSync(`${file}.tmp`, file); told = next; } catch (err) { console.error(`[previews] ${err.message}`); }
  }
  function fresh() {
    for (;;) { const name = `${pick(HOW)}-${pick(WHAT)}-${randomInt(1000, 10_000)}`; if (!Object.values(kept).some((one) => one.name === name)) return name; }
  }
  const isOpen = (id) => { const one = kept[id], its = task(id); return Boolean(one && !one.over && !ownPorts.includes(portOf(one)) && !(its && isRead(its.data))); };
  function end(name) { going.get(name)?.abort(); going.delete(name); }

  /** Its agents that named a page, the last one last. One that began after the task was finished is about something else of the same name. */
  const makers = ({ data }, agents) => agents.filter((a) => a.preview_url && namesOf(data.agent).some((n) => n === a.id || n === a.title) && !(isDone(data) && finishedAt(data) < Date.parse(a.started_at)))
    .sort((a, b) => Date.parse(a.preview_at) - Date.parse(b.preview_at));

  /** Follows what the agents say. `tasks` are all there are. Answers { task id: address } for the pages that answer now. */
  async function look(tasks, agents) {
    const open = {};
    for (const { id, data } of tasks) {
      if (isRead(data)) { if (kept[id]) kept[id].over ??= "answered"; continue; }
      const its = makers({ data }, agents), last = its.at(-1), auto = its.map((a) => `agent-${a.id}`.slice(0, 64)).find((key) => key !== id && kept[key]);
      if (!kept[id] && auto) { kept[id] = kept[auto]; delete kept[auto]; } // the card its agent had by itself
      let one = kept[id];
      if (last && !(one && one.at >= last.preview_at)) one = kept[id] = { name: one?.name ?? fresh(), url: last.preview_url, at: last.preview_at, over: null };
      if (!one) continue;
      const working = its.some((a) => !a.ended_at);
      if (one.over === "answered" || (one.over === "silent" && working)) one.over = null; // it goes on
      if (working) silent.delete(id);
    }
    const there = new Set(tasks.map((t) => t.id)), all = Object.entries(kept);
    for (const [id, one] of all) {
      if (!there.has(id)) { delete kept[id]; end(one.name); }
      else if (!one.over && all.some(([, other]) => other.at > one.at && portOf(other) === portOf(one))) one.over = "taken";
    }
    await Promise.all(Object.entries(kept).map(async ([id, one]) => {
      if (!isOpen(id)) return end(one.name);
      if (await listens(one.url)) {
        silent.delete(id);
        const { pathname, search, hash } = new URL(one.url);
        open[id] = `http://${one.name}.localhost:${port}${pathname}${search}${hash}`;
      } else if (!silent.has(id)) silent.set(id, now());
      else if (now() - silent.get(id) >= gone && !makers(tasks.find((t) => t.id === id), agents).some((a) => !a.ended_at)) { one.over = "silent"; end(one.name); }
    }));
    save();
    return open;
  }

  /** From a browser on this computer, and not by way of a server that stands before Void. */
  const isNear = (req, srv) => /^(?:::ffff:)?127\.|^::1$/.test(srv.requestIP(req)?.address ?? "") && !["forwarded", "x-forwarded-for", "x-forwarded-host"].some((h) => req.headers.has(h));

  /** A request to a name: passed on as it is, and what comes back too. */
  async function pass(req, srv, url) {
    const name = NAME.exec(url.hostname)[1], id = isNear(req, srv) && Object.keys(kept).find((key) => kept[key].name === name);
    if (!id || !isOpen(id)) return say(NOTHING, 404);
    const to = new URL(kept[id].url), path = `${url.pathname}${url.search}`; // joined as text: a path can not name another host
    if (!going.has(name)) going.set(name, new AbortController());
    const over = going.get(name).signal, headers = without(req.headers, HOP), cookie = headers.get("cookie");
    headers.set("host", url.host);
    if (!headers.has("accept-encoding")) headers.set("accept-encoding", "identity");
    // A browser does not send it here. Whoever does anyway does not give it away.
    if (cookie && signedIn(cookie)) { const rest = cookie.split(/;\s*/).filter((c) => !/^void_/i.test(c)).join("; "); if (rest) headers.set("cookie", rest); else headers.delete("cookie"); }
    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") return connect(req, srv, `ws://${to.host}${path}`, headers, over);
    try {
      // What has a length is sent with it: not every small server reads a body without one.
      const body = req.headers.has("content-length") ? await req.arrayBuffer() : req.body;
      const r = await fetch(`http://${to.host}${path}`, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body, redirect: "manual", decompress: false, timeout: false, signal: AbortSignal.any([req.signal, over]) });
      const back = without(r.headers, [...HOP, "set-cookie"]), next = URL.parse(r.headers.get("location") ?? "", url.origin);
      if (r.headers.has("location") && next && LOCAL.includes(next.hostname) && next.port === to.port) back.set("location", `${url.origin}${next.pathname}${next.search}${next.hash}`);
      for (const one of r.headers.getSetCookie()) back.append("set-cookie", one.replace(/;\s*domain=[^;]*/gi, "")); // it holds for the name it came by
      return new Response(r.body && calm(r.body), { status: r.status, statusText: r.statusText, headers: back });
    } catch { return say(SILENT, 502); }
  }

  /** The agent's server is asked first, so that the browser hears a refusal as one, and gets the protocol the server chose. */
  async function connect(req, srv, address, headers, over) {
    const protocols = req.headers.get("sec-websocket-protocol")?.split(/\s*,\s*/) ?? [], early = [];
    const up = new WebSocket(address, { headers: Object.fromEntries(without(headers, SOCKET)), protocols });
    up.binaryType = "nodebuffer";
    const data = { kind: "preview", up, early, ws: null };
    up.onmessage = (e) => { if (data.ws) data.ws.send(e.data); else early.push(e.data); };
    const opened = await new Promise((done) => { up.onopen = () => done(true); up.onerror = up.onclose = () => done(false); });
    if (!opened) return say(SILENT, 502);
    const stop = () => { up.close(); data.ws?.close(1001); };
    over.addEventListener("abort", stop, { once: true });
    up.onclose = ({ code, reason }) => { over.removeEventListener("abort", stop); data.ended = [code, reason]; if (data.ws) hangUp(data.ws, code, reason); };
    if (srv.upgrade(req, { data, headers: new Headers(up.protocol ? { "Sec-WebSocket-Protocol": up.protocol } : {}) })) return;
    up.close();
    return say(SILENT, 426);
  }
  /** 1005 and 1006 say that no code came: they can not be sent. */
  const hangUp = (line, code, reason) => { try { if (code === 1000 || code > 1006) line.close(code, reason); else line.close(); } catch { line.close(); } };

  return {
    look, pass,
    owns: (hostname) => NAME.test(hostname),
    socket: {
      open(ws) {
        ws.data.ws = ws;
        for (const message of ws.data.early.splice(0)) ws.send(message);
        if (ws.data.ended) hangUp(ws, ...ws.data.ended);
      },
      message(ws, message) { ws.data.up.send(message); },
      close(ws, code, reason) { hangUp(ws.data.up, code, reason); },
    },
  };
}
