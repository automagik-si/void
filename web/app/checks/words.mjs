/**
 * What Claude writes stands on the canvas itself, in a real Chrome: `bun web/app/checks/words.mjs`, after `bun run build`.
 * Without Chrome on this computer it says so and checks nothing. SHOTS=<folder> keeps pictures.
 */
import { CHROME } from "./chrome.mjs";
import { ANSWERS, openOpen } from "./open.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const it = await openOpen({ pace: 25 }), { chrome, open, until, turns, told } = it, { run, click, key, type, send } = chrome;
const shot = (name) => (process.env.SHOTS && name ? chrome.shot(`${process.env.SHOTS}/${name}.png`) : null);
const LOOK = `(() => {
  const el = document.querySelector(".ow:not(.ow-gone)") ?? (document.querySelector(".ow-page") && document.querySelector("#cs-sky-chat")), shown = el?.checkVisibility(), box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
  const me = shown ? box(el) : null, over = me ? [...document.querySelectorAll(".va, .vq-name, .fl-ship, .ld-ship, #copilot-strip, .ck-radar, .dk-ship, .rm-handle")].filter((e) => { const b = box(e); return b.w && b.x < me.x + me.w - 2 && me.x < b.x + b.w - 2 && b.y < me.y + me.h - 2 && me.y < b.y + b.h - 2; }).map((e) => e.dataset.id || e.id || e.className) : [];
  return { me, over, inside: Boolean(me && me.x >= 0 && me.y >= 60 && me.x + me.w <= innerWidth && me.y + me.h <= innerHeight), at: el?.dataset.at, text: shown ? el.querySelector(".ow-turns").innerText : "", more: Boolean(el?.querySelector(".ow-more")), wait: el?.querySelectorAll(".ow-wait").length ?? 0,
    frames: [...(el?.querySelectorAll("iframe") ?? [])].map((f) => f.offsetHeight), bars: el?.querySelectorAll(".oc-up span, .oc-bars i").length ?? 0, say: [...(el?.querySelectorAll(".ow-say") ?? [])].map((b) => b.innerText), trouble: el?.querySelector(".ow-trouble")?.innerText ?? "", img: el?.querySelector(".ow-shot img")?.naturalWidth ?? 0,
    ship: document.querySelector("#void-field")?.contains(document.querySelector(".pf-arrow")) && VoidField.busy(), strip: document.querySelector("#copilot-strip").offsetHeight, cam: VoidField.camera().z, line: document.querySelector(".cs-line")?.checkVisibility() ? document.querySelector(".cs-line").innerText : null };
})()`;
const look = () => run(LOOK);
const middle = (sel) => run(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
/** Asks as a person does: into the line, and Enter. */
async function ask(words, name, during) {
  const n = turns.length;
  await click(...(await middle("#cs-input")));
  await type(words);
  await key("Enter", "Enter", "\r");
  await during?.();
  await until(() => turns.length > n, `the answer to ${words}`, 60_000);
  await Bun.sleep(900);
  await shot(name);
  return look();
}
const stands = (what, now) => check(`${what}: it stands inside what one sees, over nothing`, Boolean(now.me) && now.inside && !now.over.length, now);

try {
  await open();
  await shot("0-first");
  let now = await look();
  check("the panel is gone: the line is at most 60 px high", now.strip <= 60, now.strip);

  now = await ask("Move the shelf to next week, please", "1-word");
  stands("a word", now);
  check("a word is small, and right over the line", now.text.includes("Done.") && now.me.h < 110 && now.at === "nook", now);

  now = await ask("Is there a train before noon?", "2-card");
  stands("beside a card", now);
  const card = await run(`(() => { const r = document.querySelector('.va[data-id="train"]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  const gap = Math.max(card.x - now.me.x - now.me.w, now.me.x - card.x - card.w, now.me.y - card.y - card.h, card.y - now.me.y - now.me.h);
  check("it stands next to the card it is about, and the card is in sight", gap < 60 && card.x >= 0 && card.x + card.w <= 1400, { gap, card, me: now.me });

  now = await ask("The window or by the water?", "3-table");
  stands("a comparison", now);
  now = await ask("How were the tests this week?", "4-chart");
  stands("a chart", now);
  check("the rows are five columns", now.bars === 5 && now.text.includes("Wed"), now);

  now = await ask("Do we have to change trains?", "5-drawing");
  stands("a drawing", now);
  check("the drawing runs, and the button is there", now.frames.length === 1 && now.frames[0] > 40 && now.say.join() === "Book it", now);
  const n = turns.length;
  await click(...(await middle(".ow-say")));
  await until(async () => (await look()).text.includes("Book it"), "the button's words").catch(() => {});
  check("pressed, the person has said its words", it.session.messages.findLast((m) => m.from === "human").text === "Book it");
  await until(() => turns.length > n, "that answer", 20_000);

  // A long one: read while it is written.
  const places = [], cams = [];
  let ship = false, notes = "";
  now = await ask("Tell me everything about the day at the coast", "6-long", async () => {
    await until(async () => { const l = await look(); notes ||= l.text.includes("I look at the trains") ? l.text : ""; return l.text.includes("The best way"); }, "its first words", 20_000);
    await Bun.sleep(450); // its first line names the card: the words glide there once
    for (let i = 0; i < 25; i++) { const l = await look(); places.push([Math.round(l.me.x), Math.round(l.me.y)].join()); cams.push(l.cam); ship ||= l.ship; await Bun.sleep(90); if (i === 12) await shot("6-long-on-the-way"); }
  });
  stands("a long one", now);
  check("what it says on the way can be read", Boolean(notes));
  check("while it is written, the words stay where they are", new Set(places).size === 1, [...new Set(places)]);
  check("the view stays, too", new Set(cams).size === 1, cams);
  check("the ship is there while it writes", ship);
  check("what is longer than the room says that there is more", now.more, now);
  check("notes on the way are one line at the end", await run(`[...document.querySelectorAll(".ow-notes button")].at(-1)?.innerText`) === "On the way");
  await run(`document.querySelector(".ow-scroll").scrollTop = 1e5`);
  await Bun.sleep(300);
  await shot("6-long-end");
  check("at its end are two buttons", (await look()).say.length === 2);
  check("the words can be selected and copied", (await run(`(() => { getSelection().selectAllChildren(document.querySelector(".ow-body")); const t = String(getSelection()); getSelection().removeAllRanges(); return t; })()`)).includes("09:12"));

  now = await ask("Show me the photo of the lake", "7-picture");
  stands("a picture", now);
  check("the picture is there", now.img === 720, now);

  // What draws diagrams and colours code is not in what the page starts with: it comes with the first text that has some.
  const loaded = () => run(`performance.getEntriesByType("resource").filter((e) => /dist\\/kept\\/chunk-/.test(e.name)).length`), before = await loaded();
  await it.write([`The way there.\n\n${"```"}mermaid\nflowchart LR\n  Home --> Lake --> Coast\n${"```"}\n\nAnd its times.\n\n${"```"}js\nconst home = "09:12"; // by train\n${"```"}\n\nThat is all.`], "Draw me the way");
  const drawn = () => run(`(() => { const o = document.querySelector(".ow:not(.ow-gone)"), svg = [...o.querySelectorAll("svg")].find((s) => s.textContent.includes("Coast")), code = [...o.querySelectorAll("pre span, code span")].filter((e) => e.childElementCount === 0 && e.textContent.trim()); return { svg: Math.round(svg?.getBoundingClientRect().width ?? 0), colours: new Set(code.map((e) => getComputedStyle(e).color)).size }; })()`);
  await until(async () => { const d = await drawn(); return d.svg > 60 && d.colours > 1; }, "the diagram and the colours", 20_000).catch(() => {});
  const made = await drawn();
  await shot("7-diagram");
  check("a diagram is drawn and code has its colours, loaded when they were needed", made.svg > 60 && made.colours > 1 && (await loaded()) > before, { made, before, now: await loaded() });

  now = await ask("What if a drawing is wrong?", "8-wrong");
  check("a mistake costs only its block: the words before and after stand, with what was written and why", now.text.includes("The words stand") && now.text.includes("And they go on") && now.trouble.includes("<circle") && /Line 2/.test(now.trouble), now);
  await until(() => told.length, "the line for Claude").catch(() => {});
  check("Claude gets one line that says why", told.length === 1 && /^a drawing in your answer does not work: Line 2/.test(told[0]), told);

  now = await ask("Keep the plan as a card", "9-card");
  check("a card that Claude names stays on the canvas", it.canvas.list().some((c) => c.id === "coast-on-friday" && c.title === "Coast on Friday"));
  check("it holds the words and the chart", await run(`(() => { const c = document.querySelector('.va[data-id="coast-on-friday"]'); return c.innerText.includes("Two seats") && c.querySelectorAll(".oc-up span").length === 3; })()`));

  // Earlier, Keep, away and back.
  await run(`document.querySelector(".ow-tools button[aria-expanded]").click()`);
  await Bun.sleep(300);
  check("Earlier shows what was said before", (await look()).text.includes("Wednesday was the best day"));
  await run(`document.querySelector(".ow-tools button[aria-expanded]").click()`);
  await key("Escape");
  await Bun.sleep(400);
  now = await look();
  check("Escape puts it away, and the line says how it began", !now.me && now.line === "I keep it on the canvas.", now);
  await click(...(await middle(".cs-line")));
  await Bun.sleep(400);
  check("a press on the line brings it back", Boolean((await look()).me));
  await ask("Move the shelf to next week, please");
  const cards = it.canvas.list().length;
  await run(`document.querySelector(".ow-tools button").click()`);
  await until(() => it.canvas.list().length === cards + 1, "the kept card").catch(() => {});
  await Bun.sleep(1200);
  await shot("10-kept");
  check("Keep makes it a card with those words", it.canvas.list().at(-1).title === "Done.", it.canvas.list().at(-1));

  // Out of sight, and the view changed by hand.
  await ask("How were the tests this week?");
  await run(`VoidField.pan(4000, 0)`);
  await Bun.sleep(900);
  now = await look();
  check("moved out of sight, the line offers the way back", now.line?.startsWith("Wednesday"), now);
  await click(...(await middle(".cs-line")));
  await Bun.sleep(900);
  stands("brought back", await look());

  // The terminal: one key there, and back.
  for (const [on, says] of [[true, "one key shows the terminal"], [false, "the same key brings the canvas back"]]) {
    await run(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "\`", code: "Backquote", ctrlKey: true, bubbles: true, cancelable: true }))`);
    await Bun.sleep(500);
    check(says, (await run(`document.body.classList.contains("chat-terminal")`)) === on);
    if (on) await shot("11-terminal");
  }

  // A phone: there the chat is a page of its own, and the words stand open in it.
  await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 635, deviceScaleFactor: 1, mobile: true });
  await Bun.sleep(700);
  now = await ask("Tell me everything about the day at the coast", "12-phone-end");
  const page = () => run(`(() => { const host = document.querySelector("#cs-sky-chat"), box = (s) => { const r = host.querySelector(s)?.getBoundingClientRect(); return r && { x: r.x, w: r.width, h: r.height }; }; return { host: [host.clientWidth, host.clientHeight, host.scrollWidth], words: box(".ow-body"), draw: box("iframe"), left: host.scrollHeight - host.scrollTop - host.clientHeight, layer: Boolean(document.querySelector(".ow-layer")) }; })()`);
  let on = await page();
  check("on a phone words and drawings have the width of the page, and nothing is wider", on.host[0] === 360 && on.host[2] === 360 && on.words.w === 324 && on.draw?.w === 324 && on.draw.h > 120 && !on.layer, on);
  const inside = (await chrome.frames(`[innerWidth, document.querySelector("svg")?.getAttribute("width")].join()`)).filter((v) => v.startsWith("324"));
  check("the drawing knows how wide it is", inside.includes("324,324"), inside);
  await run(`document.querySelector("#cs-sky-chat").scrollTop = 0`); await Bun.sleep(300);
  await shot("12-phone");
  await run(`document.querySelector("#cs-sky-chat").scrollTop = 1e5`); await Bun.sleep(200);
  await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 330, deviceScaleFactor: 1, mobile: true });
  await Bun.sleep(500);
  await shot("13-phone-keyboard");
  on = await page();
  check("with the keyboard its newest words are still in sight", on.host[1] > 120 && on.left < 3, on);
  await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 635, deviceScaleFactor: 1, mobile: true });
  // Each kind of answer there: nothing wider than the page, nothing to press smaller than a thumb, nothing too small to read.
  const FITS = `(() => { const host = document.querySelector("#cs-sky-chat"), page = host.querySelector(".ow-page"), all = [...page.querySelectorAll("*")].filter((e) => e.checkVisibility() && !e.closest(".ow-sr"));
    const named = (e) => (e.className?.baseVal ?? e.className) + "|" + e.innerText?.slice(0, 20);
    return { wide: [host.scrollWidth > host.clientWidth && "page", ...all.filter((e) => e.getBoundingClientRect().right > 361 && !e.closest("[data-streamdown=table-wrapper], .ow-plain")).map(named)].filter(Boolean),
      low: all.filter((e) => e.matches("button") && !e.closest(".ow-shot") && e.getBoundingClientRect().height < 44).map(named), tiny: all.filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12.5).map(named),
      left: host.scrollHeight - host.scrollTop - host.clientHeight }; })()`;
  for (const [asks, name] of [["Is there a train before noon?", "card"], ["The window or by the water?", "table"], ["How were the tests this week?", "chart"], ["Do we have to change trains?", "drawing"], ["Show me the photo of the lake", "picture"], ["What if a drawing is wrong?", "wrong"], ["Keep the plan as a card", "keep"]]) {
    await ask(asks, `14-phone-${name}`);
    const fits = await run(FITS);
    check(`on a phone, ${name}: it fits, can be read and pressed, and its end is in sight`, !fits.wide.length && !fits.low.length && !fits.tiny.length && fits.left < 3, fits);
  }
  await ask("How were the tests this week?");
  const aside = await run(`[...document.querySelectorAll(".ow-page .oc-cols > div")].map((c) => { const m = (e) => { const r = e.getBoundingClientRect(); return r.x + r.width / 2; }; return Math.round(Math.abs(m(c.querySelector("span")) - m(c.querySelector("small")))); })`);
  check("each bar stands right over its name", aside.length === 5 && aside.every((d) => d < 2), aside);
  await ask("Keep the plan as a card");
  // A card from there: the words are over the canvas, so the button leads to it.
  const front = () => run(`(() => { const c = [...document.querySelectorAll(".va")].find((e) => { const r = e.getBoundingClientRect(); return r.width > 300 && r.top > 40 && r.top < 200; }); return { open: !document.querySelector("#copilot-strip").classList.contains("small"), card: c?.dataset.id }; })()`);
  await click(...(await middle(".ow-page .ow-cards button")));
  await Bun.sleep(1500);
  let there = await front();
  await shot("15-phone-its-card");
  check("on a phone the name of a card leads to it", !there.open && there.card === "coast-on-friday", there);
  await ask("Move the shelf to next week, please");
  const had = it.canvas.list().length;
  await click(...(await middle(".ow-page .ow-tools button")));
  await until(() => it.canvas.list().length === had + 1, "the kept card").catch(() => {});
  await Bun.sleep(500);
  const words = await run(`document.querySelector(".ow-page").innerText`);
  check("kept there, the words stay and the button leads to the card", words.includes("Done.") && words.includes("See the card"), words);
  await click(...(await middle(".ow-page .ow-tools button")));
  await Bun.sleep(1500);
  there = await front();
  await shot("16-phone-kept");
  check("it is that card, and it lies over no other", !there.open && there.card === it.canvas.list().at(-1).id, { there, last: it.canvas.list().at(-1) });
  // Turned on its side, and at night.
  await send("Emulation.setDeviceMetricsOverride", { width: 740, height: 340, deviceScaleFactor: 1, mobile: true });
  await run(`document.documentElement.dataset.theme = "night"`);
  await ask("How were the tests this week?", "17-phone-side-night");
  const side = await run(FITS);
  check("on its side it fits, too", !side.wide.filter((w) => w === "page").length && !side.low.length, side);
  check("the page made no mistake", !chrome.errors.length, chrome.errors);
} catch (err) { failed++; console.log(`FAIL ${err.stack}`); await shot("failed"); console.log(JSON.stringify(await look().catch(() => null)), chrome.errors); } finally { it.close(); }
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
