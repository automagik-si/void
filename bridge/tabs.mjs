/**
 * The pages people look at on Void: tabs of one headless Chrome on this computer, sent to the window as pictures.
 *
 * Chrome is driven over a pipe, never a debugging port, so no other program can drive it. It starts when the first
 * page is looked at, with an empty profile of its own and its sandbox on, and ends a while after the last page closes
 * and always with the bridge: a closed pipe ends it. A tab opens http and https only, and never a port of Void's on
 * any host name: Chrome is told that those do not resolve, which holds for redirects, clicks, frames and sockets.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";

const FLAGS = [
  "--headless=new", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--no-proxy-server", "--mute-audio",
  "--disable-extensions", "--disable-component-extensions-with-background-pages", "--disable-component-update",
  "--disable-background-networking", "--disable-sync", "--disable-default-apps", "--password-store=basic", "--use-mock-keychain",
  "--disable-features=Translate,MediaRouter", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
];
const GPU = ["--use-angle=vulkan", "--enable-gpu"];
const LOCAL = ["127.0.0.1", "localhost", "[::1]"];

export const findChrome = () => process.env.VOID_CHROME || ["google-chrome", "chromium", "chromium-browser"].map((n) => Bun.which(n)).find(Boolean) || null;

/** The address as a tab may open it, or null: http or https, on a port that is not one of Void's. */
export function pageUrl(text, ownPorts) {
  let url;
  try { url = new URL(text); } catch { return null; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return ownPorts.includes(Number(url.port || (url.protocol === "http:" ? 80 : 443))) ? null : url.href;
}

/** Whether something listens at a page of this computer. `localhost` has two addresses, and a server may be at either. */
export async function listens(url) {
  const { hostname, port } = new URL(url), hosts = hostname === "localhost" ? ["127.0.0.1", "::1"] : [hostname.replace(/[[\]]/g, "")];
  return (await Promise.all(hosts.map((host) => new Promise((done) => {
    const socket = net.connect({ host, port: Number(port || 80), timeout: 1000 });
    const end = (yes) => { socket.destroy(); done(yes); };
    socket.once("connect", () => end(true)).once("error", () => end(false)).once("timeout", () => end(false));
  })))).includes(true);
}

/** Chrome at the other end of the pipe: it reads descriptor 3 and writes descriptor 4, one JSON and a zero byte each. */
function start(program, args) {
  const proc = spawn(program, args, { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const waiting = new Map(), sessions = new Map();
  let id = 0, rest = "", gone = false, onEvent = () => {};
  const end = () => {
    if (gone) return;
    gone = true;
    for (const [, no] of waiting.values()) no(new Error("chrome is gone"));
    waiting.clear();
    onEvent({ method: "gone" });
  };
  proc.on("error", end).on("exit", end);
  proc.stdio[3].on("error", end);
  proc.stdio[4].setEncoding("utf8").on("data", (data) => {
    const parts = (rest + data).split("\0");
    rest = parts.pop();
    for (const part of parts) {
      const message = JSON.parse(part);
      if (!message.id) { (message.sessionId ? sessions.get(message.sessionId) : onEvent)?.(message); continue; }
      const [yes, no] = waiting.get(message.id) || [];
      waiting.delete(message.id);
      if (message.error) no?.(new Error(message.error.message)); else yes?.(message.result);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((yes, no) => {
    if (gone) return no(new Error("chrome is gone"));
    waiting.set(++id, [yes, no]);
    proc.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
  const exited = new Promise((done) => proc.on("exit", done).on("error", done));
  return { proc, send, sessions, exited, on: (f) => { onEvent = f; }, kill: () => { proc.kill(); end(); } };
}

const local = (url) => LOCAL.includes(new URL(url).hostname);
const number = (v, min, max, or = min) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or);
const words = (v, max = 4000) => (typeof v === "string" ? v.slice(0, max) : "");

export function createTabs({ dir, ownPorts, chrome = findChrome(), gpu = true, idleMs = 180_000, cap = 12, everyMs = 3000, log = console.error }) {
  const ports = ownPorts.filter((p) => p > 0);
  const views = new Set();
  let browser = null; // a promise of the running Chrome
  let factor = 2; // device pixels for each of a page's: fixed while Chrome runs
  let idle = null, useGpu = gpu;

  const holding = () => [...views].filter((v) => v.tab);

  async function launch() {
    if (!chrome) throw new Error("no chrome");
    for (;;) {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const b = start(chrome, [...FLAGS, ...(useGpu ? GPU : []), `--user-data-dir=${dir}`, `--force-device-scale-factor=${factor}`,
        `--host-resolver-rules=${ports.map((p) => `MAP *:${p} ~NOTFOUND`).join(", ")}`]);
      try {
        let late;
        await Promise.race([b.send("Browser.getVersion"), new Promise((_, no) => { late = setTimeout(() => no(new Error("chrome does not answer")), 15_000); })]).finally(() => clearTimeout(late));
        await b.send("Browser.setDownloadBehavior", { behavior: "deny" });
        await b.send("Browser.grantPermissions", { permissions: [] }); // whatever is not granted is refused
        await b.send("Target.setDiscoverTargets", { discover: true });
      } catch (err) {
        b.kill();
        if (!useGpu) throw err;
        useGpu = false; // the graphics card did not work: without it
        continue;
      }
      b.on((m) => {
        if (m.method === "gone") { browser = null; for (const v of views) v.lost(); return; }
        const info = m.params?.targetInfo;
        if (!info || info.type !== "page") return;
        // A new window is opened in the tab that asked for it, and only there.
        if (m.method === "Target.targetCreated" && holding().some((v) => v.tab.targetId === info.openerId)) void b.send("Target.closeTarget", { targetId: info.targetId }).catch(() => {});
        if (m.method === "Target.targetInfoChanged") holding().find((v) => v.tab.targetId === info.targetId)?.titled(info.title);
      });
      return b;
    }
  }
  const running = () => (browser ||= launch().catch((err) => { browser = null; throw err; }));

  function rest() {
    clearTimeout(idle);
    if ([...views].some((v) => v.tab || v.opening) || !browser) return; // a tab still opening uses it too
    idle = setTimeout(() => void close(), idleMs);
  }
  async function close() {
    clearTimeout(idle);
    const was = browser;
    browser = null;
    const b = await was?.catch(() => null);
    if (!b) return;
    b.kill();
    await b.exited;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} // cleared again when Chrome next starts
  }
  /** A place for one more tab: free, or taken from the one nobody has seen the longest. */
  function room(asking) {
    const open = [...views].filter((v) => v !== asking && (v.tab || v.opening));
    if (open.length < cap) return true;
    const unseen = open.filter((v) => v.tab && !v.visible).sort((a, b) => a.unseenSince - b.unseenSince)[0];
    unseen?.drop();
    return Boolean(unseen);
  }
  const wake = () => { for (const v of views) if (v.visible && !v.tab) void v.ensure(); };

  /** One window of Void looking at one page. `out` takes pictures as bytes and news as text. */
  function view(out) {
    const me = {
      url: null, w: 800, h: 600, scale: 1, visible: false, focused: false, unseenSince: Date.now(), tab: null, opening: null,
      state: { url: "", title: "", loading: false, problem: null, canBack: false },
    };
    let casting = false, pictures = [], down = false, closed = false, queue = Promise.resolve();
    const tell = (news = {}) => { Object.assign(me.state, news); if (!closed) out(JSON.stringify({ type: "state", ...me.state })); };
    const page = (method, params) => me.tab?.b.send(method, params, me.tab.s).catch(() => {});
    /** One change to the tab after another, so that a size and a picture do not cross. */
    const next = (f) => (queue = queue.then(f).catch((err) => log(`[tabs] ${err.message}`)));

    const stop = async () => { if (casting) { casting = false; pictures = []; await page("Page.stopScreencast"); } };
    const cast = async () => {
      await stop();
      // A page nobody sees stops drawing, which is what costs: its window is minimized. Its timers and lines go on.
      if (me.tab) await bounds({ windowState: me.visible ? "normal" : "minimized" }).catch(() => {});
      // Just after a navigation the new page is not yet the one Chrome looks at, and it refuses: asked again shortly.
      for (let wait = 20; me.visible && me.tab; wait *= 2) {
        casting = true;
        try {
          return void await me.tab.b.send("Page.startScreencast", { format: "jpeg", quality: 80, maxWidth: Math.round(me.w * me.scale), maxHeight: Math.round(me.h * me.scale) }, me.tab.s);
        } catch (err) {
          casting = false;
          if (wait > 1000) return log(`[tabs] no pictures: ${err.message}`);
          await Bun.sleep(wait);
        }
      }
    };
    const bounds = async (to) => {
      const { windowId } = await me.tab.b.send("Browser.getWindowForTarget", { targetId: me.tab.targetId });
      await me.tab.b.send("Browser.setWindowBounds", { windowId, bounds: to });
    };
    const fit = async () => {
      await bounds({ windowState: "normal" }); // a minimized window takes no size
      await bounds({ width: me.w, height: me.h });
      await page("Emulation.setDeviceMetricsOverride", { width: me.w, height: me.h, deviceScaleFactor: me.scale, mobile: false });
    };
    const size = (m) => {
      me.w = Math.round(number(m.w, 100, 2560, me.w));
      me.h = Math.round(number(m.h, 100, 1600, me.h));
      me.scale = number(m.scale, 0.25, factor, me.scale);
    };

    async function onPage({ method, params }) {
      if (method === "Page.screencastFrame") {
        if (!casting) return;
        pictures.push(params.sessionId); // Chrome is answered only when the window has drawn it
        out(Buffer.from(params.data, "base64"));
      } else if (method === "Page.frameStartedLoading" && params.frameId === me.tab?.targetId) tell({ loading: true });
      else if (method === "Page.frameStoppedLoading" && params.frameId === me.tab?.targetId) {
        await history();
        tell({ loading: false });
        if (!casting) next(cast); // a page slow to take over was given up on: by now it has
      }
      else if (method === "Page.navigatedWithinDocument" && params.frameId === me.tab?.targetId) { me.url = params.url; tell({ url: params.url }); await history(); }
      else if (method === "Page.frameNavigated" && !params.frame.parentId) {
        const { url, unreachableUrl } = params.frame, to = unreachableUrl || url;
        if (to === "about:blank") return;
        if (!pageUrl(to, ports)) {
          if (!unreachableUrl) await page("Page.navigate", { url: "about:blank" });
          return tell({ url: to, title: "", loading: false, problem: "refused" });
        }
        me.url = to;
        tell({ url: to, problem: unreachableUrl ? "unreachable" : null });
        if (unreachableUrl && local(to) && !(await listens(to))) down = true; // not there yet: loaded when it is
        await history();
        next(cast); // a new page may be drawn by another process
      } else if (method === "Page.windowOpen") {
        const url = pageUrl(params.url, ports);
        if (url) await page("Page.navigate", { url });
        else if (params.url !== "about:blank") tell({ problem: "refused" });
      } else if (method === "Page.javascriptDialogOpening") await page("Page.handleJavaScriptDialog", { accept: params.type === "beforeunload" });
      else if (method === "Inspector.targetCrashed") me.lost();
    }
    async function history() {
      const h = await page("Page.getNavigationHistory");
      if (h) tell({ title: h.entries[h.currentIndex]?.title || "", canBack: Boolean(pageUrl(h.entries[h.currentIndex - 1]?.url, ports)) });
    }

    me.ensure = () => (me.opening ||= (async () => {
      if (closed || me.tab || !me.url || !me.visible) return;
      me.opening = true; // counts towards the cap from here on
      if (!room(me)) return tell({ problem: "busy" });
      clearTimeout(idle);
      tell({ loading: true, problem: null });
      let b, targetId;
      try {
        b = await running();
        ({ targetId } = await b.send("Target.createTarget", { url: "about:blank", newWindow: true, width: me.w, height: me.h }));
        const { sessionId: s } = await b.send("Target.attachToTarget", { targetId, flatten: true });
        if (closed) return void b.send("Target.closeTarget", { targetId }).catch(() => {});
        me.tab = { b, targetId, s };
        b.sessions.set(s, (m) => void onPage(m));
        await page("Page.enable");
        await page("Page.setInterceptFileChooserDialog", { enabled: true }); // and no file is ever given
        await page("Emulation.setFocusEmulationEnabled", { enabled: true });
        await fit();
        await page("Page.navigate", { url: me.url });
        await next(cast); // only after the navigation does a tab give pictures
      } catch (err) {
        log(`[tabs] ${err.message}`);
        me.drop();
        tell({ loading: false, problem: chrome ? "gone" : "nobrowser" });
      }
    })().finally(() => { me.opening = null; rest(); }));

    me.titled = (title) => tell({ title });
    me.drop = () => {
      const tab = me.tab;
      me.tab = null;
      casting = false;
      pictures = [];
      if (!tab) return;
      tab.b.sessions.delete(tab.s);
      void tab.b.send("Target.closeTarget", { targetId: tab.targetId }).catch(() => {});
      rest();
    };
    me.lost = () => { if (me.tab) { me.tab = null; casting = false; pictures = []; tell({ loading: false, problem: "gone" }); } };

    // A server of this computer that goes away and comes back was restarted: its page is loaded again, unless the person is in it.
    let looking = false;
    const watch = setInterval(async () => {
      if (looking || !me.visible || !me.url || !local(me.url)) return;
      looking = true;
      const up = await listens(me.url);
      looking = false;
      if (closed) return;
      if (!up) { down = true; if (me.state.problem !== "gone") tell({ problem: "gone", loading: false }); return; }
      if (!down) return;
      if (me.focused && me.tab) { if (me.state.problem !== "restarted") tell({ problem: "restarted" }); return; }
      down = false;
      tell({ problem: null });
      if (me.tab) await page("Page.navigate", { url: me.url }); else void me.ensure();
    }, everyMs);

    const input = {
      pointer: (m) => {
        if (!["mousePressed", "mouseReleased", "mouseMoved"].includes(m.kind)) return;
        return page("Input.dispatchMouseEvent", { type: m.kind, x: number(m.x, 0, 1e5), y: number(m.y, 0, 1e5), modifiers: number(m.modifiers, 0, 15),
          button: ["left", "middle", "right"].includes(m.button) ? m.button : "none", buttons: number(m.buttons, 0, 31), clickCount: number(m.clicks, 0, 3) });
      },
      wheel: (m) => page("Input.dispatchMouseEvent", { type: "mouseWheel", x: number(m.x, 0, 1e5), y: number(m.y, 0, 1e5), modifiers: number(m.modifiers, 0, 15),
        deltaX: number(m.dx, -5000, 5000, 0), deltaY: number(m.dy, -5000, 5000, 0) }),
      key: (m) => {
        const text = words(m.text, 4);
        return page("Input.dispatchKeyEvent", { type: m.down ? (text ? "keyDown" : "rawKeyDown") : "keyUp", key: words(m.key, 32), code: words(m.code, 32),
          windowsVirtualKeyCode: number(m.keyCode, 0, 255), modifiers: number(m.modifiers, 0, 15), ...(m.down && text && { text, unmodifiedText: text }) });
      },
      text: (m) => page("Input.insertText", { text: words(m.text, 100_000) }),
    };

    me.message = (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (!m || closed) return;
      if (m.type === "ack") { const frame = pictures.shift(); if (frame !== undefined) void page("Page.screencastFrameAck", { sessionId: frame }); return; }
      if (Object.hasOwn(input, m.type)) return void input[m.type](m);
      if (m.type === "open") {
        if (!browser) factor = Math.min(3, Math.max(2, Math.ceil(2 * number(m.dpr, 1, 2))));
        size(m);
        me.visible = m.visible !== false;
        me.url = pageUrl(m.url, ports);
        if (!me.url) return tell({ url: words(m.url), problem: "refused" });
        tell({ url: me.url });
        return void me.ensure();
      }
      if (m.type === "focus") me.focused = Boolean(m.focused);
      if (m.type === "size") { const was = `${me.w} ${me.h} ${me.scale}`; size(m); if (me.tab && was !== `${me.w} ${me.h} ${me.scale}`) next(async () => { await stop(); await fit(); await cast(); }); }
      if (m.type === "see") {
        const visible = Boolean(m.visible);
        if (visible === me.visible) return;
        me.visible = visible;
        if (!visible) { me.unseenSince = Date.now(); next(cast); wake(); }
        else if (me.tab) next(cast); else void me.ensure();
      }
      if (m.type === "back" && me.tab) void (async () => {
        const h = await page("Page.getNavigationHistory");
        const before = h?.entries[h.currentIndex - 1];
        if (before && pageUrl(before.url, ports)) await page("Page.navigateToHistoryEntry", { entryId: before.id });
      })();
      if (m.type === "reload") {
        if (!me.tab) return void me.ensure();
        if (me.state.problem) { tell({ problem: null }); void page("Page.navigate", { url: me.url }); } else void page("Page.reload");
      }
    };

    me.close = () => {
      if (closed) return;
      closed = true;
      clearInterval(watch);
      views.delete(me);
      me.drop();
      wake();
    };
    views.add(me);
    return me;
  }

  const atExit = () => { void browser?.then((b) => b.kill()); };
  process.once("exit", atExit);

  return {
    view,
    /** What a websocket of `/ws/tab` does. The caller has checked who asks. */
    socket: {
      open(ws) {
        ws.data.view = view((data) => ws.send(data));
        const { signedOut } = ws.data;
        if (signedOut?.aborted) ws.close();
        else signedOut?.addEventListener("abort", () => ws.close(), { once: true });
      },
      message(ws, msg) { ws.data.view?.message(String(msg)); },
      close(ws) { ws.data.view?.close(); },
    },
    status: async () => ({ pid: (await browser)?.proc.pid ?? null, tabs: holding().length }),
    async close() {
      process.off("exit", atExit);
      for (const v of [...views]) v.close();
      await close();
    },
  };
}
