/**
 * The world view of a phone (web/app/src/world.tsx), by finger: a real Chrome that takes itself for a phone, and the made-up day of day.mjs.
 * `bun web/app/checks/phone-world.mjs`, after `bun run build` here. SHOTS=<folder> keeps pictures. phone.mjs checks the list of cards, for who prefers it.
 */
import fs from "node:fs";
import os from "node:os";
import { CHROME } from "./chrome.mjs";
import { openDay } from "./day.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const W = 360, H = 700;
let failed = 0, kept = 0;
const { chrome, open, until, say, things, sent, close } = await openDay({ width: W, height: H, view: "" });
const { run, send } = chrome;
const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${String(++kept).padStart(2, "0")}-${name}.png`) : null);
const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const js = (code) => run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
const soon = async (get, ok = Boolean, ms = 5000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await Bun.sleep(50); } };
const put = (id, title, data) => things.tool("thing_put", { id, kind: "task", data: { title, state: "now", ...data } }, "copilot");

// ---- Where one is, and the hand ----
const now = () => js(`(() => { const row = document.querySelector(".pw-row"); if (!row) return null;
  const place = row.children[Math.round(row.scrollLeft / row.clientWidth)], list = place?.querySelector(".pw-room"), page = [...list?.children ?? []].findLast((p) => p.offsetTop <= list.scrollTop + list.clientHeight * .45), head = page?.querySelector("h2")?.getBoundingClientRect();
  return { room: place?.dataset.room, card: page?.querySelector(".va")?.getAttribute("aria-label") ?? page?.innerText, left: row.scrollLeft, top: list?.scrollTop, y: head && Math.round(head.top), says: document.querySelector("#copilot-strip.small .cs-line")?.innerText.replace(/\\s+/g, " "), far: document.querySelector(".pw").hasAttribute("data-far"), map: !document.querySelector(".pw-map").inert }; })()`);
/** Nothing moves any more. */
const still = async () => { let before = ""; await soon(async () => { const at = JSON.stringify([await now(), await js(`document.querySelectorAll("canvas.va-poof").length`)]), same = at === before; before = at; await Bun.sleep(140); return same; }); return now(); };
const at = (t, type, ...points) => send("Input.dispatchTouchEvent", { type, timestamp: t, touchPoints: points.map(([x, y], id) => ({ x, y, id, radiusX: 9, radiusY: 9 })) });
let moved = 0;
const tap = async (x, y) => { await Bun.sleep(Math.max(0, 400 - (Date.now() - moved))); await at(undefined, "touchStart", [x, y]); await Bun.sleep(30); await at(undefined, "touchEnd"); await Bun.sleep(120); };
/** Each finger along its line, a tenth of a second by its own clock; `held` is asked before it lets go. */
async function swipe(lines, held) {
  const t = Date.now() / 1000, k = (i) => lines.map(([[x, y], [a, b]]) => [x + ((a - x) * i) / 8, y + ((b - y) * i) / 8]);
  await at(t, "touchStart", ...k(0));
  for (let i = 1; i <= 8; i++) await at(t + i * 0.012, "touchMove", ...k(i));
  await held?.();
  await at(t + 0.108, "touchEnd");
  moved = Date.now();
  return still();
}
const beside = (held) => swipe([[[310, 330], [70, 330]]], held), back = () => swipe([[[70, 330], [310, 330]]]), up = () => swipe([[[180, 520], [180, 260]]]);
const pinch = () => swipe([[[50, 250], [150, 330]], [[310, 470], [210, 390]]]);
const box = (sel) => js(`(() => { const r = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility())?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; })()`);
const press = async (sel) => { const b = await soon(() => box(sel)); if (b) await tap(b.x + b.w / 2, b.y + b.h / 2); return still(); };
const begin = async (query = "") => { await open(query); await soon(() => js(`document.querySelectorAll(".va").length`), (n) => n >= 8); await Bun.sleep(900); return still(); };

try {
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });

  // ---- What a phone shows ----
  const view = () => js(`({ world: Boolean(document.querySelector(".pw")), list: document.querySelector(".pf-viewport").checkVisibility({ visibilityProperty: true }) && document.querySelectorAll(".pf-viewport .va").length, on: document.documentElement.dataset.phone ?? null, address: location.search })`);
  await begin();
  await check("everybody gets this view, without asking", (await view()).world && !(await view()).list, await view());
  await begin("?phone=list");
  await check("who asks for the list of cards gets it, and the address is clean", !(await view()).world && (await view()).list >= 8 && !(await view()).on && (await view()).address === "" && !(await js(`Boolean(document.querySelector(".pw-ship, [data-matter]"))`)), await view());
  await begin();
  await check("and this browser remembers it", !(await view()).world, await view());
  let here = await begin("?phone=world");
  await check("the other link leads back", (await view()).world && !(await view()).list && (await view()).address === "", await view());
  await run(`localStorage.setItem("void.phone", "world")`); here = await begin();
  await check("a browser that asked for this view before has it still", (await view()).world, await view());

  // ---- What one sees first ----
  await check("it opens on the card that matters, and the ship says why", here.room === "Family" && here.card === "The photos of the summer" && here.says === "Ready for your yes Then 2 more", here);
  await check("the ship is there, and one field", (await box(".pw-ship"))?.w >= 60 && (await box("#cs-input"))?.w > 100, [await box(".pw-ship"), await box("#cs-input")]);
  const order = await js(`[...document.querySelectorAll(".pw-place")].map((p) => [p.dataset.room, ...[...p.querySelectorAll(".va")].map((c) => c.getAttribute("aria-label"))])`);
  const line = await js(`fetch("/api/canvas").then((r) => r.json())`).catch(() => null);
  await check("the projects stand beside each other, each with all of its cards", order.map(([name]) => name).join() === "Family,Travel,House,Reforma da casa da praia,Other" && order.flatMap(([, ...cards]) => cards).length === 11 && order[0].slice(1, 3).join() === "The photos of the summer,A table for Sunday", [order, line]);
  await shot("open");
  await run(`window.frames_ = 0; { const ask = requestAnimationFrame; window.requestAnimationFrame = (f) => { frames_++; return ask(f); }; }`);
  await Bun.sleep(2500);
  const idle = await js(`({ frames: frames_, moves: document.getAnimations().filter((a) => a.playState === "running" && a.timeline === document.timeline).map((a) => a.animationName ?? a.effect.target.className) })`);
  await check("nothing moves by itself, and nothing is drawn", idle.frames <= 2 && !idle.moves.length, idle);

  // ---- One finger ----
  let on = 0;
  here = await beside(async () => { await Bun.sleep(80); on = (await now()).left; });
  await check("the pages stay on the finger, and the next project comes", Math.abs(on - 240) <= 20 && here.room === "Travel" && here.left === W, [on, here]);
  await check("elsewhere the ship names the card that matters, and why", here.says === "The photos of the summer Ready for your yes", here);
  here = await beside();
  const first = here.card;
  here = await up();
  await check("up: the next card of this project", here.room === "House" && here.card !== first, [first, here]);
  here = await back();
  here = await beside();
  await check("a project is found again as one left it", here.room === "House" && here.card !== first, here);
  here = await press(".cs-line[data-matter]");
  await check("a press on what the ship says leads there", here.card === "The photos of the summer" && here.room === "Family", here);
  await Bun.sleep(2200);

  // ---- A long card ----
  await put("photos", "The photos of the summer", { project: "Family", done_at: new Date().toISOString(), report: "Every day has its own page, and each page says who was there. ".repeat(30), results: ["Every photo in one place", "Sorted by day"].map((text) => ({ text, state: "checked" })) });
  await soon(() => js(`document.querySelector(".pw-page").offsetHeight`), (h) => h > 1200);
  here = await still();
  const long = await js(`document.querySelector(".pw-page").offsetHeight`), stops = [];
  for (let i = 0; i < 16 && here.card === "The photos of the summer"; i++) { here = await swipe([[[180, 520], [180, 370]]]); stops.push(Math.round(here.top)); }
  const end = await js(`(() => { const l = document.querySelector(".pw-room"), p = l.firstElementChild; return p.offsetHeight - l.clientHeight; })()`);
  await check("a long card is read on under the finger, and only then the next one comes", long > 1200 && stops.length >= 3 && here.card === "A table for Sunday" && stops.at(-2) >= end - 20, { long, stops, end });

  // ---- What comes and goes while somebody looks ----
  const before = await still();
  await put("urgent", "A bill to pay today", { project: "Family", done_at: new Date().toISOString(), important: true, report: "It is ready.", results: [{ text: "It is there", state: "checked" }] });
  await soon(() => js(`Boolean(document.querySelector('.va[aria-label="A bill to pay today"]'))`));
  here = await still();
  await check("a new card moves nothing of what one reads", here.card === before.card && Math.abs(here.y - before.y) <= 1, [before, here]);
  await put("table", "A table for Sunday", { project: "House", state: "you", ask: { text: "At the window, or outside by the water?" } });
  await soon(async () => (await now()).room === "House");
  await Bun.sleep(300);
  here = await still();
  await check("a card that belongs to another project now takes along who reads it", here.card === before.card && here.room === "House", here);
  await things.tool("thing_remove", { id: "table" }, "copilot");
  await soon(() => js(`Boolean(document.querySelector(".pw-gone"))`));
  here = await still();
  await check("a card that goes while one looks at it leaves its place, and says so", here.card === "This is not here any more." && here.room === "House", here);
  await up();
  here = await swipe([[[180, 260], [180, 520]]]);
  await check("and is gone once one goes on", !(await js(`Boolean(document.querySelector(".pw-gone"))`)), here);

  // ---- Far away ----
  here = await pinch();
  await check("two fingers show all projects, each once", here.map && here.far && (await js(`[...document.querySelectorAll(".pw-map b")].filter((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top > 0; }).length`)) === 5, here);
  await shot("far");
  await run(`history.back()`);
  await soon(async () => !(await now()).far);
  await check("the phone's way back leads into the project again", !(await now()).far && (await now()).room === "House", await now());
  await Bun.sleep(300);
  await pinch();
  here = await press('.pw-map [data-to="Reforma da casa da praia"]');
  await check("a press dives into one", here.room === "Reforma da casa da praia" && !here.map && !here.far, here);
  here = await press(".pw-place:nth-child(4) .pw-name");
  await check("the name of a project shows all of them, too", here.map, here);
  await swipe([[[150, 330], [40, 200]], [[210, 390], [320, 520]]]);
  await check("and two fingers apart go into one", !(await now()).far, await now());

  // ---- The keyboard ----
  const size = (height) => send("Emulation.setDeviceMetricsOverride", { width: W, height, deviceScaleFactor: 2, mobile: true });
  await run(`VoidField.read(document.querySelector('.va[aria-label="The photos of the summer"]').dataset.id, true)`);
  await still();
  await run(`document.querySelector('.va[aria-label="The photos of the summer"] .vt-happy [type="button"]:not(.vt-yes)').click()`);
  await soon(() => js(`document.activeElement.matches(".vt-happy textarea")`));
  await size(400);
  await still();
  const field = await box(".vt-happy:focus-within"), dock = await js(`document.querySelector(".pw-ship").checkVisibility()`);
  await check("with the keyboard up, what one writes in a card and its button stay in sight", field?.y >= 52 && field.y + field.h <= 376 && !dock, [field, dock]);
  const enter = async () => { for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" && { text: "\r" }) }); };
  const low = (await box(".vt-happy textarea")).h;
  await chrome.type("The back"); await enter(); await chrome.type("page"); await still();
  const two = await box(".vt-happy:focus-within");
  await check("there the phone's Enter adds a line, and the field grows in sight", (await js(`document.activeElement.value`)) === "The back\npage" && (await box(".vt-happy textarea")).h > low + 15 && two.y >= 52 && two.y + two.h <= 376, [await js(`document.activeElement.value`), two]);
  await shot("card-two-lines");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await size(H);
  await still();

  // ---- Yes ----
  await run(`document.querySelector('.va[aria-label="The photos of the summer"] .vt-yes').scrollIntoView({ block: "center", behavior: "instant" })`);
  await still();
  await press('.va[aria-label="The photos of the summer"] .vt-yes');
  await soon(() => js(`!document.querySelector('.va[aria-label="The photos of the summer"]')`));
  await Bun.sleep(1500);
  here = await still();
  await check("after a yes the card is gone, and the next that needs the person is in front", ["A bill to pay today", "Escolher a cor da fachada com a vizinha do lado"].includes(here.card) && /yes|answer/.test(here.says), here);
  await Bun.sleep(1200);

  // ---- The ship and the talk ----
  say("copilot", "I looked at the roof. It needs four tiles.");
  await check("new words of Claude's stand in the line, before what waits", /I looked at the roof/.test(await soon(async () => (await now()).says, (t) => /roof/.test(t))), await now());
  await press(".pw-ship");
  await check("a press on the ship opens the talk", await soon(() => js(`!document.querySelector("#copilot-strip").classList.contains("small") && !document.querySelector(".pw-ship").checkVisibility()`)));
  await run(`history.back()`);
  await check("and the way back leads to the card", await soon(async () => (await now()).says && (await now()).card === here.card), await now());
  const one = (await box("#cs-input")).h, had = sent.length;
  await press("#cs-input");
  await size(400); await still();
  await chrome.type("Four tiles,"); await enter(); await chrome.type("and a ladder"); await still();
  const line2 = await box("#cs-input");
  await shot("line-two-lines");
  await check("in the line to Claude, too, Enter adds a line over the keyboard, and sends nothing", sent.length === had && (await js(`document.getElementById("cs-input").value`)) === "Four tiles,\nand a ladder" && line2.h > one + 15 && line2.y >= 0 && line2.y + line2.h <= 400, [sent.length - had, line2]);
  await press(".cs-send-btn");
  await soon(() => sent.length > had);
  await check("the button sends both lines, and the field is one line again", sent.at(-1)?.text === "Four tiles,\nand a ladder" && (await box("#cs-input")).h === one, [sent.at(-1), await box("#cs-input"), one]);
  await run("document.activeElement.blur()"); await size(H); await still();
  if (!(await js(`document.querySelector("#copilot-strip").classList.contains("small")`))) await run(`history.back()`);
  await soon(async () => (await now()).says);
  await run(`window.heard = []; document.getElementById("cs-mic-btn").addEventListener("click", (e) => { heard.push("mic"); e.stopImmediatePropagation(); }, true); document.getElementById("cs-form").addEventListener("submit", (e) => { heard.push("sent"); e.preventDefault(); e.stopImmediatePropagation(); }, true)`);
  const ship = await box(".pw-ship");
  await Bun.sleep(400);
  await at(undefined, "touchStart", [ship.x + ship.w / 2, ship.y + ship.h / 2]);
  await Bun.sleep(500);
  const held = await js("heard"), told = (await now()).says;
  await at(undefined, "touchEnd");
  await Bun.sleep(150);
  await check("held down it listens, let go it sends, and the chat stays closed", held.join() === "mic" && /listening/.test(told) && (await js("heard")).join() === "mic,sent" && Boolean((await now()).says), [held, await js("heard")]);

  await Bun.sleep(400);
  await at(undefined, "touchStart", [ship.x + ship.w / 2, ship.y + ship.h / 2]);
  await Bun.sleep(400);
  for (let i = 1; i <= 5; i++) await at(undefined, "touchMove", [ship.x + ship.w / 2, ship.y - i * 24]);
  await at(undefined, "touchEnd");
  await Bun.sleep(150);
  await check("drawn away before, nothing is sent", (await js("heard")).join() === "mic,sent,mic,mic", await js("heard"));

  // ---- Claude shows a card ----
  await beside(); await back();
  const reads = await still(), train = await js(`document.querySelector('.va[aria-label="The train to the coast"]').dataset.id`);
  await run(`VoidField.show({ card: ${JSON.stringify(train)} })`);
  here = await still();
  await check("a card that Claude shows does not pull away who just moved: the ship offers it", here.card === reads.card && here.says === "The train to the coast Claude shows you this", here);
  here = await press(".cs-line[data-matter]");
  await check("and a press leads there", here.card === "The train to the coast", here);
  await Bun.sleep(4600);
  await run(`VoidField.show({ card: document.querySelector('.va[aria-label="Shopping"]').dataset.id })`);
  await Bun.sleep(300);
  here = await still();
  await check("with nobody's hand on it the ship leads there by itself", here.card === "Shopping" && here.room === "Other", here);

  // ---- A card and its talk are one ----
  await run(`VoidField.read(${JSON.stringify(train)}, true)`);
  const floats = await still();
  await run(`window.ways = []; const go_ = Element.prototype.animate; Element.prototype.animate = function (k, o) { if (k[0]?.translate && !this.closest(".pw-ship")) ways.push([this.className, k[0].translate, k[1].translate]); return go_.call(this, k, o); }; 0`);
  await press('.va[aria-label="The train to the coast"] h2 button');
  const page = await soon(() => js(`document.querySelector("#copilot-strip:not(.small) .ow-card h2")?.innerText`));
  await soon(() => js("ways.length"), (n) => n >= 2);
  const ways = await js("ways");
  await check("a card goes up and is the head of its own page", page === "The train to the coast" && ways.some(([who, from]) => who === "ow-card" && from !== "0 0") && ways.some(([who, from]) => /pw-stand/.test(who) && from === "0 0"), [page, ways]);
  await run(`history.back()`);
  await Bun.sleep(400);
  here = await still();
  await check("and comes back to where it was", here.card === floats.card && here.y === floats.y && /Claude/.test(await js(`document.getElementById("cs-input").placeholder`)) && (await js("ways")).at(-1)[2] === "0 0", [floats, here, await js("ways")]);

  await press('.va[aria-label="The train to the coast"] h2 button');
  await put("train", "The train to the coast", { project: "Travel", done_at: new Date().toISOString(), report: "The seats are yours.", results: [{ text: "Two seats beside each other", state: "checked" }] });
  const seen = `${os.tmpdir()}/void-tickets-${process.pid}.png`;
  await chrome.shot(seen);
  await things.tool("proof", { id: "train", label: "The tickets", file: seen }, "copilot");
  fs.rmSync(seen, { force: true });
  await soon(() => js(`document.querySelector(".ow-card .vt-yes")?.scrollIntoView({ block: "center" }) ?? Boolean(document.querySelector(".ow-card .vt-yes"))`));
  await press(".ow-card .vt-yes");
  await soon(() => js(`!document.querySelector('.va[aria-label="The train to the coast"]')`));
  await Bun.sleep(1500);
  here = await still();
  await check("a yes on its page closes the page, and what waits next is in front", Boolean(here.says) && /yes|answer/.test(here.says) && here.room !== "Travel", here);

  // ---- Whoever wants no motion ----
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await run(`VoidField.read(document.querySelector('.va[aria-label="Shopping"]').dataset.id, true)`);
  await still();
  await soon(() => js(`!document.querySelector(".pw-ship i").getAnimations().length`)); // home again from the last way
  await run(`window.flew = 0; document.querySelector(".cs-line[data-matter]").click(); flew = document.getAnimations().filter((a) => a.timeline === document.timeline && a.playState === "running").map((a) => (a.animationName ?? a.transitionProperty ?? "ours") + " of " + a.effect.target?.className)`);
  const calm = await now();
  await check("asked for no motion, nothing flies and the card is simply there", !(await js("flew.length")) && calm.card !== "Shopping", [await js("flew"), calm]);
  await send("Emulation.setEmulatedMedia", { features: [] });

  // ---- The way back out ----
  await press("#inspect-author");
  const out = await js(`(() => { const b = [...document.querySelectorAll("#profile-panel button")].find((b) => /list of cards/.test(b.innerText)); b?.setAttribute("data-out", ""); return b?.getBoundingClientRect().height; })()`);
  await check("behind one's own picture stands the way back to the list", out >= 44, out);
  await run(`document.querySelector("[data-out]").click()`);
  await soon(async () => (await view()).list >= 8, Boolean, 9000);
  await check("it leads there, and that is remembered, too", !(await view()).world && (await view()).address === "" && (await begin(), !(await view()).world), await view());
  await press("#inspect-author");
  await run(`[...document.querySelectorAll("#profile-panel button")].find((b) => /one card at a time/i.test(b.innerText)).click()`);
  await soon(async () => (await view()).world, Boolean, 9000);
  await check("and from the list the same place leads here again", (await view()).world && (await begin(), (await view()).world), await view());
  await send("Emulation.setDeviceMetricsOverride", { width: 1300, height: 900, deviceScaleFactor: 1, mobile: false });
  await begin("?phone=world");
  await check("on a large screen the link changes nothing", !(await view()).world && !(await view()).on, await view());
  await check("no errors", !chrome.errors.length, chrome.errors);
} catch (e) { failed++; console.log(`FAIL ${e.stack}`); await shot("broken"); } finally { close(); }
console.log(failed ? `\n${failed} failed` : "\nall ok");
process.exit(failed ? 1 : 0);
