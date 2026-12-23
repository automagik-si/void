/**
 * Void on a phone, by finger: a real Chrome that takes itself for one (360 x 780, touch), and a made-up day (day.mjs).
 * `bun web/app/checks/phone.mjs`, after `bun run build` here. SHOTS=<folder> keeps pictures. An emulated phone is no phone.
 */
import { CHROME } from "./chrome.mjs";
import { openDay } from "./day.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
const W = 360, H = 780, TYPING = 440; // how much of it is left over the keyboard
let failed = 0, kept = 0;
const { chrome, open, until, sent, say, agent, things, shell, close } = await openDay({ width: W, height: H, terminal: true });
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
  await check("the chat waits small, with how the last words begin", (await chat()).small && /^The photos are/.test(await js(`document.querySelector(".cs-line").innerText`)), await chat());
  await check("nothing is wider than the screen, and nothing zooms", await js(`document.documentElement.scrollWidth <= innerWidth && visualViewport.scale === 1`));
  await check("what can be pressed is large enough for a finger", !(await js(TOO_SMALL)).length, await js(TOO_SMALL));
  const column = await js(`[...document.querySelectorAll(".va")].map((e) => { const r = e.getBoundingClientRect(); return { id: e.getAttribute("aria-label"), x: Math.round(r.x), w: r.width, y: r.y, b: r.bottom }; }).sort((a, b) => a.y - b.y)`);
  await check("all cards stand in one column, apart, the queue first", column.length === 8 && column.every((c, i) => c.x === column[0].x && c.w <= W && (!i || c.y >= column[i - 1].b)) && column.at(-1).id === "Shopping" && column[0].id === "The photos of the summer", column);

  const heads = await js(`[...document.querySelectorAll(".vq")].map((e) => { const r = e.getBoundingClientRect(), under = [...document.querySelectorAll(".va")].map((c) => [c.getBoundingClientRect().y, c.getAttribute("aria-label")]).filter(([y]) => y >= r.bottom).sort((a, b) => a[0] - b[0])[0]; return [e.dataset.project, r.width, r.x, under[0] - r.bottom < 30 && under[1]]; })`);
  await check("each project is a heading over its cards, the one that waits for the person first", JSON.stringify(heads) === JSON.stringify([["Family", 336, 12, "The photos of the summer"], ["Travel", 336, 12, "The train to the coast"], ["House", 336, 12, "The bills of December"]]), heads);

  // ---- A thumb goes through it ----
  await swipe([180, 600], [190, 420], true);
  await still();
  const held = await cam();
  await check("one finger moves the canvas, also from a card, and keeps to its way", Math.abs(held.y - at.y + 180) < 40 && held.x === at.x, [at, held]);
  await check("the proof, the report and both answers can be reached", (await reach(`${PHOTOS} .vt-yes`)).ok && (await reach(`${PHOTOS} .vt-happy button`, "Not yet")).ok, [await reach(`${PHOTOS} .vt-yes`), await reach(`${PHOTOS} .vt-happy button`, "Not yet")]);
  const yes = await box(`${PHOTOS} .vt-yes`), paper = () => js(`getComputedStyle(document.querySelector('${PHOTOS} .vt-yes')).backgroundColor`), dark = await paper();
  await chrome.mouse("mouseMoved", yes.x + yes.w / 2, yes.y + yes.h / 2); await Bun.sleep(200);
  await check("Yes can still be read when a finger was on it", (await js(`document.querySelector('${PHOTOS} .vt-yes').matches(":hover")`)) && (await paper()) === dark, [dark, await paper()]);
  await shot("answers");
  await swipe([180, 600], [180, 420]);
  const let_go = await cam();
  await still();
  const glid = await cam();
  await check("let go it glides on, and stops", glid.y < let_go.y - 30, [let_go.y, glid.y]);
  await check("a card that a finger goes over stays in the queue, and is not opened", (await js(`document.querySelectorAll(".va[data-form]").length`)) === 7 && !(await js(`document.querySelector('.va[data-form="opened"]')`)) && (await chat()).small);
  await shot("queue");
  for (let i = 0; i < 6; i++) await swipe([180, 640], [180, 200]);
  await still();
  await check("thrown far it stops where there is still something to see", await js(`[...document.querySelectorAll(".va")].some((e) => { const r = e.getBoundingClientRect(); return r.bottom > ${bar + 60} && r.top < innerHeight - 60; })`), await cam());
  await shot("end");
  await check("the way back to the front is one press", (await reach(".pf-front")).ok, await reach(".pf-front"));
  await press(".pf-front");
  await check("and leads there", Math.abs((await box(PHOTOS)).y - front.y) < 2 && !(await box(".pf-front")), await box(PHOTOS));
  await swipe([180, 200], [180, 700]);
  await still();
  await check("a pull from the top loads nothing again", (await js("window.sameLoad ?? null")) === true && (await js(`getComputedStyle(document.documentElement).overscrollBehaviorY`)) === "none");
  await press(".pf-front");

  const before = await cam();
  await touch("touchStart", [130, 350], [230, 350]);
  for (let i = 1; i <= 8; i++) { await touch("touchMove", [130 + i * 5, 350], [230 - i * 5, 350]); await Bun.sleep(12); }
  await touch("touchEnd");
  await still();
  const pinched = await cam();
  await check("two fingers pinch the canvas, and only the canvas", pinched.z < before.z * 0.4 && (await js("visualViewport.scale")) === 1, [before.z, pinched.z]);
  await shot("pinched");
  await press(".pf-front");
  await touch("touchStart", [180, 480]); await Bun.sleep(700); await touch("touchEnd");
  await check("a finger that rests selects no words", (await js("getSelection().toString()")) === "", await js("getSelection().toString()"));

  // ---- A press opens one ----
  await still();
  await swipe([180, 600], [180, 300], true);
  await still();
  const far = (await box(TRAIN)).y - 300; // to where a thumb sees it
  if (far > 0) { await swipe([180, 640], [180, 640 - Math.min(far, 500)], true); await still(); }
  await press(TRAIN);
  await Bun.sleep(700); await still();
  const opened = await box(TRAIN);
  await check("a press opens a card behind, and shows it from its top, with the chat still small", (await chat()).small && (await js(`document.querySelector('${TRAIN}').dataset.form`)) === "opened" && opened.y >= bar && opened.y < bar + 40, opened);
  await check("its buttons, too, are large enough", !(await js(TOO_SMALL)).length, await js(TOO_SMALL));
  await shot("opened");

  // ---- The chat ----
  await press(`${TRAIN} .vt-card h2`);
  let now = await chat();
  await check("a press on it opens the chat with its agent, in a tab with an x", !now.small && now.to === "agent" && now.tabs.join() === "Claude,Book the train" && (await reach(".un-close")).ok, [now, await reach(".un-close")]);
  await shot("tab");
  await press(".un-close");
  now = await chat();
  await check("the x closes it", now.to === "claude" && !now.tabs.length, now);
  await check("the newest words are there to read, large enough", now.seen > 200 && now.left < 3 && now.words >= 16, now);
  await shot("chat");
  await check("the field has letters that no phone zooms in on", now.letters >= 16, now.letters);
  await check("the keyboard makes the page shorter and covers nothing", /interactive-widget=resizes-content/.test(await js(`document.querySelector("meta[name=viewport]").content`)) && (await js(`matchMedia("(pointer: coarse)").matches`)));
  await check("and comes only when asked for", !now.focus, now.focus);
  await press("#cs-input");
  await size(TYPING); await still();
  now = await chat();
  await check("while they write the field stands on the keyboard, under the newest words", now.focus && now.field && now.foot === 0 && now.top >= bar - 1 && now.seen > 80 && now.left < 3, now);
  await chrome.type("At the window, please");
  await shot("writing");
  await press(".cs-send-btn");
  await soon(() => sent.length);
  now = await chat();
  await check("a press sends it, and the keyboard stays", sent.at(-1)?.text === "At the window, please" && now.value === "" && now.focus, [sent, now]);
  say("copilot", "At the window it is. I book it now.\n\n".repeat(24));
  await still();
  await check("the answer is in sight when it comes", (await chat()).left < 3, await chat());
  await run("document.activeElement.blur()"); await size(H); await still();
  const y = (await cam()).y;
  await swipe([180, 500], [180, 650], true); await Bun.sleep(300);
  await check("a finger on the words moves the words, not the canvas", (await chat()).left > 60 && (await cam()).y === y, [await chat(), y]);
  await check("its handle is large enough", (await reach(".cs-fold")).ok, await reach(".cs-fold"));
  await press(".cs-fold");
  await check("a press on it folds the chat", (await chat()).small, await chat());
  await press(".cs-line");
  const grip = await box(".cs-fold");
  await swipe([180, grip.y + 24], [180, grip.y + 160], true); await soon(async () => (await chat()).small); await still();
  await check("and so does pulling it down", (await chat()).small, await chat());
  await press(".cs-line");
  await check("a press on its line opens it, without the keyboard", !(await chat()).small && !(await chat()).focus, await chat());
  await swipe([180, 200], [180, 150], true); await Bun.sleep(300); await still();
  await check("and going on through the cards folds it", (await chat()).small, await chat());

  // ---- A terminal ----
  await run(`VoidField.read(document.querySelector('${TRAIN}').dataset.id)`); await still();
  if ((await js(`document.querySelector('${TRAIN}').dataset.form`)) !== "opened") await press(TRAIN);
  for (let i = 0; i < 40; i++) agent.says(`Seat ${i + 1} is looked at.`);
  await press(`${TRAIN} .vt-term`);
  const rows = () => js(`(() => { const t = [...document.querySelectorAll(".cs-term")].find((e) => e.checkVisibility()), r = t?.getBoundingClientRect(); return t && { h: r.height, w: r.width, text: [...t.querySelectorAll(".xterm-rows > div")].map((l) => l.textContent.trimEnd()).join("\\n").trim(), keys: document.activeElement.matches("textarea:not([readonly])") }; })()`);
  let term = await soon(rows, (t) => /Seat 40/.test(t?.text));
  await check("a terminal can be watched: it is wide, at its newest line, and brings no keyboard", /Seat 40/.test(term?.text) && term.w > W - 20 && term.h > 400 && !term.keys, term);
  await shot("terminal");
  await swipe([180, 450], [180, 700], true);
  term = await soon(rows, (t) => !/Seat 40/.test(t?.text), 1500);
  await check("a finger goes back in it", !/Seat 40/.test(term?.text) && /Seat \d/.test(term?.text), term?.text);
  await check("and its way back to the chat is large enough", (await reach(".cs-term-back")).ok, await reach(".cs-term-back"));
  await press(".cs-term-back"); await press(".un-close"); await press(".cs-fold");

  // Claude's own is a real one: a program with a screen of its own hears the finger as a wheel.
  await press(".cs-line");
  await run(`document.querySelector("#cs-whisper").click()`); await press("#ct-term");
  await soon(() => shell.open);
  shell.print("\x1b[?1049h\x1b[?1000h\x1b[?1006hIts own screen");
  await soon(rows, (t) => /Its own screen/.test(t?.text));
  await swipe([180, 450], [180, 600], true);
  await check("in the terminal of a program the program hears the finger, and no keyboard comes", /\x1b\[<64;/.test(await soon(() => shell.typed)) && !(await rows()).keys, [shell.typed, await rows()]);
  await press(".cs-term-back"); await press(".cs-fold");

  // ---- The answer to a finished card ----
  await soon(() => box(".pf-front")); await press(".pf-front");
  if (!(await reach(`${PHOTOS} .vt-yes`)).ok) { await swipe([180, 560], [180, 440], true); await still(); }
  await press(`${PHOTOS} .vt-shots button`);
  const large = await soon(() => box("dialog.vt-big[open] img"));
  await check("the proof is large when pressed, and its x can be pressed", large?.w > 300 && (await reach("dialog.vt-big .cr-close")).ok, [large, await reach("dialog.vt-big .cr-close")]);
  await press("dialog.vt-big .cr-close");
  await press(`${PHOTOS} .vt-happy button`, "Not yet");
  await size(TYPING); await still();
  const missing = `${PHOTOS} .vt-happy input`;
  await check("not yet: what is missing is written in sight, over the keyboard and the chat", (await reach(missing)).ok && (await reach(`${PHOTOS} .vt-yes`)).ok && (await js(`document.activeElement.matches(".vt-happy input")`)), [await reach(missing), await reach(`${PHOTOS} .vt-yes`)]);
  await shot("not-yet");
  await run("document.activeElement.blur()"); await size(H);
  await chrome.key("Escape", "Escape");
  await run(`document.querySelector('${missing}')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`); await still();
  await press(`${PHOTOS} .vt-yes`);
  await soon(() => things.get("photos").data.verdicts);
  await soon(() => js(`document.querySelector('${TABLE}')?.dataset.form`), (f) => f === "whole", 6000);
  await Bun.sleep(700); await still();
  const next = await box(TABLE);
  await check("yes: it goes, and the next card stands in front, at the top", things.get("photos").data.verdicts?.[0].happy === true && next && Math.abs(next.y - front.y) < 2 && next.x === front.x, [next, front]);
  await shot("next");

  // ---- A large screen has none of this ----
  await check("no rule for a phone reaches a large screen", await js(`(() => { const rules = [...[...document.styleSheets].find((s) => s.href?.endsWith("/small.css")).cssRules]; return rules.filter((r) => !(r instanceof CSSMediaRule)).every((r) => r.cssText === ".pf-front, .cs-fold { display: none; }") && rules.filter((r) => r instanceof CSSMediaRule).every((r) => /max-width: 780px/.test(r.conditionText)); })()`));
  await check("the page had no errors", !chrome.errors.length, chrome.errors.slice(0, 3));
} finally { close(); }
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
