/** Chrome without a window, driven over its own protocol. Frames of another process are followed, too. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CHROME = process.env.CHROME || ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"].map((n) => Bun.which(n)).find(Boolean) || null;

/** Ends what is left of the Chrome that writes into `dir`, and only then removes: its helpers write on after it has ended. */
function sweep(dir, remove = []) {
  const theirs = () => { try { return fs.readdirSync("/proc").filter((p) => { try { return /^\d+$/.test(p) && fs.readFileSync(`/proc/${p}/cmdline`, "utf8").includes(`--user-data-dir=${dir}`); } catch { return false; } }); } catch { return []; } };
  for (let left = theirs(), i = 0; left.length && i < 200; left = theirs(), i++) {
    for (const pid of left) try { process.kill(Number(pid), "SIGKILL"); } catch { /* it has ended */ }
    Bun.sleepSync(25);
  }
  for (const path of [dir, ...remove]) try { fs.rmSync(path, { recursive: true, force: true }); } catch { /* the next one still goes */ }
}
// Run by itself, this file waits for the check that started it to end, however it ends, and then sweeps.
if (import.meta.main) {
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => {});
  await Bun.stdin.text();
  sweep(process.argv[2], process.argv.slice(3));
}

/** `view`: what Void shows on a phone. Empty: what everybody gets (world.tsx). Most checks were made for the list of cards. */
export async function openChrome({ width = 1200, height = 900, args = [], remove = [], view = process.env.PHONE_VIEW ?? "list" } = {}) {
  // Chrome leaves folders behind in TMPDIR, so that is this one, too. The name is short: there is a socket in them, whose whole path has 107 letters at most.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vc-"));
  // Another program sweeps: one that is killed or hung up on runs nothing more of its own. Its input closes either way.
  const sweeper = spawn(process.execPath, [import.meta.path, dir, ...remove], { stdio: ["pipe", "ignore", "ignore"], detached: true });
  sweeper.unref();
  sweeper.stdin.unref?.();
  const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--hide-scrollbars", `--window-size=${width},${height}`, ...args, "about:blank"], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, TMPDIR: dir } });
  const address = await new Promise((done, failed) => {
    let said = "";
    chrome.stderr.on("data", (d) => { const m = /ws:\/\/\S+/.exec((said += d)); if (m) done(m[0]); });
    chrome.on("exit", () => failed(new Error(`Chrome ended: ${said.slice(-300)}`)));
  });
  const ws = new WebSocket(address);
  await new Promise((done) => { ws.onopen = done; });
  let n = 0;
  const asked = new Map(), sessions = new Map(), errors = [], logged = []; // logged: what frames and workers wrote to the console
  const send = (method, params = {}, sessionId) => new Promise((done) => { const id = ++n; asked.set(id, done); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  const follow = (sessionId) => Promise.all([send("Runtime.enable", {}, sessionId), send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId)]);
  ws.onmessage = ({ data }) => {
    const d = JSON.parse(data);
    if (d.id) { asked.get(d.id)?.(d); asked.delete(d.id); }
    else if (d.method === "Target.attachedToTarget") { const { sessionId, targetInfo } = d.params; sessions.set(sessionId, { type: targetInfo.type, contexts: new Map() }); void follow(sessionId); }
    else if (d.method === "Target.detachedFromTarget") sessions.delete(d.params.sessionId);
    else if (d.method === "Runtime.executionContextCreated") sessions.get(d.sessionId)?.contexts.set(d.params.context.id, d.params.context);
    else if (d.method === "Runtime.executionContextDestroyed") sessions.get(d.sessionId)?.contexts.delete(d.params.executionContextId);
    else if (d.method === "Runtime.executionContextsCleared") sessions.get(d.sessionId)?.contexts.clear();
    else if (d.method === "Runtime.consoleAPICalled") logged.push(String(d.params.args[0]?.value));
    else if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
  };
  const { result: { targetInfos } } = await send("Target.getTargets");
  const { targetId } = targetInfos.find((t) => t.type === "page"), { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sessionId);
  if (view) await send("Page.addScriptToEvaluateOnNewDocument", { source: `try { if (!localStorage.getItem("check.view")) { localStorage.setItem("check.view", "yes"); localStorage.setItem("void.phone", ${JSON.stringify(view)}); } } catch {}` }, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
  const run = async (expression, session = sessionId, contextId, ms = 4000) => {
    const r = await Promise.race([send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, ...(contextId && { contextId }) }, session), new Promise((done) => setTimeout(done, ms, null))]);
    if (!r) return undefined;
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
    return r.result?.result?.value;
  };
  return {
    errors, logged, run,
    /** For who looks for a fault: which frames answer, and which threads of the browser are busy. */
    where: async () => {
      const seen = [];
      for (const [session, s] of [...sessions]) if (s.type !== "worker") for (const c of [...s.contexts.values()]) {
        const began = Date.now(), v = await run("document.readyState + ' ' + document.body?.innerText.length + ' ' + document.documentElement.childElementCount", session, c.id, 3000).catch((x) => `error ${x.message}`);
        seen.push(`${s.type} ${c.origin}: ${v ?? "no answer"} (${Date.now() - began} ms)`);
      }
      const all = Bun.spawnSync(["ps", "-eo", "pid,ppid"]).stdout.toString().split("\n").map((l) => l.trim().split(/\s+/).map(Number)), mine = new Set([chrome.pid]);
      for (let i = 0; i < 4; i++) for (const [pid, above] of all) if (mine.has(above)) mine.add(pid);
      const busy = Bun.spawnSync(["top", "-H", "-b", "-n", "2", "-d", "1", "-w", "200", ...[...mine].slice(0, 20).flatMap((p) => ["-p", String(p)])]).stdout.toString().split("top - ").at(-1).split("\n").slice(6).filter((l) => Number(l.trim().split(/\s+/)[8]) > 5).slice(0, 12);
      return `${seen.join("\n")}\nworkers known: ${[...sessions.values()].filter((s) => s.type === "worker").length}\n${busy.join("\n")}`;
    }, send: (method, params) => send(method, params, sessionId),
    /** Another tab, open at an address like this. */
    tab: async (like) => {
      const found = (await send("Target.getTargets")).result.targetInfos.find((t) => t.type === "page" && like.test(t.url));
      if (!found) return null;
      const { result: { sessionId: its } } = await send("Target.attachToTarget", { targetId: found.targetId, flatten: true });
      return { run: (expression) => run(expression, its), go: (url) => send("Page.navigate", { url }, its) };
    },
    go: async (url) => { await send("Page.navigate", { url }, sessionId); },
    /** Runs in every frame that is not the page, also one of the same site, which the browser runs beside the page, and gives all answers. */
    frames: async (expression) => {
      const all = [];
      for (const [session, s] of [...sessions]) if (s.type !== "worker") for (const c of [...s.contexts.values()]) if (c.auxData?.isDefault && c.auxData.frameId !== targetId) all.push(run(expression, session, c.id, 1500).catch(() => undefined));
      return (await Promise.all(all)).filter((v) => v !== undefined);
    },
    mouse: (type, x, y, more = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "none", ...more }, sessionId),
    click: async (x, y) => { for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 }, sessionId); },
    type: (text) => send("Input.insertText", { text }, sessionId),
    key: async (key, code = key, text) => { for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code, ...(type === "keyDown" && text && { text }), windowsVirtualKeyCode: { Enter: 13, Escape: 27 }[key] ?? 0 }, sessionId); },
    shot: async (file) => { const r = await send("Page.captureScreenshot", { format: "png" }, sessionId); fs.writeFileSync(file, Buffer.from(r.result.data, "base64")); },
    async close() {
      ws.close();
      const gone = new Promise((done) => chrome.once("exit", done));
      chrome.kill();
      await gone;
      sweep(dir);
    },
  };
}
