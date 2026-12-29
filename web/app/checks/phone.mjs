/**
 * Void on a phone, by finger: a real Chrome that takes itself for one, and a made-up day (day.mjs). The size is what a browser with its bars leaves (360 x 635, 330 over
 * the keyboard); SIZE=320x560 is another one.
 * `bun web/app/checks/phone.mjs`, after `bun run build` here. SHOTS=<folder> keeps pictures. An emulated phone is no phone.
 */
import path from "node:path";
import { CHROME } from "./chrome.mjs";
import { openDay } from "./day.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const [W, H] = (process.env.SIZE ?? "360x635").split("x").map(Number), TYPING = H - 305; // how much of it is left over the keyboard
let failed = 0, kept = 0;
/** The painter of the ships takes its 3D from the network, which a check does not have: this one paints a disc in the ship's colour. */
const PAINTER = `export const POSE = { half: 2.2, up: .25 }; export const portrait = () => ""; export function dressPictures() {}
export function poses(color, turns, side) { const c = document.createElement("canvas"); c.width = side * turns.length; c.height = side * 2; const p = c.getContext("2d"); p.fillStyle = color; for (let i = 0; i < turns.length * 2; i++) { p.beginPath(); p.arc((i % turns.length + .5) * side, ((i / turns.length | 0) + .5) * side, side * .38, 0, 7); p.fill(); } return c; }`;
const acts = []; // what was pressed on cards
const { chrome, open, until, sent, say, agent, lead, room, crewTold, canvas, things, shell, dir, close } = await openDay({ width: W, height: H, terminal: true, answer: (url, req) => { if (url.pathname === "/api/things/act") void req.clone().json().then((d) => acts.push(d)); return url.pathname === "/matrix/portrait.js" ? new Response(PAINTER, { headers: { "Content-Type": "text/javascript" } }) : null; } });
const { run, send } = chrome;
const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${String(++kept).padStart(2, "0")}-${name}.png`) : null);
const check = async (what, ok, seen) => { if (!ok) { failed++; await shot(`fail-${failed}`); } console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const js = (code) => run(`JSON.stringify(${code})`).then((v) => v && JSON.parse(v));
const soon = async (get, ok = Boolean, ms = 4000) => { for (const stop = Date.now() + ms; ;) { const v = await Promise.resolve().then(get).catch(() => undefined); if (ok(v) || Date.now() > stop) return v; await Bun.sleep(50); } };
const size = (height) => send("Emulation.setDeviceMetricsOverride", { width: W, height, deviceScaleFactor: 3, mobile: true });
const still = async () => { await run("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))"); await soon(async () => { if (await js("VoidField.camera().flying")) return false; const now = () => js(`[VoidField.camera().x, VoidField.camera().y, VoidField.camera().z, [...document.querySelectorAll(".va")].map((e) => [e.style.transform, e.offsetHeight]), document.querySelector("#copilot-strip").offsetHeight, document.querySelectorAll("canvas.va-poof").length]`), a = await now(); await Bun.sleep(180); return JSON.stringify(a) === JSON.stringify(await now()); }); };

// ---- Fingers ----
const touch = (type, ...points) => touchAt(undefined, type, ...points);
const touchAt = (timestamp, type, ...points) => send("Input.dispatchTouchEvent", { type, timestamp, touchPoints: points.map(([x, y], id) => ({ x, y, id, radiusX: 9, radiusY: 9 })) });
let moved = 0; // Chrome takes a touch right after a swipe for its end, and makes no press of it
const tap = async (x, y) => { await Bun.sleep(Math.max(0, 400 - (Date.now() - moved))); await touch("touchStart", [x, y]); await Bun.sleep(30); await touch("touchMove", [x + 2, y + 3]); await touch("touchEnd"); await Bun.sleep(120); };
/** Along a line in eight steps, a tenth of a second by the clock of the finger, however slow this computer is; `rests` before it lets go, so that nothing glides on. */
async function swipe([x, y], [x2, y2], rests = false) {
  const up = Math.max(0, y - (H - 85)); y -= up; y2 -= up; // not on the field, however small the screen is
  const began = Date.now() / 1000;
  await touchAt(began, "touchStart", [x, y]);
  for (let i = 1; i <= 8; i++) await touchAt(began + i * 0.012, "touchMove", [x + ((x2 - x) * i) / 8, y + ((y2 - y) * i) / 8]);
  await touchAt(began + (rests ? 0.4 : 0.108), "touchEnd");
  moved = Date.now();
}
const card = (name) => `.va[aria-label="${name}"]`;
const PHOTOS = card("The photos of the summer"), TABLE = card("A table for Sunday"), TRAIN = card("The train to the coast"), BILLS = card("The bills of December");
const box = (sel, text) => js(`(() => { const r = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility() && ${text ? `e.innerText.trim() === ${JSON.stringify(text)}` : "true"})?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; })()`);
const press = async (sel, text) => { const b = await soon(() => box(sel, text)); if (b) await tap(b.x + b.w / 2, b.y + Math.min(b.h / 2, 60)); await still(); return b; };
/** Whether a finger anywhere on it reaches it: large enough, on the screen and under nothing. */
const reach = (sel, text) => js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility() && ${text ? `e.innerText.trim() === ${JSON.stringify(text)}` : "true"}); if (!e) return { there: false };
  const r = e.getBoundingClientRect(), spots = [[.5, .5], [.12, .5], [.88, .5], [.5, .1], [.5, .9]].map(([a, b]) => document.elementFromPoint(r.x + r.width * a, r.y + r.height * b));
  return { w: r.width, h: r.height, ok: r.width >= 44 && r.height >= 44 && spots.every((s) => s && (e.contains(s) || s.contains(e) && s.matches("label"))), under: spots.filter((s) => !e.contains(s)).map((s) => s?.className ?? null) }; })()`);
