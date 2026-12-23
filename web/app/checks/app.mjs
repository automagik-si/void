/**
 * Void as an app on a phone: a real Chrome at a phone's size, over https through a stand-in for `tailscale serve`, and the
 * made-up day of day.mjs. `bun web/app/checks/app.mjs`, after `bun run build` here. SHOTS=<folder> keeps pictures.
 * Not here: Android itself, its question to install and its gesture back: the page's own step back stands in for that.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CHROME, openChrome } from "./chrome.mjs";
import { openDay } from "./day.mjs";
import { serve } from "./serve.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const W = 360, H = 635, TYPING = 330, NAME = "void.example.test", dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-app-"));
let failed = 0, down = false, lines = 0;
const day = await openDay({ browser: false, async answer(url) {
  if (down) return new Response("", { status: 502 }); // as Tailscale answers while Void restarts
  if (url.pathname === "/api/matrix/events") lines++;
  if (url.pathname === "/auth/session") return new Response(null, { status: 204 });
  if (url.pathname === "/matrix/app/worker.js") return new Response(Bun.file(path.resolve(import.meta.dir, "../../matrix/app/worker.js")), { headers: { "Service-Worker-Allowed": "/matrix", "Cache-Control": "no-store" } });
  return null;
} });
const front = await serve({ name: NAME, to: day.url.port, who: () => "ada@example.test", dir }), AT = `https://${NAME}:${front.port}/matrix`;
const chrome = await openChrome({ width: W, height: H, args: [`--host-resolver-rules=MAP ${NAME} 127.0.0.1 , MAP * ~NOTFOUND , EXCLUDE 127.0.0.1`, "--ignore-certificate-errors"], remove: [dir] });
const { run, send } = chrome;
const js = (code) => run(`(async () => JSON.stringify(await (${code})))()`).then((v) => v && JSON.parse(v));
const soon = async (get, ok = Boolean, ms = 8000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await Bun.sleep(50); } };
const shot = (name) => (process.env.SHOTS ? chrome.shot(path.join(process.env.SHOTS, `app-${name}.png`)) : null);
const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const size = (height) => send("Emulation.setDeviceMetricsOverride", { width: W, height, deviceScaleFactor: 3, mobile: true });
const at = (sel) => js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility()), r = e?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, text: e.innerText } : null; })()`);
/** Where it stands once it rested for a quarter of a second: what comes moves what is there a tenth of a second later, and nobody's finger is that fast. */
const still = async (sel) => { let was = "", since = 0; return soon(async () => { const r = await at(sel), now = JSON.stringify(r); if (now !== was) { was = now; since = Date.now(); } return r && Date.now() - since >= 250 ? r : null; }); };
const tap = async (sel) => { const r = await still(sel); if (!r) return r; await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: r.x + r.w / 2, y: r.y + Math.min(r.h / 2, 60) }] }); await Bun.sleep(40); await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await Bun.sleep(500); return r; };
const there = () => soon(() => js(`Boolean(document.body?.classList.contains("field-open") && document.querySelector(".va") && document.querySelector("#cs-input") && !document.querySelector("#app-start"))`));
const load = async () => { await chrome.go("about:blank"); await Bun.sleep(200); await chrome.go(AT); return there(); };
/** The browser's question, made up: the real one needs a phone. */
const question = () => run(`(() => { const e = new Event("beforeinstallprompt", { cancelable: true }); e.prompt = () => { window.asked = true; }; e.userChoice = new Promise((done) => { window.choose = (outcome) => done({ outcome }); }); dispatchEvent(e); window.kept = e.defaultPrevented; })()`);
const agent = (userAgent) => send("Emulation.setUserAgentOverride", { userAgent });
const ANDROID = "Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Mobile Safari/537.36", SAMSUNG = ANDROID.replace("Chrome/", "SamsungBrowser/31.0 Chrome/");

