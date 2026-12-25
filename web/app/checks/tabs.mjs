/**
 * A press on a card opens a tab on the chat, in the colour of its agent, in a real Chrome: `bun web/app/checks/tabs.mjs`,
 * after `bun run build`. Without Chrome on this computer it says so and checks nothing. SHOTS=<folder> keeps pictures.
 */
import { CHROME } from "./chrome.mjs";
import { openVoid } from "./void.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const same = (what, seen, wanted) => check(what, JSON.stringify(seen) === JSON.stringify(wanted), seen);

const at = "2030-01-01T10:00:00Z";
const agent = (id, title, color, now) => ({ id, title, type: null, model: null, state: "working", started_at: at, ended_at: null, last_at: at, doing: "", tool_calls: 1, steps: [], preview_url: null, estimate: null, report: null, now, news: "1", color });
const COLORS = ["#35AEEF", "#E9C62F", "#A03BA6", "#58B23E", "#F27DBB", "#4F58DC", "#86E3C0", "#0F9488", "#B7A0F8", "#8F8A1F"]; // bright, dark, warm and cold ones
const agents = [agent("a1", "Sign-in", COLORS[0], "I am drawing the form."), agent("a2", "Colours", COLORS[3], "I am picking the greens."), { ...agent("a0", "Old work", COLORS[5], "It is done."), state: "done", ended_at: at }];
const things = [["sign-in", "The sign-in page", { agent: "a1" }], ["colours", "The colours", { agent: "a2" }], ["idea", "An idea", {}]].map(([id, title, data]) => ({ id, kind: "note", data: { title, ...data }, version: 1 }));
const cards = things.map((t, i) => ({ id: t.id, title: t.data.title, x: -560 + i * 390, y: -330, w: 340, h: 160, version: 1, spec: { root: "r", elements: { r: { type: "Thing", props: { id: t.id }, children: [] } } } }));
const logs = { a0: [], a1: [], a2: [{ kind: "heard", from: "you", text: "Are they calm?" }, { kind: "say", text: "The greens are calm now." }] };
const json = (d) => Response.json({ ok: true, ...d });
const all = [...cards];
let cut = false; // the line to Void
const answer = (url) => {
  if (cut && /^\/api\/(canvas|crew|things)/.test(url.pathname)) return new Response("no", { status: 502 });
  const log = /^\/api\/crew\/(\w+)\/log$/.exec(url.pathname);
  if (log) return json({ at: logs[log[1]].length, waiting: [], entries: url.searchParams.get("after") === "0" ? logs[log[1]].map((e, i) => ({ n: i + 1, at, ...e })) : [] });
  return { "/api/canvas": () => json({ cards }), "/api/things": () => json({ things, kinds: [], live: {} }), "/api/crew": () => json({ agents: agents.filter((a) => !a.gone) }) }[url.pathname]?.();
};
const { chrome, open, until, push, say, sent, close, me } = await openVoid({ answer, others: [{ id: "ben", name: "Ben", kind: "human" }, { id: "scout", name: "Scout", kind: "agent" }, { id: "copilot-claude", name: "Claude", kind: "agent" }], messages: [{ id: "a", from: "human", text: "How is it going?" }, { id: "b", from: "copilot", author: "Claude", text: "All is well." }] });
const { run, click, key, type } = chrome;
const rest = async () => { await Bun.sleep(200); await until(() => run(`!document.querySelector("#copilot-strip").getAnimations().some((a) => a.effect.getTiming().duration === 180)`), "the end of the movement"); await Bun.sleep(120); };
const look = () => run(`(() => { const box = document.querySelector("#copilot-strip"), r = box.getBoundingClientRect(), text = (s) => box.querySelector(s)?.innerText.trim() ?? null;
  return { tabs: [...box.querySelectorAll("[role=tab]")].map((t) => t.title), open: text("[role=tab][aria-selected=true] span"), signs: [...box.querySelectorAll("[role=tab] i")].map((i) => i.dataset.sign ?? ""),
    words: document.querySelector(".ow:not(.ow-gone)")?.innerText ?? "", place: box.querySelector("#cs-input").placeholder, draft: box.querySelector("#cs-input").value, small: box.classList.contains("small"), line: text(".cs-line"), foot: [r.x, r.width, Math.round(innerHeight - r.bottom)], ground: getComputedStyle(box).backgroundColor }; })()`);