const cam = () => js("VoidField.camera()");
const chat = () => js(`(() => { const box = document.querySelector("#copilot-strip"), input = box.querySelector("#cs-input"), i = input.getBoundingClientRect(), host = box.querySelector(".cs-sky-chat"), r = box.getBoundingClientRect();
  return { small: box.classList.contains("small"), top: r.top, foot: innerHeight - r.bottom, field: i.bottom <= innerHeight && i.top >= 0, letters: parseFloat(getComputedStyle(input).fontSize), words: parseFloat(getComputedStyle(box.querySelector(".vc-chat")).fontSize), left: host.scrollHeight - host.scrollTop - host.clientHeight, focus: document.activeElement === input, value: input.value, to: box.dataset.to, tabs: [...box.querySelectorAll("[role=tab]")].map((t) => t.title), seen: host.checkVisibility() ? host.clientHeight : 0 }; })()`);
const TOO_SMALL = `[...document.querySelectorAll(".topbar button, #authorship button, .rm-handle, #copilot-strip :is(button, input), .va :is(button, a, input), .vt-past")].filter((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !e.matches(".xterm *, h2 button, .vt-card section li button")).map((e) => [e.className || e.id || e.innerText, Math.round(e.offsetWidth), Math.round(e.offsetHeight)]).filter(([, w, h]) => w < 44 || h < 44)`;

