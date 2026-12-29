/** The real page of Void with a made-up copilot, for checks in a real Chrome. Nothing outside this computer is reached. */
import fs from "node:fs";
import path from "node:path";
import { openChrome } from "./chrome.mjs";

const WEB = path.resolve(import.meta.dir, "../../matrix");
const NO_NETWORK = "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1";
const NOT_KEPT = "--disable-features=BackForwardCache"; // a page kept for the way back keeps its line, and over plain http a browser has six

/** `answer(url, req)` may take a request before the page's own files and the plain answers below do. `others` are in this Void, too. `terminal`: the copilot has one; `shell` is the other end of it and of every other one; `to` says which were opened. Without a `browser` the page is only served. */
export async function openVoid({ width = 1400, height = 900, messages = [], answer = () => null, terminal = false, others = [], port = 0, browser = true, view } = {}) {
  if (!fs.existsSync(path.join(WEB, "dist/chat.js"))) throw new Error("run `bun run build` in web/app first");
  const pages = new Set(), sent = [];
  const push = (e) => { for (const tell of [...pages]) tell(e); };
  const me = { id: "ada", name: "Ada", role: "owner", kind: "human", authenticated: true };
  const session = { id: "claude", name: "Claude", color: "#FF8754", status: "connected", messages, ...(terminal && { hc_id: "t1" }) };
  const shell = { to: [], opened: 0, open: 0, typed: "", sizes: [], print: (text) => lines.forEach((ws) => ws.send(text)) }, lines = new Set();
  const plain = {
    "/api/copilot": () => ({ paired: session, activity: null, options: [], history: [] }),
    "/api/matrix/world": () => ({ actors: [me, ...others], rooms: [], threads: [], messages: [] }),
    "/api/canvas": () => ({ cards: [] }), "/api/things": () => ({ things: [], kinds: [], live: {} }), "/api/purposes": () => ({ purposes: [] }), "/api/crew": () => ({ agents: [] }),
  };
  const server = Bun.serve({ hostname: "127.0.0.1", port, idleTimeout: 0, websocket: {
    open(ws) { shell.to.push(ws.data); shell.opened++; shell.open++; lines.add(ws); },
    message(_, m) { if (m[0] === "{") shell.sizes.push(JSON.parse(m)); else shell.typed += m; },
    close(ws) { shell.open--; lines.delete(ws); },
  }, async fetch(req) {
    const url = new URL(req.url), p = url.pathname;
    if (terminal && p.startsWith("/ws/hc/") && server.upgrade(req, { data: p.slice(7) })) return;
    const own = await answer(url, req);
    if (own) return own;
    if (p === "/api/matrix/events") {
      let tell;
      return new Response(new ReadableStream({
        start(c) { tell = (e) => { try { c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`)); } catch { pages.delete(tell); } }; pages.add(tell); tell({ type: "init", client_id: "check", viewer: me, actors: [me, ...others], rooms: [], threads: [], messages: [] }); },
        cancel() { pages.delete(tell); },
      }), { headers: { "Content-Type": "text/event-stream" } });
    }
    if (p === "/api/copilot/message") { const body = await req.json(); sent.push(body); say("human", body.text, body.card && { about: { id: body.card } }); return Response.json({ ok: true }); }
    if (p.startsWith("/api/approvals")) return Response.json({ ok: false }, { status: 404 });
    if (p.startsWith("/api/")) return Response.json({ ok: true, ...plain[p]?.() });
    if (p === "/matrix/stage.js") return new Response("", { headers: { "Content-Type": "text/javascript" } }); // it needs a library from outside, and a page whose script fails loads itself again
    if (p.includes("..")) return new Response("no", { status: 404 });
    const file = p === "/matrix" ? "index.html" : p.startsWith("/matrix/") ? p.slice(7) : p.startsWith("/ds/") ? p.slice(1) : null;
    const full = file ? path.join(WEB, file) : p.startsWith("/vendor/xterm/") && path.join(WEB, "../../bridge/node_modules/@xterm", p.slice(14));
    return full && fs.existsSync(full) ? new Response(Bun.file(full)) : new Response("no", { status: 404 });
  } });
  let n = 0;
  function say(from, text, more) {
    session.messages = [...session.messages, { id: `m${++n}`, from, author: from === "human" ? "Ada" : "Claude", text, ...more }];
    push({ type: "copilot_message", session });
  }
  const chrome = browser ? await openChrome({ width, height, args: [NO_NETWORK, NOT_KEPT], view }) : null;
  const open = async (query = "") => {
    await chrome.go(`${server.url}matrix${query}`);
    await until(() => chrome.run(`Boolean(document.body?.classList.contains("field-open") && document.querySelector(".vc-chat"))`), "the page");
    await Bun.sleep(400); // what moves at the start has come to rest
  };
  async function until(is, what, ms = 8000) {
    for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(40)) if (await Promise.resolve(is()).catch(() => false)) return;
    throw new Error(`not in time: ${what}`);
  }
  return { url: server.url, chrome, open, until, push, say, sent, session, me, shell, close: () => { chrome?.close(); server.stop(true); } };
}