try {
  await size(H);
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await agent(ANDROID);

  // ---- The first moment ----
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `addEventListener("DOMContentLoaded", () => { const s = document.getElementById("app-start"), i = s?.querySelector("img"); window.first = s && { seen: s.checkVisibility(), src: i.getAttribute("src"), h: s.offsetHeight, bar: document.querySelector("[name=theme-color]").content }; });` });
  await chrome.go(AT);
  const ok = await there(), first = await js("window.first");
  await check("the ship is there from the first moment, over the whole page, until the cards are", ok && first?.seen && first.h === H && /icon-192/.test(first.src) && first.bar === "#fffefc", [ok, first]);
  await shot("open");

  // ---- What a browser wants before it installs a page ----
  const manifest = (await send("Page.getAppManifest")).result, app = JSON.parse(manifest.data ?? "{}");
  await check("the browser reads the app's name, start and icons without a complaint", !manifest.errors.length && app.name === "Void" && app.start_url === "/matrix" && app.display === "standalone" && app.icons.length === 3, manifest);
  const missing = (await send("Page.getInstallabilityErrors")).result.installabilityErrors.filter((e) => e.errorId !== "not-from-secure-origin"); // the certificate here is made up
  await check("and would install it", missing.length === 0, missing);
  const worker = await soon(() => js(`navigator.serviceWorker.getRegistration("/matrix").then((r) => r?.active && { scope: new URL(r.scope).pathname, state: r.active.state, holds: Boolean(navigator.serviceWorker.controller) })`), (w) => w?.state === "activated" && w.holds);
  await check("the worker is there for this page alone, and keeps nothing", worker?.scope === "/matrix" && (await js("caches.keys()")).length === 0, worker);

  // ---- It feels like an app ----
  const feel = await js(`(() => { const s = (e) => getComputedStyle(e); return { pull: s(document.documentElement).overscrollBehaviorY, zoom: s(document.body).touchAction, flash: s(document.querySelector(".va")).webkitTapHighlightColor, meta: document.querySelector("meta[name=viewport]").content, wide: document.documentElement.scrollWidth }; })()`);
  await check("no pull, no zoom of the page, no flash, the whole screen, a keyboard that covers nothing", feel.pull === "none" && feel.zoom === "pan-x pan-y" && feel.flash === "rgba(0, 0, 0, 0)" && /viewport-fit=cover/.test(feel.meta) && /resizes-content/.test(feel.meta) && feel.wide <= W, feel);
  await run(`document.querySelector("#btn-theme").click()`);
  await check("the phone's bar is dark at night", (await js(`document.querySelector("[name=theme-color]").content`)) === "#14121f", await js(`document.querySelector("[name=theme-color]").content`));
  await load();
  await check("and it opens again as it was left", (await js("window.first.bar")) === "#14121f" && (await js(`document.documentElement.dataset.theme ?? "night"`)) === "night" && (await js(`document.querySelector("#btn-theme").textContent`)) === "Day", await js("window.first"));
  await run(`document.querySelector("#btn-theme").click()`);

  // ---- The way back closes what is open ----
  const chat = () => js(`!document.querySelector("#copilot-strip").classList.contains("small")`), room = () => js(`document.querySelector("#void-room").hasAttribute("data-open")`), card = () => at('.va[data-form="opened"]');
  const back = async () => { await run("history.back()"); await Bun.sleep(500); }, steps = () => js("history.state?.voidDepth ?? 0");
  await run(`VoidField.read(document.querySelector('.va:is([data-form="short"], [data-form="line"])').dataset.id)`);
  await Bun.sleep(900);
  await tap('.va[data-form="short"] .vt-behind, .va[data-form="line"] .vt-behind');
  await Bun.sleep(900);
  const both = [Boolean(await card())];
  await tap(".va[data-form=opened] h2 button");
  both.push(await chat(), await steps());
  await back();
  const one = [await chat(), Boolean(await card()), await steps()];
  await back();
  await check("back closes the chat first, then the card it was opened from, and stays in Void", both.join() === "true,true,2" && one.join() === "false,true,1" && !(await card()) && (await steps()) === 0 && (await js("location.href")) === AT, [both, one, await card(), await steps()]);
  await run(`document.querySelector("#btn-workbench").click()`); await Bun.sleep(200);
  const bench = await steps();
  await back();
  await check("and what the page opens by itself", bench === 1 && !(await js(`document.body.hasAttribute("data-workbench")`)), bench);
  await run(`document.querySelector(".rm-handle").click()`); await Bun.sleep(400);
  const shared = await room();
  await run(`document.querySelector("#void-room .cs-fold").click()`); await Bun.sleep(500);
  await check("closed by its own button, no empty step back stays behind", shared && !(await room()) && (await steps()) === 0, [shared, await room(), await steps()]);

  // ---- A new version lands (web/matrix/update.js) ----
  const { result: { identifier: watching } } = await send("Page.addScriptToEvaluateOnNewDocument", { source: `addEventListener("DOMContentLoaded", () => setTimeout(() => { window.veil = Boolean(document.querySelector("#app-start")); }))` });
  const lands = async () => { await run("window.older = true"); await run("VoidUpdate.leave() || location.reload()"); await soon(() => js("!window.older && typeof window.veil === 'boolean'")); await there(); await Bun.sleep(900); return js("[window.veil, performance.getEntriesByType('navigation')[0].type]"); };
  const calm = await lands(), length = await js("history.length");
  await run(`document.querySelector(".rm-handle").click()`); await Bun.sleep(400);
  const under = await steps(), busy = await lands();
  await check("a new version comes without the ship of the first moment, and with something open it leaves no step back behind", !calm[0] && !busy[0] && under === 1 && busy[1] === "reload" && (await steps()) === 0 && (await js("history.length")) <= length + 1 && (await js("location.href")) === AT, [calm, under, busy, await steps(), length, await js("history.length")]);
  await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: watching });

  // ---- It opens where one left ----
  await tap("#cs-input");
  await size(TYPING);
  await chrome.type("Half a thought");
  await Bun.sleep(300);
  const field = await at("#cs-input");
  await check("the keyboard does not push the page away", field.b <= TYPING && (await js("[scrollY, visualViewport.offsetTop]")).join() === "0,0", field);
  await size(H);
  await run("document.activeElement.blur()");
  const cards = await js(`[...document.querySelectorAll(".va")].sort((a, b) => a.getBoundingClientRect().y - b.getBoundingClientRect().y).map((e) => e.dataset.id)`);
  await run(`VoidField.read(${JSON.stringify(cards[4])})`);
  await Bun.sleep(1200);
  await chrome.go("about:blank");
  await Bun.sleep(300);
  // Swiped away: the app begins without its session storage.
  const { result: { identifier } } = await send("Page.addScriptToEvaluateOnNewDocument", { source: `if (location.protocol === "https:") sessionStorage.clear()` });
  await chrome.go(AT);
  await there();
  await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  const wide = await js(`document.querySelector('.va[data-id="${cards[4]}"]').getBoundingClientRect().width`);
  await check("it is there at once, without a flight", wide > W - 40, wide);
  await Bun.sleep(1200);
  const place = await js(`document.querySelector('.va[data-id="${cards[4]}"]').getBoundingClientRect().y`);
  await check("swiped away and opened again it has the unsent words, and the card they were at", (await js(`document.querySelector("#cs-input").value`)) === "Half a thought" && place > 40 && place < 120, [await js(`document.querySelector("#cs-input").value`), place]);

  // ---- Without a line ----
  await run(`window.sameLoad = true`);
  await send("Network.enable");
  const offline = (off) => send("Network.emulateNetworkConditions", { offline: off, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await offline(true);
  await run(`document.querySelector("#cs-form").requestSubmit()`);
  const says = await soon(() => js(`document.querySelector(".un-failed")?.innerText`));
  await check("words sent without a line are back in the field, and it says so", /Your words are still here/.test(says) && (await js(`document.querySelector("#cs-input").value`)) === "Half a thought", [says, await js(`document.querySelector("#cs-input").value`)]);
  await shot("offline");
  const before = lines;
  await offline(false);
  await run(`dispatchEvent(new Event("online"))`);
  await soon(() => lines > before);
  await run(`document.querySelector("#cs-form").requestSubmit()`);
  await soon(() => day.sent.length);
  await check("with the line back they go out, and the page was not loaded again", lines > before && day.sent.at(-1)?.text === "Half a thought" && (await js("window.sameLoad ?? null")) === true, [before, lines, day.sent]);
  await check("nothing waits to be sent any more", await soon(() => js(`!Object.keys(sessionStorage).some((k) => k.startsWith("void.sending:"))`)), await js(`Object.entries(sessionStorage).filter(([k]) => k.startsWith("void.sending:"))`));

  down = true;
  await chrome.go("about:blank");
  await chrome.go(AT);
  const told = await soon(() => js("document.body.innerText"), (t) => /cannot be reached/.test(t), 15_000);
  await check("opened while Void does not answer it says so, in place of the browser's error", /Void cannot be reached/.test(told), told);
  await shot("away");
  down = false;
  await check("and Void comes back by itself", await soon(there, Boolean, 15_000));

  // ---- Installing it ----
  const entry = () => js(`(() => { const e = document.querySelector("#app-install"); return e.hidden ? null : e.innerText || e.textContent; })()`);
  await check("behind one's picture stands how it is done, and no line over the chat yet", /open the browser's menu and press Add to Home screen/.test(await entry()) && !(await at("#app-offer")), await entry());
  if (await chat()) await tap(".cs-fold");
  await question();
  const line = await soon(() => at("#app-offer")), strip = await at("#copilot-strip"), yes = await at("#app-offer .yes"), no = await at("#app-offer button:last-child");
  await check("once, at the first visit, one line offers it over the chat, with buttons for a finger", /^Void as an app\s+Install\s+Not now$/.test(line?.text) && line.b <= strip.y && line.h < 60 && yes.h >= 44 && no.h >= 44 && (await js("window.kept")), [line, strip, yes, no]);
  await shot("offer");
  await tap("#app-offer button:last-child");
  const gone = Boolean(await soon(async () => !(await at("#app-offer"))));
  await load(); await question(); await Bun.sleep(200);
  await check("after Not now it is gone for good, and stays behind one's picture", gone && !(await at("#app-offer")) && (await entry()) === "Install Void on this phone", [gone, await entry()]);
  await tap("#inspect-author");
  const own = await at("#app-install button");
  await shot("picture");
  await run(`document.querySelector("#app-install").scrollIntoView({ block: "center" })`);
  await tap("#app-install button");
  await check("a press there asks the browser's own question", own?.h >= 44 && (await js("window.asked")) === true, own);
  await run(`dispatchEvent(new Event("appinstalled")); choose("accepted"); document.querySelector("#profile-panel").hidePopover()`);
  await load(); await question(); await Bun.sleep(200);
  await check("installed, it is offered nowhere", !(await at("#app-offer")) && !(await entry()), await entry());
  await run(`localStorage.removeItem("void.app.installed"); localStorage.removeItem("void.app.said")`);
  await agent(SAMSUNG);
  await load(); await question();
  const words = await soon(() => at("#app-offer"));
  await check("Samsung Internet is told the way that works, and it fits", /open it in Chrome/.test(words?.text) && words.x >= 8 && words.x + words.w <= W - 8 && words.h < 230 && /open it in Chrome/.test(await entry()), words);
  await shot("samsung");

  // ---- Signed out, nothing of theirs stays ----
  await run(`(() => { const f = document.querySelector("#logout"); f.addEventListener("submit", (e) => e.preventDefault()); f.requestSubmit(); })()`);
  await chrome.go("about:blank"); await Bun.sleep(200);
  down = true; await chrome.go(AT); await soon(() => js("document.body.innerText"), (t) => /cannot be reached/.test(t), 15_000);
  await check("signed out, the phone keeps no words", (await js(`localStorage.getItem("void.app.left")`)) === null, await js(`localStorage.getItem("void.app.left")`));
  await check("the page had no errors", !chrome.errors.length, chrome.errors.slice(0, 3));
} finally { await chrome.close(); front.close(); day.close(); }
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