const spot = (sel) => run(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
const press = async (sel) => { await click(...(await spot(sel))); await rest(); };
const card = async (id) => { await click(...(await spot(`.va[data-id="${id}"] .va-title`))); await rest(); };
const tab = (i) => `.un-tab:nth-child(${i})`;
const clear = () => run(`(() => { const i = document.querySelector("#cs-input"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${name}.png`) : null);

try {
  await open();
  await until(() => run(`document.querySelectorAll(".va").length === 3`), "the cards");
  const plain = await look();
  same("with only Claude there are no tabs", plain.tabs, []);

  await type("for Claude");
  await run(`window.pulses = []; const was = Element.prototype.animate; Element.prototype.animate = function (k, o) { if (this.matches(".va")) pulses.push([this.dataset.id, k[0].outline, o.duration]); return was.call(this, k, o); }`);
  await card("sign-in");
  let now = await look();
  await shot("tab");
  same("a press on a card opens its agent's tab behind Claude's", [now.tabs, now.open], [["Claude", "Sign-in"], "Sign-in"]);
  check("with that conversation, and the field says whom it is for", now.words.includes("I am drawing the form.") && now.place === "Talk to Sign-in…" && now.draft === "", now);
  same("the line stays where it is", now.foot, plain.foot);
  check("and takes the agent's colour", now.ground !== plain.ground, now.ground);
  same("its card answers once, in that colour", await run("pulses"), [["sign-in", `2px solid ${COLORS[0]}`, 520]]);

  await type("make it blue");
  await card("colours");
  now = await look();
  same("another card, another tab", [now.tabs, now.open, now.draft], [["Claude", "Sign-in", "Colours"], "Colours", ""]);
  check("with what you two said", now.words.includes("Are they calm?") && now.words.includes("The greens are calm now."), now.words);
  await card("sign-in");
  now = await look();
  same("a card that has a tab goes to it, with the words that wait there", [now.tabs.length, now.open, now.draft], [3, "Sign-in", "make it blue"]);

  await key("Escape");
  await rest();
  now = await look();
  check("Escape puts the words away, and the line has the same colour, with that agent's last words", now.small && now.line === "I am drawing the form." && now.ground !== plain.ground, now);
  await card("colours");
  now = await look();
  check("a press on a card opens it there", !now.small && now.open === "Colours", now);

  await card("sign-in");
  await press(`${tab(2)} .un-close`);
  now = await look();
  same("× closes a tab", [now.tabs, now.open], [["Claude", "Colours"], "Colours"]);
  await card("sign-in");
  same("a closed one comes back as it was", (({ open, draft }) => [open, draft])(await look()), ["Sign-in", "make it blue"]);
  const [mx, my] = await spot(tab(3));
  for (const t of ["mousePressed", "mouseReleased"]) await chrome.send("Input.dispatchMouseEvent", { type: t, x: mx, y: my, button: "middle", buttons: t === "mousePressed" ? 4 : 0, clickCount: 1 });
  await rest();
  same("a middle press closes it, too", (await look()).tabs, ["Claude", "Colours"]);
  await card("sign-in");

  await run(`document.querySelector("[role=tab][aria-selected=true]").focus()`);
  await key("ArrowRight"); await rest();
  same("the arrows go round the tabs", [(await look()).open, await run(`document.activeElement.innerText.trim()`)], ["Claude", "Claude"]);
  await key("End"); await key("Delete"); await rest();
  now = await look();
  same("Delete closes one, and Claude's stays", [now.tabs.length, now.tabs[0]], [2, "Claude"]);
  await press(`${tab(1)} [role=tab]`);
  now = await look();
  same("Claude's tab has Claude's words and what was half written", [now.open, now.draft, now.ground === plain.ground, now.words.includes("All is well.")], ["Claude", "for Claude", true, true]);

  await card("sign-in"); await card("colours");
  agents[0].now = "The form is done."; agents[0].news = "2"; push({ type: "crew" });
  say("copilot", "I have looked at all of it.");
  await until(async () => String((await look()).signs) === "new,new,", "the signs").catch(() => {});
  now = await look();
  await shot("signs");
  same("a tab says when there is something new in it, Claude's as well", now.signs, now.tabs[1] === "Sign-in" ? ["new", "new", ""] : ["new", "", "new"]);
  await press(`${tab(now.tabs.indexOf("Sign-in") + 1)} [role=tab]`);
  Object.assign(agents[0], { state: "done", ended_at: at }); push({ type: "crew" });
  await until(async () => (await look()).signs.includes("done"), "the end").catch(() => {});
  check("and when its agent has finished", (await look()).signs.includes("done"), (await look()).signs);

  await card("idea");
  now = await look();
  same("a card without an agent is a tab with Claude about it", [now.open, now.place], ["An idea", "Talk to Claude about An idea…"]);
  await type("make it real");
  await key("Enter", "Enter", "\r");
  await until(() => sent.length, "the words").catch(() => {});
  same("the words go to Claude with the card they are about", sent.at(-1), { text: "make it real", card: "idea" });
  await until(async () => (await look()).words.includes("make it real"), "their words").catch(() => {});
  await rest();
  check("and stand in that tab", (await look()).words.includes("make it real"), await look());

  await open();
  same("the tabs are there after the page loads again", (await look()).open, "An idea");
  const had = (await look()).tabs;
  // ---- What a tab is for is not here any more ----
  const leave = (...ids) => { for (const id of ids) cards.splice(cards.findIndex((c) => c.id === id), 1); push({ type: "canvas", changed: [], removed: ids }); };
  const left = () => run(`document.querySelector(".un-left")?.innerText ?? ""`);
  leave("idea");
  await rest();
  now = await look();
  same("a card that leaves the canvas takes its tab along, and the chat goes on with Claude", [had.includes("An idea"), now.tabs.includes("An idea"), now.open], [true, false, "Claude"]);
  same("and says so", await left(), "“An idea” is not here any more.");
  await clear(); await type("and the lamps");
  same("until they go on", await left(), "");
  leave("sign-in", "colours");
  await rest();
  now = await look();
  same("two at once: the agent that has finished goes with its card, the one at work stays", now.tabs, ["Claude", "Colours"]);
  same("what was half written about it stands with Claude, before what they write now", now.draft, "About “Sign-in”: make it blue and the lamps");
  check("and it is said where it is", /^“Sign-in” is not here any more\. .*here now, for Claude\.$/.test(await left()), await left());
  await shot("left");
  await press(`${tab(2)} [role=tab]`);
  await type("and the blues");
  agents[1].gone = true; push({ type: "crew" });
  await until(async () => (await look()).open === "Claude", "the end of the agent").catch(() => {});
  now = await look();
  same("an agent that is not there any more takes its tab along; what they are writing stays last", [now.tabs, now.draft], [[], "About “Sign-in”: make it blue and the lamps About “Colours”: and the blues"]);
  await clear();
  delete agents[1].gone; cards.push(...all); push({ type: "canvas", changed: all, removed: [] }); push({ type: "crew" });
  await rest();
  same("a card that comes back opens no tab by itself", (await look()).tabs, []);
  await until(async () => { await card("idea"); return (await look()).open === "An idea"; }, "its tab"); // the ship puts it down first
  await type("not yet");
  cut = true; push({ type: "init", client_id: "check", viewer: me, actors: [me], rooms: [], threads: [], messages: [] }); push({ type: "crew" });
  await rest();
  same("a line that is cut closes no tab", [(await look()).open, (await look()).draft], ["An idea", "not yet"]);
  await open();
  same("not even when the page loads without it", [(await look()).open, (await look()).draft], ["An idea", "not yet"]);
  cards.splice(cards.findIndex((c) => c.id === "idea"), 1);
  cut = false; push({ type: "init", client_id: "check", viewer: me, actors: [me], rooms: [], threads: [], messages: [] });
  await until(async () => (await look()).open === null, "the cards").catch(() => {});
  now = await look();
  same("once it is back, the tab of a card that left meanwhile closes, and the words are with Claude", [now.tabs, now.draft], [[], "About “An idea”: not yet"]);
  cards.push(all[2]); await open(); await card("idea"); await clear();
  cards.pop(); await open();
  same("so does one that left while the page was closed", (await look()).tabs, []);
  cards.push(all[2]);
  await open(); await card("sign-in"); await card("colours");

  // ---- @ and # ----
  const list = () => run(`[...document.querySelectorAll("#un-picker [role=option]")].map((o) => o.querySelector("span").innerText + (o.getAttribute("aria-selected") === "true" ? " <" : ""))`);
  await press(`${tab(1)} [role=tab]`);
  await clear();
  await type("make it calm @");
  await rest();
  await shot("at");
  same("@ lists who is at work first, then who has finished, then the others here", await list(), ["Colours <", "Old work", "Sign-in", "Ben", "Scout"]);
  await type("old");
  await rest();
  same("what is typed after it narrows the list", await list(), ["Old work <"]);
  await key("Enter", "Enter", "\r");
  await rest();
  now = await look();
  same("Enter opens that tab, and the other words come along", [now.open, now.draft, sent.length, await list()], ["Old work", "make it calm", 1, []]);
  await press(`${tab(1)} [role=tab]`);
  same("they are no longer with Claude", (await look()).draft, "");
  await type("@");
  await key("ArrowDown"); await key("ArrowUp"); await key("ArrowUp"); await rest();
  same("the arrows go round the list", (await list()).at(-1), "Scout <");
  await key("Escape"); await rest();
  now = await look();
  same("Escape closes only the list", [await list(), now.small, now.draft], [[], false, "@"]);
  await clear();
  await type("@ben"); await rest();
  await press("#un-picker [role=option]");
  now = await look();
  same("a press picks, too, and a person has a tab like an agent", [now.open, now.place], ["Ben", "Talk to Ben…"]);
  await type("mail me at ada@example");
  same("an address is no question for somebody", await list(), []);
  await clear();
  await type("#"); await rest();
  same("# lists the rooms", await list(), ["#void <"]);
  await key("Enter", "Enter", "\r"); await rest();
  same("and opens the panel, with the keyboard in it", [await run(`document.querySelector("#void-room").dataset.open !== undefined`), await run(`document.activeElement.closest("#void-room") !== null`), (await look()).draft], [true, true, ""]);
  await run(`document.querySelector(".rm-handle").click()`);

  // ---- The large panel of an agent ----
  await run(`dispatchEvent(new CustomEvent("void-look", { detail: { agent: "a2" } }))`);
  await until(() => run(`Boolean(document.querySelector("dialog.cr-peek[open]"))`), "the panel");
  await rest(); await shot("panel");
  same("an agent's large panel has no field of its own", await run(`document.querySelectorAll("dialog.cr-peek :is(input, textarea)").length`), 0);
  await run(`[...document.querySelectorAll("dialog.cr-peek button")].find((b) => b.innerText === "Talk to it")?.click()`);
  await rest();
  now = await look();
  same("it leads to the agent's tab, ready to write in", [now.open, now.small, await run(`document.activeElement.id`), await run(`document.querySelector("dialog.cr-peek[open]") === null`)], ["Colours", false, "cs-input", true]);

  // ---- Other ways in ----
  await run(`document.activeElement.blur()`);
  await click(700, (await run(`document.querySelector("#copilot-strip").getBoundingClientRect().top`)) - 12); await rest();
  await key("/", "Slash", "/"); await rest();
  now = await look();
  same("/ goes to the chat from anywhere", [now.small, await run(`document.activeElement.id`), now.draft], [false, "cs-input", ""]);
  push({ type: "ui_cmd", cmd_id: "o1", op: "set_draft", params: { actor_id: "scout", text: "Shall we?", open_dm: true } });
  await rest();
  now = await look();
  same("an agent may write a draft for them, in the one chat, unsent", [now.open, now.draft, sent.length], ["Scout", "Shall we?", 1]);
  await open("?dm=ben");
  await until(async () => (await look()).open === "Ben", "the link").catch(() => {});
  same("a link that names somebody opens their tab, once", [(await look()).open, await run(`location.search`)], ["Ben", ""]);
  same("there is only one place to write in", await run(`[...document.querySelectorAll("textarea, input")].filter((e) => e.type !== "file" && !e.closest("#cs-form, #void-room, dialog, [hidden]")).map((e) => e.id || e.className)`), []);
  me.id = "eve"; me.name = "Eve";
  await open();
  await until(async () => (await look()).tabs.length === 0, "a clean chat").catch(() => {});
  same("somebody else who signs in here finds no tabs and no words of the last one", [(await look()).tabs, await run(`Object.keys(sessionStorage).filter((k) => k.startsWith("void.draft:") && sessionStorage[k])`)], [[], []]);
  me.id = "ada"; me.name = "Ada";
  await open();

  // Every colour, day and night: words 4.5 to 1, the arrow in the send button 3 to 1.
  const thin = [];
  for (const theme of ["day", "night"]) for (const color of COLORS) {
    if ((await run(`document.documentElement.dataset.theme || "night"`)) !== theme) await run(`document.querySelector("#btn-theme").click()`);
    agents[1].color = color; push({ type: "crew" });
    await card("colours");
    await until(() => run(`Boolean(document.querySelector("#copilot-strip .cs-send-btn") && document.querySelector("#copilot-strip [role=tab][aria-selected=false]"))`), "the chat with a tab beside the open one");
    const seen = await run(`(() => { const box = document.querySelector("#copilot-strip"), c = document.createElement("canvas").getContext("2d", { willReadFrequently: true }), page = getComputedStyle(document.documentElement).getPropertyValue("--vc-page");
      const over = (...all) => { c.clearRect(0, 0, 1, 1); for (const x of all) { c.fillStyle = x; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const light = (p) => { const [r, g, b] = p.map((v) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
      const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
      const ground = getComputedStyle(box).backgroundColor, send = getComputedStyle(box.querySelector(".cs-send-btn")), hint = getComputedStyle(box.querySelector("#cs-input"), "::placeholder").color, tab = getComputedStyle(box.querySelector('[role=tab][aria-selected=false]')).color;
      return { hint: ratio(over(page, ground, hint), over(page, ground)), tab: ratio(over(page, ground, tab), over(page, ground)), send: ratio(over(page, ground, send.backgroundColor, send.color), over(page, ground, send.backgroundColor)) }; })()`);
    if (seen.hint < 4.5 || seen.tab < 4.5 || seen.send < 3) thin.push([theme, color, seen]);
    if (color === COLORS[1] || color === COLORS[3]) await shot(`${theme}-${color.slice(1)}`);
  }
  same("every colour can be read on, day and night", thin, []);
  check("the page had no errors", !chrome.errors.length, chrome.errors.slice(0, 3));
} finally { await close(); }
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