try {
  await size(H);
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await open();
  await soon(() => js(`document.querySelectorAll(".va").length`), (n) => n >= 8);
  await soon(() => js(`document.querySelector('${PHOTOS} .vt-shots img')?.naturalWidth`));
  await Bun.sleep(2600); // from here on the cards glide
  await still();
  await run(`window.sameLoad = true`);
  await shot("open");

  // ---- It opens on the card in front ----
  const bar = await js(`document.querySelector(".topbar").getBoundingClientRect().bottom`), front = await box(PHOTOS), at = await cam();
  await check("the page opens on the front card, whole in its width and at its own size", front && at.z === 1 && front.x >= 8 && front.x + front.w <= W - 8 && front.y >= bar && front.y < bar + 30, [front, at.z, bar]);
  await check("the chat waits as one line to write in, and takes no more", (await chat()).small && H - (await chat()).top <= 64, await chat());
  const across = () => js(`(() => { const all = [...document.querySelectorAll("#inspect-author, .topbar button, .topbar .brand, .topbar .hmr-badge, .rm-handle")].filter((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true })).map((e) => { const range = document.createRange(); range.selectNodeContents(e); const a = e.getBoundingClientRect(), b = range.getBoundingClientRect(); return [e.id || e.className, Math.min(a.left, b.width ? b.left : a.left), Math.max(a.right, b.right)]; }).sort((a, b) => a[1] - b[1]); return { all, fits: all.every(([, l, r], i) => l >= 0 && r <= innerWidth && (!i || l >= all[i - 1][2])) }; })()`);
  await run(`(() => { const v = document.getElementById("void-version"); v.hidden = false; v.textContent = "v0.1.119"; })()`);
  await check("the bar at the top has oneself, what waits and the chat, side by side", (await across()).fits && (await across()).all.map(([n]) => n).join() === "inspect-author,pf-btn pf-front,rm-handle" && (await js(`document.querySelector(".pf-front").innerText`)) === "3 need you", await across());
  await send("Emulation.setDeviceMetricsOverride", { width: 320, height: H, deviceScaleFactor: 3, mobile: true }); await Bun.sleep(400);
  await check("also on a screen of 320", (await across()).fits && (await js("document.documentElement.scrollWidth")) === 320, await across());
  await size(H); await Bun.sleep(400); await still();
  await press("#inspect-author");
  await check("day and night, the workbench and the version stand behind one's own picture", (await reach("#btn-theme")).ok && (await reach("#btn-workbench")).ok && await js(`document.getElementById("void-version").checkVisibility()`), [await reach("#btn-theme"), await reach("#btn-workbench")]);
  await shot("oneself");
  await press("#btn-theme");
  await check("one press makes it night, and the next one day", await js(`document.documentElement.dataset.theme !== "day"`));
  await shot("night");
  await press("#btn-theme"); await press("#inspect-author");
  await check("nothing of the large screen's ship lies over the page: no ship, no numbers, no beam", await js(`[...document.querySelectorAll("#ship-dock, #ship-body, #ship-lifeline, #ship-fleet, .fl-berth, .fl-ray, .fl-ship")].every((e) => !e.checkVisibility({ visibilityProperty: true, opacityProperty: true }))`));
  await check("nothing is wider than the screen, and nothing zooms", await js(`document.documentElement.scrollWidth <= innerWidth && visualViewport.scale === 1`));
  await check("what can be pressed is large enough for a finger", !(await js(TOO_SMALL)).length, await js(TOO_SMALL));
  const column = await js(`[...document.querySelectorAll(".va")].map((e) => { const r = e.getBoundingClientRect(); return { id: e.getAttribute("aria-label"), x: Math.round(r.x), w: r.width, y: r.y, b: r.bottom }; }).sort((a, b) => a.y - b.y)`);
  await check("all cards stand in one column, apart, the queue first", column.length === 11 && column.every((c, i) => c.x === column[0].x && c.w <= W && (!i || c.y >= column[i - 1].b)) && column.at(-1).id === "Shopping" && column[0].id === "The photos of the summer", column);

  const heads = await js(`[...document.querySelectorAll(".vq")].map((e) => { const r = e.getBoundingClientRect(), under = [...document.querySelectorAll(".va")].map((c) => [c.getBoundingClientRect().y, c.getAttribute("aria-label")]).filter(([y]) => y >= r.bottom).sort((a, b) => a[0] - b[0])[0]; return [e.dataset.project, r.width, r.x, under[0] - r.bottom < 30 && under[1]]; })`);
  await check("each project is a heading over its cards, the one that waits for the person first", JSON.stringify(heads) === JSON.stringify([["Family", W - 24, 12, "The photos of the summer"], ["Reforma da casa da praia", W - 24, 12, "Escolher a cor da fachada com a vizinha do lado"], ["Travel", W - 24, 12, "The train to the coast"], ["House", W - 24, 12, "The bills of December"]]), heads);

  // ---- A thumb goes through it ----
  await swipe([180, 540], [190, 360], true);
  await still();
  const held = await cam();
  await check("one finger moves the canvas, also from a card, and keeps to its way", Math.abs(held.y - at.y + 180) < 40 && held.x === at.x, [at, held]);
  await check("the proof, the report and both answers can be reached", (await reach(`${PHOTOS} .vt-yes`)).ok && (await reach(`${PHOTOS} .vt-happy button`, "Not yet")).ok, [await reach(`${PHOTOS} .vt-yes`), await reach(`${PHOTOS} .vt-happy button`, "Not yet")]);
  const yes = await box(`${PHOTOS} .vt-yes`), paper = () => js(`getComputedStyle(document.querySelector('${PHOTOS} .vt-yes')).backgroundColor`), dark = await paper();
  await chrome.mouse("mouseMoved", yes.x + yes.w / 2, yes.y + yes.h / 2); await Bun.sleep(200);
  await check("Yes can still be read when a finger was on it", (await js(`document.querySelector('${PHOTOS} .vt-yes').matches(":hover")`)) && (await paper()) === dark, [dark, await paper()]);
  await shot("answers");
  await swipe([180, 540], [180, 360]);
  const let_go = await cam();
  await still();
  const glid = await cam();
  await check("let go it glides on, and stops", glid.y < let_go.y - 30, [let_go.y, glid.y]);
  await check("a card that a finger goes over stays in the queue, and is not opened", (await js(`document.querySelectorAll(".va[data-form]").length`)) === 10 && !(await js(`document.querySelector('.va[data-form="opened"]')`)) && (await chat()).small);
  await shot("queue");
  for (let i = 0; i < 6; i++) await swipe([180, 540], [180, 120]);
  await still();
  await check("thrown far it stops where there is still something to see", await js(`[...document.querySelectorAll(".va")].some((e) => { const r = e.getBoundingClientRect(); return r.bottom > ${bar + 60} && r.top < innerHeight - 60; })`), await cam());
  await shot("end");
  await check("what waits is one press away", (await reach(".pf-front")).ok, await reach(".pf-front"));
  const PAINT = card("Escolher a cor da fachada com a vizinha do lado"), top = async (c) => { const b = await box(c); return b && b.y >= bar - 1 && b.y < bar + 100; };
  await press(".pf-front"); await Bun.sleep(500); await still();
  await check("from the end it leads to the first one", await top(PHOTOS), await box(PHOTOS));
  await press(".pf-front"); await Bun.sleep(700); await still();
  await check("the next press leads to the next one, opened", await top(TABLE) && (await js(`document.querySelector('${TABLE}').dataset.form`)) === "opened", await box(TABLE));
  await press(".pf-front"); await Bun.sleep(700); await still();
  await check("then to the one after it, with its whole question", await top(PAINT) && (await js(`document.querySelector('${PAINT}').innerText`)).includes("ou prefere esperar as férias?"), await box(PAINT));
  await shot("question");
  await press(".pf-front"); await Bun.sleep(700); await still();
  await check("and round again", await top(PHOTOS), await box(PHOTOS));
  await swipe([180, 150], [180, 540]);
  await still();
  await check("a pull from the top loads nothing again", (await js("window.sameLoad ?? null")) === true && (await js(`getComputedStyle(document.documentElement).overscrollBehaviorY`)) === "none");
  for (let i = 0; i < 6 && !(await top(PHOTOS)); i++) { await press(".pf-front"); await Bun.sleep(700); await still(); }

  const before = await cam();
  await touch("touchStart", [130, 350], [230, 350]);
  for (let i = 1; i <= 8; i++) { await touch("touchMove", [130 + i * 5, 350], [230 - i * 5, 350]); await Bun.sleep(12); }
  await touch("touchEnd");
  await still();
  const pinched = await cam();
  await check("two fingers pinch the canvas, and only the canvas", pinched.z < before.z * 0.4 && (await js("visualViewport.scale")) === 1, [before.z, pinched.z]);
  await shot("pinched");
  const asked = await box(TABLE);
  await tap(asked.x + asked.w / 2, asked.y + asked.h / 2);
  await Bun.sleep(700); await still();
  await check("from far away a press on a card that asks shows it from its top, and the chat stays small", (await box(TABLE)).y >= bar && (await box(TABLE)).y < bar + 40 && (await chat()).small && (await js(`document.querySelector('${TABLE}').dataset.form`)) === "opened", [await box(TABLE), await chat()]);
  await press(`${TABLE} .vt-end button`, "Show less"); await Bun.sleep(700); await still();

  // The ship of who leads a project, beside its name.
  const leads = '.vq[data-project="Family"] .ld-ship';
  await run(`VoidField.pan(0, ${bar + 20} - document.querySelector('.vq[data-project="Family"]').getBoundingClientRect().y)`); await still();
  const stood = () => js(`(() => { const e = document.querySelector('${leads}'), c = e?.querySelector("canvas"); if (!c?.width) return null; const pen = c.getContext("2d").getImageData(0, 0, c.width, c.height).data, r = e.getBoundingClientRect(), all = e.closest(".vq").getBoundingClientRect();
    const words = [...e.closest(".vq").querySelectorAll("h2, p")].map((n) => { const range = document.createRange(); range.selectNodeContents(n); return range.getBoundingClientRect(); });
    return { drawn: !e.hasAttribute("data-flat") && pen.some((v, i) => i % 4 === 3 && v > 200), color: e.style.getPropertyValue("--light"), mood: e.dataset.mood, says: e.ariaLabel, free: words.every((w) => w.right <= r.x), inside: r.right <= innerWidth && r.y >= all.y - 1 && r.bottom <= all.bottom + 1 && [...document.querySelectorAll(".va")].every((v) => v.getBoundingClientRect().y >= r.bottom || v.getBoundingClientRect().bottom <= r.y) }; })()`);
  const led = await soon(stood, (s) => s?.drawn);
  await check("the ship of who leads a project stands beside its name, in its colour, and covers nothing", led?.drawn && led.color === "#5B7FD6" && led.mood === "works" && /^Marina: It is at work\./.test(led.says) && led.free && led.inside && (await reach(leads)).ok, [led, await reach(leads)]);
  await shot("lead");
  await press(leads);
  const to = await chat();
  await check("a press on it opens the talk with it", !to.small && to.to === "agent" && to.tabs.join() === "Claude,Void chat,Marina", to);
  await press(".un-close"); await press(".cs-fold");
  Object.assign(lead, { mood: "gone", word: "Gone", now: "Its terminal is closed." }); crewTold();
  await check("and it shows when it is gone", (await soon(stood, (s) => s?.mood === "gone"))?.mood === "gone", await stood());
  await press(".pf-front");
  await touch("touchStart", [180, 400]); await Bun.sleep(700); await touch("touchEnd");
  await check("a finger that rests selects no words", (await js("getSelection().toString()")) === "", await js("getSelection().toString()"));

  // ---- A press opens one ----
  await still();
  await swipe([180, 540], [180, 240], true);
  await still();
  await run(`VoidField.pan(0, ${360 - (await box(TRAIN)).y})`); await still(); // to near where a thumb sees it
  const far = (await box(TRAIN)).y - 260;
  if (far > 0) { await swipe([180, 540], [180, 540 - Math.min(far, 420)], true); await still(); }
  // The small ship of the agent, on the card it works on.
  const ship = `${TRAIN} .cd-ship`, stands = await soon(() => js(`(() => { const e = document.querySelector('${ship}'), c = e?.querySelector("canvas"); if (!c) return null; const pen = c.getContext("2d").getImageData(0, 0, c.width, c.height).data, r = e.getBoundingClientRect();
    const on = [...e.closest(".vt-card").querySelectorAll("h2, .vt-why, .vt-doing, .vt-bar")].filter((n) => { const o = n.getBoundingClientRect(); return o.width && o.x < r.right - 1 && r.x < o.right - 1 && o.y < r.bottom - 1 && r.y < o.bottom - 1; }).map((n) => n.className || n.tagName);
    return { drawn: !e.hasAttribute("data-flat") && pen.filter((v, i) => i % 4 === 3 && v > 200).length > 1500, on, color: e.style.getPropertyValue("--light"), says: e.ariaLabel, top: r.y - e.closest(".vt-card").getBoundingClientRect().y }; })()`), (s) => s?.drawn);
  const others = await js(`[...document.querySelectorAll(".cd-ship")].map((e) => [e.closest(".va").getAttribute("aria-label"), e.style.getPropertyValue("--light")])`);
  await check("an agent's small ship stands on the first line of its card, and covers nothing", stands?.drawn && !stands.on.length && stands.top < 20 && /^Book the train: It is /.test(stands.says) && (await reach(ship)).ok, [stands, await reach(ship)]);
  await check("each in a colour of its own, and only where somebody works", others.length === 2 && others[0][0] === "The train to the coast" && others[1][0] === "The bills of December" && others[0][1] !== others[1][1], others);
  await check("all words of that card can still be read", await js(`(() => { const e = document.querySelector('${TRAIN} h2 button'); return e.scrollWidth <= e.clientWidth + 1; })()`));
  await shot("ships");
  await press(ship);
  const talk = await chat();
  await check("a press on it opens the talk with it, and leaves its card as it is", !talk.small && talk.to === "agent" && talk.tabs.join() === "Claude,Void chat,Book the train" && (await js(`document.querySelector('${TRAIN}').dataset.form`)) === "short", [talk, await js(`document.querySelector('${TRAIN}').dataset.form`)]);
  await shot("ship-talk");
  await press(".un-close"); await press(".cs-fold");
  await press(TRAIN);
  await Bun.sleep(700); await still();
  const opened = await box(TRAIN);
  await check("a press opens a card behind, and shows it from its top, with the chat still small", (await chat()).small && (await js(`document.querySelector('${TRAIN}').dataset.form`)) === "opened" && opened.y >= bar && opened.y < bar + 40, opened);
  await check("its buttons, too, are large enough", !(await js(TOO_SMALL)).length, await js(TOO_SMALL));
  await check("opened, it still has its ship", (await reach(ship)).ok, await reach(ship));
  await shot("opened");

  // ---- The chat ----
  await press(`${TRAIN} .vt-card h2`);
  let now = await chat();
  await check("a press on it opens the chat with its agent, in a tab with an x", !now.small && now.to === "agent" && now.tabs.join() === "Claude,Void chat,Book the train" && (await reach(".un-close")).ok, [now, await reach(".un-close")]);
  await shot("tab");
  await press(".un-close");
  now = await chat();
  await check("the x closes it", now.to === "claude" && now.tabs.join() === "Claude,Void chat", now);
  await check("the newest words are there to read, large enough", now.seen > 200 && now.left < 3 && now.words >= 16, now);
  await shot("chat");
  await check("the field has letters that no phone zooms in on", now.letters >= 16, now.letters);
  await check("the keyboard makes the page shorter and covers nothing", /interactive-widget=resizes-content/.test(await js(`document.querySelector("meta[name=viewport]").content`)) && (await js(`matchMedia("(pointer: coarse)").matches`)));
  await check("and comes only when asked for", !now.focus, now.focus);
  await press("#cs-input");
  await size(TYPING); await still();
  now = await chat();
  await check("while they write the field stands on the keyboard, under the newest words", now.focus && now.field && now.foot === 0 && now.top === 0 && now.seen > 80 && now.left < 3, now);
  await chrome.type("At the window, please");
  await shot("writing");
  await press(".cs-send-btn");
  await soon(() => sent.length);
  now = await chat();
  await check("a press sends it, and the keyboard stays", sent.at(-1)?.text === "At the window, please" && now.value === "" && now.focus, [sent, now]);
  const low = (await box("#cs-input")).h;
  await chrome.type("We are eight, two of them small children, so a round table is better than a long one. Ask for two high chairs, too, and whether the dog may come along. ");
  const three = await box("#cs-input");
  await shot("long");
  await chrome.type("And say that we come at one, not at half past twelve. ".repeat(5));
  now = await chat();
  await check("a long message makes the field grow, up to five lines, and it stays over the keyboard", low === 44 && three.h > 80 && (await box("#cs-input")).h === 132 && now.field && now.foot === 0 && (await reach(".cs-send-btn")).ok && now.top === 0, [low, three, await box("#cs-input"), now]);
  await chrome.key("Enter", "Enter", "\r"); await Bun.sleep(300);
  await check("the phone's Enter adds a line and sends nothing", sent.length === 1 && (await js(`document.querySelector("#cs-input").value.endsWith("\\n")`)), [sent.length, await chat()]);
  await press(".cs-send-btn");
  await soon(() => sent.length > 1);
  await check("the button sends it, and the field is one line again", /^We are eight.*half past twelve\.$/.test(sent.at(-1)?.text) && (await box("#cs-input")).h === 44, [sent.at(-1), await box("#cs-input")]);
  say("copilot", "At the window it is. I book it now.\n\n".repeat(24));
  await still();
  await check("the answer is in sight when it comes", (await chat()).left < 3, await chat());
  await run("document.activeElement.blur()"); await size(H); await still();
  await shot("long-answer");
  const y = (await cam()).y;
  await swipe([180, 300], [180, 450], true); await Bun.sleep(300);
  await check("a finger on the words moves the words, not the canvas", (await chat()).left > 60 && (await cam()).y === y, [await chat(), y]);
  await check("one way leads back, large enough", (await reach(".cs-fold")).ok, await reach(".cs-fold"));
  await press(".cs-fold");
  await check("and it leads to the cards", (await chat()).small && (await reach(".pf-front")).ok, await chat());
  say("copilot", "O trem está reservado.");
  await check("something new is one line over the field", await soon(() => js(`document.querySelector(".cs-line").checkVisibility() && document.querySelector(".cs-line").innerText === "O trem está reservado."`)));
  await press(".cs-line");
  await check("a press on it opens the chat, without the keyboard", !(await chat()).small && !(await chat()).focus, await chat());
  await run("history.back()"); await soon(async () => (await chat()).small);
  await check("the phone's own way back leads to the cards, too, and what was read is gone from there", (await chat()).small && !(await js(`document.querySelector(".cs-line").checkVisibility()`)), await chat());

  // ---- The shared chat, a place of the same chat ----
  const fields = () => js(`[...document.querySelectorAll("input, textarea")].filter((e) => !e.matches(".xterm *, [type=radio], [type=file]") && e.checkVisibility({ visibilityProperty: true })).map((e) => e.placeholder)`);
  const shared = () => js(`(() => { const e = document.querySelector("#void-room"), r = e.getBoundingClientRect(), log = e.querySelector(".rm-log"), f = e.querySelector("form").getBoundingClientRect(), last = [...e.querySelectorAll("li")].at(-1).getBoundingClientRect(); return { all: r.x === 0 && r.y === 0 && r.right === innerWidth && r.bottom === innerHeight, left: log.scrollHeight - log.scrollTop - log.clientHeight, words: log.clientHeight, foot: innerHeight - f.bottom, seen: last.bottom <= f.top, letters: parseFloat(getComputedStyle(e.querySelector(".rm-words")).fontSize) }; })()`);
  await press(".rm-handle"); await Bun.sleep(400);
  await check("the shared chat takes the whole screen, at its newest words", (await shared()).all && (await shared()).left < 3 && (await shared()).seen && (await shared()).letters >= 16, await shared());
  await check("there is one field on the screen, and one button that sends", JSON.stringify(await fields()) === '["Write to everybody…"]' && (await js(`[...document.querySelectorAll("[aria-label=Send]")].filter((e) => e.checkVisibility({ visibilityProperty: true })).length`)) === 1, await fields());
  await shot("room");
  await press("#void-room textarea"); await size(TYPING); await still();
  await check("over the keyboard, too, its newest words are in sight", (await shared()).left < 3 && (await shared()).words > 120 && (await shared()).foot <= 8, await shared());
  await chrome.type("Obrigada, Marina! Pode conferir também se as fotos da vovó no Natal estão no álbum? Ela pediu para imprimir três delas.");
  await shot("room-writing");
  await press("#void-room form button");
  await check("it is said to everybody, and the field is one line again", (await soon(() => room.at(-1), (m) => /^Obrigada/.test(m?.text)))?.thread === "room:void" && (await box("#void-room textarea")).h === 44, [room.at(-1), await box("#void-room textarea")]);
  await run("document.activeElement.blur()"); await size(H); await still();
  await press(`#void-room [role="tab"]`, "Claude"); await Bun.sleep(300);
  await check("Claude is one press beside it, at the same place", !(await chat()).small && (await chat()).to === "claude" && !(await js(`document.querySelector("#void-room").checkVisibility({ visibilityProperty: true })`)) && (await fields()).length === 1, [await chat(), await fields()]);
  await press(`#copilot-strip [role="tab"]`, "Void chat"); await Bun.sleep(300);
  await press("#void-room .cs-fold"); await Bun.sleep(300);
  await check("the one way back leads from there to the cards as well", (await chat()).small && (await chat()).field && !(await js(`document.querySelector("#void-room").checkVisibility({ visibilityProperty: true })`)) && (await fields()).length === 1, [await chat(), await fields()]);

  // ---- A terminal ----
  await run(`VoidField.read(document.querySelector('${TRAIN}').dataset.id)`); await still();
  if ((await js(`document.querySelector('${TRAIN}').dataset.form`)) !== "opened") await press(TRAIN);
  for (let i = 0; i < 40; i++) agent.says(`Seat ${i + 1} is looked at.`);
  await press(`${TRAIN} .vt-term`);
  const rows = () => js(`(() => { const t = [...document.querySelectorAll(".cs-term")].find((e) => e.checkVisibility()), r = t?.getBoundingClientRect(); return t && { h: r.height, w: r.width, text: [...t.querySelectorAll(".xterm-rows > div")].map((l) => l.textContent.trimEnd()).join("\\n").trim(), keys: document.activeElement.matches("textarea:not([readonly])") }; })()`);
  let term = await soon(rows, (t) => /Seat 40/.test(t?.text));
  await check("a terminal can be watched: it is wide, at its newest line, and brings no keyboard", /Seat 40/.test(term?.text) && term.w > W - 20 && term.h > H * 0.6 && !term.keys, term);
  await shot("terminal");
  await swipe([180, 250], [180, 500], true);
  term = await soon(rows, (t) => !/Seat 40/.test(t?.text), 1500);
  await check("a finger goes back in it", !/Seat 40/.test(term?.text) && /Seat \d/.test(term?.text), term?.text);
  await check("and its way back to the chat is large enough", (await reach(".cs-term-back")).ok, await reach(".cs-term-back"));
  await press(".cs-term-back"); await press(".un-close"); await press(".cs-fold");

  // Claude's own is a real one: a program with a screen of its own hears the finger as a wheel.
  await press(".cs-send-btn");
  await check("with nothing written, the arrow opens the chat", !(await chat()).small && !(await chat()).focus, await chat());
  await Bun.sleep(400); await press("#cs-whisper"); await shot("details"); await press("#ct-term"); await Bun.sleep(600); await shot("own-terminal");
  await soon(() => shell.open);
  shell.print("\x1b[?1049h\x1b[?1000h\x1b[?1006hIts own screen");
  await soon(rows, (t) => /Its own screen/.test(t?.text));
  await swipe([180, 250], [180, 400], true);
  await check("in the terminal of a program the program hears the finger, and no keyboard comes", /\x1b\[<64;/.test(await soon(() => shell.typed)) && !(await rows()).keys, [shell.typed, await rows()]);
  await press(".cs-term-back"); await press("#cs-whisper"); await press(".cs-fold");

  // ---- The answer to a finished card ----
  for (let i = 0; i < 6 && !(await top(PHOTOS)); i++) { await press(".pf-front"); await Bun.sleep(700); await still(); }
  if (!(await reach(`${PHOTOS} .vt-yes`)).ok) { await swipe([180, 500], [180, 380], true); await still(); }
  await press(`${PHOTOS} .vt-shots button`);
  const large = await soon(() => box("dialog.vt-big[open] img"));
  await check("the proof is large when pressed, and its x can be pressed", large?.w > 300 && (await reach("dialog.vt-big .cr-close")).ok, [large, await reach("dialog.vt-big .cr-close")]);
  await press("dialog.vt-big .cr-close");
  await press(`${PHOTOS} .vt-happy button`, "Not yet");
  await size(TYPING); await still();
  const missing = `${PHOTOS} .vt-happy textarea`;
  await check("not yet: what is missing is written in sight, over the keyboard and the chat", (await reach(missing)).ok && (await reach(`${PHOTOS} .vt-yes`)).ok && (await js(`document.activeElement.matches(".vt-happy textarea")`)), [await reach(missing), await reach(`${PHOTOS} .vt-yes`)]);
  await shot("not-yet");
  await run("document.activeElement.blur()"); await size(H);
  await chrome.key("Escape", "Escape");
  await run(`document.querySelector('${missing}')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`); await still();
  await press(`${PHOTOS} .vt-yes`);
  await soon(() => things.get("photos").data.verdicts);
  await soon(() => js(`document.querySelector('${TABLE}')?.dataset.form`), (f) => f === "whole", 6000);
  await Bun.sleep(700); await still();
  const next = await box(TABLE);
  await check("yes: it goes, and the next card stands in front, at the top", things.get("photos").data.verdicts?.[0].happy === true && next && next.x === front.x && next.y < bar + 100, [next, front]);
  await check("a card that leaves room for it stands under the heading of its project", (await box('.vq[data-project="Family"]')).y >= bar - 1 && next.y - (await box('.vq[data-project="Family"]')).y === 76, [await box('.vq[data-project="Family"]'), next]);
  await shot("next");

  // The card in front now asks something.
  await touch("touchStart", [130, 350], [230, 350]);
  for (let i = 1; i <= 8; i++) { await touch("touchMove", [130 + i * 5, 350], [230 - i * 5, 350]); await Bun.sleep(12); }
  await touch("touchEnd"); await still();
  const small = await box(TABLE);
  await tap(small.x + small.w / 2, small.y + small.h / 2);
  await Bun.sleep(700); await still();
  await check("from far away a press on the one in front does the same", (await box(TABLE)).w > 300 && (await box(TABLE)).y >= bar && (await chat()).small, [small, await box(TABLE), await chat()]);

  // ---- The report is made to be large, and says that it can also be read in one column ----
  await things.tool("thing_put", { id: "report", data: {}, place: { x: -4000, y: 0, w: 1000 } }, "copilot");
  const report = async () => js(`[...document.querySelectorAll(".va")].find((e) => e.getAttribute("aria-label") === "How much gets done")?.offsetWidth`);
  await check("the report is as wide as the other cards", (await soon(report)) === W - 24, await report());
  await things.tool("thing_put", { id: "report", data: { fits_phone: false } }, "copilot");
  await check("a card that does not say so keeps its size, for two fingers", (await soon(report, (w) => w === 1000)) === 1000, await report());

  // ---- The tab of a card: there one follows the work, and says what comes next ----
  await Bun.sleep(700); await still();
  const put = (id, data) => things.tool("thing_put", { id, kind: "task", data }, "copilot"), go = async (id) => { await run(`(VoidUnit.home(), dispatchEvent(new CustomEvent("void-attach", { cancelable: true, detail: { card: ${JSON.stringify(id)} } })))`); await soon(() => box(".ow-card")); await Bun.sleep(150); await still(); };
  const page = () => js(`(() => { const host = document.querySelector("#cs-sky-chat"), top = host.getBoundingClientRect(), face = document.querySelector(".ow-card"), r = face?.getBoundingClientRect(), sel = getSelection(); return { text: host.innerText.replace(/\\s+/g, " ").trim(), card: face?.innerText.replace(/\\s+/g, " ").trim() ?? "", at: Math.round(host.scrollTop), left: Math.round(host.scrollHeight - host.scrollTop - host.clientHeight), begins: r && Math.round(r.top - top.top), wide: host.scrollWidth <= host.clientWidth, h: host.clientHeight }; })()`);
  const inOrder = (text, ...all) => all.every((t, i) => text.includes(t) && (!i || text.indexOf(all[i - 1]) < text.indexOf(t)));
  await press(`${TABLE} .vt-card h2`);
  now = await page();
  await check("the tab of a card begins with the card: what it is, how it stands, its question, what will come", (await chat()).to === "card" && now.at === 0 && now.wide && inOrder(now.card, "Waiting for you", "A table for Sunday", "Eight people", "At the window, or outside by the water?", "1 of 2 ready", "What you will get", "The table is booked"), now);
  await check("with the field below, and all of it large enough for a finger", (await chat()).field && !(await js(TOO_SMALL.replace(".va :is", ":is(.va, .ow-card) :is"))).length, await js(TOO_SMALL.replace(".va :is", ":is(.va, .ow-card) :is")));
  await shot("card-tab");
  await put("table", { results: [{ text: "A place that has room for eight", state: "checked" }, { text: "The table is booked", state: "shown" }], ask: { text: "Is one o'clock right?" } });
  now = await soon(page, (p) => p?.card.includes("Is one o'clock right?"));
  await check("it changes as the work does", inOrder(now.card, "Is one o'clock right?", "2 of 2 ready", "Ready, not checked yet") && !now.card.includes("At the window"), now);
  await press("#cs-input"); await size(TYPING); await still();
  await chrome.type("At one, please");
  await check("over the keyboard the question is still in sight", await js(`(() => { const a = document.querySelector(".ow-card .vt-ask").getBoundingClientRect(), b = document.querySelector("#cs-sky-chat").getBoundingClientRect(); return a.top >= b.top && a.bottom <= b.bottom; })()`) && (await chat()).field, await page());
  await shot("card-tab-writing");
  await press(".cs-send-btn"); await soon(() => sent.at(-1)?.card === "table");
  say("copilot", "One o'clock it is. ".repeat(30));
  now = await soon(page, (p) => p?.text.endsWith("Copy") && p.left < 3);
  await check("what they say goes to Claude about that card, and the answer comes below it, in sight", sent.at(-1).text === "At one, please" && sent.at(-1).card === "table" && inOrder(now.text, "What you will get", "At one, please", "One o'clock it is.") && now.left < 3, [sent.at(-1), now]);
  await run("document.activeElement.blur()"); await size(H); await still();
  await shot("card-tab-answer");
  await press(".cs-fold"); await press(`${TABLE} .vt-card h2`);
  await check("opened again it begins with the card", (await page()).at === 0, await page());
  await run("VoidUnit.home()"); await still();
  say("human", "And the wine?", { about: { id: "table" } }); say("copilot", "Red, two bottles. ".repeat(40));
  await soon(() => js(`Boolean(document.querySelector('.un-tab [data-sign="new"]'))`));
  await run(`document.querySelector('#copilot-strip [role="tab"][title="A table for Sunday"]').scrollIntoView({ inline: "center" })`); await still();
  await press(`#copilot-strip [role="tab"]`, "A table for Sunday");
  await check("or at what was said about it since", (await page()).left < 3 && (await page()).at > 0, await page());

  await put("table", { ask: { text: "Red wine, or white?", from: "Marina", id: "q1" } });
  await press(".cs-fold"); await press(`${TABLE} .vt-card h2`);
  await soon(() => box(".ow-card .vt-answer textarea"));
  await press(".ow-card .vt-answer textarea"); await size(TYPING); await still();
  await chrome.type("White");
  await check("a question of who leads the project is answered right there, with one field on the screen", (await reach(".ow-card .vt-answer textarea")).ok && (await reach(".ow-card .vt-answer .vt-yes")).ok && !(await box("#cs-input")), [await reach(".ow-card .vt-answer textarea"), await reach(".ow-card .vt-answer .vt-yes"), await box("#cs-input")]);
  await shot("card-tab-question");
  await run("VoidUnit.home()"); await go("table"); await run(`document.querySelector(".ow-card .vt-answer").scrollIntoView({ block: "center" })`); await press(".ow-card .vt-answer textarea");
  await check("half an answer is still there after a look at another tab", (await js(`document.querySelector(".ow-card .vt-answer textarea").value`)) === "White");
  await press(".ow-card .vt-answer .vt-yes"); await soon(() => acts.at(-1)?.id === "table");
  await check("the same way as on the card", JSON.stringify(acts.at(-1)) === JSON.stringify({ id: "table", name: "answer", args: { text: "White", question: "Red wine, or white?", asked: "q1" } }), acts.at(-1));
  await run("document.activeElement.blur()"); await size(H); await still();

  await go("train");
  now = await page();
  await check("the tab of an agent has its card, too, and what it does now only once", (await chat()).to === "agent" && now.at === 0 && inOrder(now.card, "Working", "The train to the coast", "You want to be there", "Now", "What you will get") && now.text.split("Seat 40 is looked at.").length === 2, now);
  await shot("agent-tab");
  await press(".un-close");
  await run(`VoidUnit.go({ to: "agent", id: "a1", title: "Book the train" })`);
  await check("also when one came to it by its name", (await soon(page, (p) => p?.card)).card.includes("The train to the coast"), await page());
  await put("two", { title: "Two at once", state: "now", agent: ["a1", "a2"], project: "Travel" });
  await soon(() => js(`Boolean(document.querySelector('.va[data-id="two"]'))`));
  await go("two");
  now = await page();
  await check("a card that several work on says who, and a press leads to one of them", (await chat()).to === "card" && now.card.includes("Watch Book the train") && now.card.includes("Watch Count the bills") && (await js(`document.querySelectorAll(".ow-card .cd-ship").length`)) === 2, now);
  await shot("several");
  await press(".ow-card .cd-ship");
  await check("with the card still on top", (await chat()).to === "agent" && (await page()).card.includes("Two at once"), await page());

  await go("two"); await press("#cs-input"); await size(TYPING); await still(); await chrome.type("Can you");
  canvas.tool("canvas_remove", { id: "two" });
  now = await soon(chat, (c) => c?.to === "claude");
  await check("a card that is taken away while they write: its tab closes, and the words go on with Claude", now.to === "claude" && now.focus && now.value === "About “Two at once”: Can you" && !now.tabs.includes("Two at once") && /^“Two at once” is not here any more\./.test(await js(`document.querySelector(".un-left")?.innerText ?? ""`)), now);
  await shot("gone");
  await chrome.type(" ask them?");
  await check("they just write on", (await chat()).value === "About “Two at once”: Can you ask them?" && !(await box(".un-left")), await chat());
  await run(`VoidUnit.draft({ to: "claude" }, "")`); await run("document.activeElement.blur()"); await size(H); await still();
  await put("roses", { title: "The roses", state: "you", ask: { text: "Red, or white?", from: "Marina", id: "q2" } });
  await soon(() => js(`Boolean(document.querySelector('.va[data-id="roses"]'))`));
  await go("roses"); await press(".ow-card .vt-answer textarea"); await chrome.type("Red");
  canvas.tool("canvas_remove", { id: "roses" });
  now = await soon(chat, (c) => c?.to === "claude");
  await check("and so does an answer they had begun on the card", now.value === "About “The roses”: Red", now);
  await run(`VoidUnit.draft({ to: "claude" }, "")`); await run("document.activeElement.blur()"); await still();

  await put("album", { title: "The album", state: "now", project: "Family", report: "It is printed.", results: [{ text: "It is printed", state: "checked" }] });
  await things.tool("proof", { id: "album", label: "The cover", file: path.join(dir, "seen.png") }, "copilot");
  await soon(() => js(`Boolean(document.querySelector('.va[data-id="album"]'))`)); await Bun.sleep(700);
  await go("album"); await soon(() => js(`document.querySelector(".ow-card .vt-shots img")?.naturalWidth`));
  await check("a finished one shows its proof and asks there, too", inOrder((await page()).card, "Done", "The album", "The cover", "It is printed.", "Are you happy with it?"), await page());
  await run(`document.querySelector(".ow-card .vt-happy").scrollIntoView({ block: "end" })`);
  await press(".ow-card .vt-happy button", "Not yet"); await chrome.type("The back page"); await run("VoidUnit.home()"); await go("album");
  await check("and what is missing, half written, is still there after a look at another tab", (await js(`document.querySelector(".ow-card .vt-happy textarea").value`)) === "The back page");
  await press(".ow-card .vt-happy textarea"); await chrome.key("Escape", "Escape");
  await run(`document.querySelector(".ow-card .vt-happy").scrollIntoView({ block: "end" })`);
  await shot("finished");
  await press(".ow-card .vt-yes");
  await soon(async () => (await chat()).small); await still();
  now = await chat();
  await check("yes there: it goes, its tab as well, and the cards are in sight", things.get("album").data.verdicts?.at(-1).happy === true && now.small && now.to === "claude" && !now.tabs.includes("The album") && !(await box(".un-left")), now);

  // ---- A large screen has none of this ----
  await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false }); await Bun.sleep(1200);
  await check("on a large screen no ship stands on a card: there they fly", (await js(`document.querySelectorAll(".cd-ship").length`)) === 0 && (await js(`document.querySelectorAll(".fl-ship.out").length`)) === 2, await js(`[document.querySelectorAll(".cd-ship").length, document.querySelectorAll(".fl-ship.out").length]`));
  await run(`dispatchEvent(new CustomEvent("void-attach", { cancelable: true, detail: { card: "table" } }))`); await Bun.sleep(300);
  await check("and a card stands beside its words, not among them", (await chat()).to === "card" && !(await box(".ow-card")), await chat());
  await check("no rule for a phone reaches a large screen", await js(`(() => { const rules = [...[...document.styleSheets].find((s) => s.href?.endsWith("/small.css")).cssRules]; return rules.filter((r) => !(r instanceof CSSMediaRule)).every((r) => r.cssText === ".pf-front, .cs-fold { display: none; }") && rules.filter((r) => r instanceof CSSMediaRule).every((r) => /max-width: 780px/.test(r.conditionText)); })()`));
  await check("the page had no errors", !chrome.errors.length, chrome.errors.slice(0, 3));
} finally { close(); }
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
