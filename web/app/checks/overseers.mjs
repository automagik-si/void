/**
 * Overseers in a real Chrome: a question on a card and the owner's answer, their ships at their project, their flight to a card and back, and their tab: `bun web/app/checks/overseers.mjs`, after
 * `bun run build`. The rules are the real ones (bridge/overseers.mjs); the project and everybody in it are made up.
 * Without Chrome on this computer it says so and checks nothing. SHOTS=<folder> keeps pictures.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCanvas } from "../../../bridge/canvas.mjs";
import { createCardAnswers } from "../../../bridge/card-answers.mjs";
import { createOverseers } from "../../../bridge/overseers.mjs";
import { createOwnerWords } from "../../../bridge/owner-words.mjs";
import { pretendHc } from "../../../bridge/pretend-hc.mjs";
import { createThings } from "../../../bridge/things.mjs";
import { CHROME } from "./chrome.mjs";
import { openVoid } from "./void.mjs";
import { createWorld } from "./world.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0, page;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-overseers-page-")), human = { id: "ada", role: "owner", name: "Ada", kind: "human" };
const tell = (e) => page?.push(e), heard = [], hc = { machines: {}, terminals: { t7: "blocked", t8: "working" } }, said = [];
let later = 0; // ms that the clock of the rules is ahead
const canvas = createCanvas({ stateDir: dir, onEvent: tell, author: () => ({ id: "claude", name: "Claude" }) });
const answers = createCardAnswers({ agents: async () => [], waiting: () => null, send: () => ({ ok: false }), show: (id, a) => things.setAnswer(id, a), overseer: (...a) => overseers.answered(...a) });
const things = createThings({ kernelUrl: "http://world", fetch: createWorld(), onEvent: tell, canvas, onAnswer: answers.act });
const pretend = pretendHc(dir);
const overseers = createOverseers({ hc: pretend.ask, now: () => Date.now() + later, terminals: async () => structuredClone(hc), onEvent: () => tell({ type: "crew" }), stateDir: dir, things, here: "http://void", room: { read: () => said }, tell: (t) => heard.push(t), words: createOwnerWords({ file: path.join(dir, "words.jsonl") }),
  onRead: ({ to, at, text, card }) => card && things.setAnswer(card.id, { to: overseers.get(to).name, at, text, state: "delivered" }) });
await things.define({ kind: "task", actions: ["answer"] });
pretend.set((s) => { s.next = ["t8", "t7", "t9"]; });
for (const name of ["Harbour night", "Harbour lead"]) await overseers.tool({ action: "start", name, project: "Harbour", purpose: "Boats can be booked from home.", folder: dir, ...(name === "Harbour lead" && { model: "claude-opus-5-6", effort: "high", mode: "auto" }) }, true);
const pass = () => pretend.pass("harbour-lead");
let me = overseers.verify(pass());
const project = async (op, more) => (await (await overseers.handleMcp(new Request("http://void/mcp", { method: "POST", headers: { authorization: pass() }, body: JSON.stringify({ id: 1, method: "tools/call", params: { name: "void_project", arguments: { op, ...more } } }) }), me)).json()).result.structuredContent;
const { card } = await project("put", { data: { title: "Boats can be booked", problem: "People stand in line for a boat.", results: [{ text: "You can book a boat from home" }] } });
things.cards.line({ line: [card.id], projects: { [card.id]: "Harbour" } });

const words = async (url, req) => { // what the bridge does with them (void-bridge.mjs)
  if (url.pathname !== "/api/copilot/message") return url.pathname === "/api/crew" ? Response.json({ ok: true, agents: overseers.ships() }) : null;
  const { agent, text } = await req.json();
  return Response.json({ ok: Boolean(overseers.get(agent) && overseers.said(human, overseers.get(agent), { where: "tab", text })) });
};
let pressed = null; // what the page sent with its last answer
page = await openVoid({ others: [{ id: "harbour-lead", name: "Harbour lead", kind: "agent" }], answer: async (url, req) => (url.pathname === "/api/things/act" && (pressed = await req.clone().json()), null) || (await overseers.handleHttp(req, url, { human })) || (await words(url, req)) || (await canvas.handleHttp(req, url, { human })) || (await things.handleHttp(req, url, { human })) });
const { chrome, open, until, close } = page, { run, click, type, key, send } = chrome;
const box = `.va[data-id="${card.id}"]`, text = () => run(`document.querySelector(${JSON.stringify(box)})?.innerText ?? ""`);
const shot = (name) => (process.env.SHOTS ? chrome.shot(`${process.env.SHOTS}/${name}.png`) : null);
try {
  await open();
  await until(async () => (await text()).includes("Boats can be booked"), "its card");
  check("its card stands on the canvas, with nothing to answer", !(await run(`Boolean(document.querySelector(".vt-answer"))`)));
  const { question } = await project("ask", { id: card.id, text: "May I open it to everybody on Friday?" });
  check("a question that the copilot has not brought is not on the card", !(await text()).includes("Friday"));
  await overseers.tool({ action: "bring", question }, true);
  await until(async () => (await text()).includes("Your answer to"), "a line to answer in"); // the ship has written it
  const now = await text();
  check("the card has the question in its exact words, and says who asks", now.includes("May I open it to everybody on Friday?") && now.includes("Your answer to Harbour lead"), now);
  await shot("question");
  const middle = (what) => run(`(() => { const r = document.querySelector(${JSON.stringify(what)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  check("the page opens far away", await run(`Boolean(document.querySelector(".far"))`));
  await click(...await middle(`${box} .vt-answer textarea`)); // from there a press on a card that asks brings the person to it
  let was = "";
  await until(async () => { const at = String(await middle(`${box} .vt-answer textarea`)), still = at === was; was = at; return still && !(await run(`Boolean(document.querySelector(".far"))`)); }, "the card up close");
  await click(...await middle(`${box} .vt-answer textarea`));
  await type("Yes, at ten");
  for (const t of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type: t, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8, ...(t === "keyDown" && { text: "\r" }) });
  await type("and not before");
  check("Shift+Enter adds a line to an answer, and sends nothing", !pressed && (await run(`document.querySelector(${JSON.stringify(`${box} .vt-answer textarea`)}).value`)) === "Yes, at ten\nand not before", pressed);
  await key("Enter", "Enter", "\r");
  await until(async () => (await text()).includes("It waits until they read it."), "that the answer waits");
  check("the page says which question it answers, not only its words", pressed?.args?.asked === question, pressed);
  check("the question is gone, and the card says that the answer waits", !(await text()).includes("Your answer to"), await text());
  await shot("waits");
  const { words } = await project("words");
  check("the overseer reads it from the record, with the question it answers", words.length === 1 && words[0].text === "Yes, at ten\nand not before" && words[0].question.id === question && words[0].question.text === "May I open it to everybody on Friday?", words);
  await until(async () => (await text()).includes("They have read it."), "that it was read");
  check("and the card says so", true);

  // Their ships, at their project, each in its own colour.
  const ships = () => run(`[...document.querySelectorAll('.vq[data-project="Harbour"] .ld-ship')].map((b) => ({ name: b.getAttribute("aria-label"), mood: b.dataset.mood, color: b.style.getPropertyValue("--light"), pixels: b.querySelector("canvas").getContext("2d").getImageData(0, 0, 144, 144).data.some(Boolean) }))`);
  await until(async () => (await ships()).length === 2 && (await ships()).some((s) => s.mood === "works"), "two ships");
  const two = await ships();
  check("each overseer has a ship at its project, in its own colour, that says how its terminal is and how old its session is", two[0].color !== two[1].color && two.some((s) => /Harbour lead: Its terminal waits for somebody.* This session is \d+ min old/.test(s.name) && s.mood === "rests") && two.some((s) => /Harbour night: It is at work. This session is \d+ min old/.test(s.name)), two);
  check("and none of them is a second time in the berth", !(await run(`[...document.querySelectorAll(".fl-berth")].filter((b) => b.getClientRects().length).length`)));
  await shot("ships");

  // It changed its card just now, so it is there. Then it goes home, and out again with the next change.
  await run(`window.flown = () => { const n = document.querySelector('.fl-ship[aria-label^="Harbour lead"]'), h = document.querySelector('.ld-ship[aria-label^="Harbour lead"]'), c = document.querySelector(${JSON.stringify(box)}).getBoundingClientRect(), r = n.getBoundingClientRect(), p = h.querySelector("canvas").getBoundingClientRect();
    return { out: n.classList.contains("out"), flies: n.classList.contains("flies"), home: getComputedStyle(h.querySelector("canvas")).visibility === "visible", mark: getComputedStyle(h, "::before").display !== "none" && getComputedStyle(h, "::before").content !== "none", overCard: Math.abs(r.x + r.width / 2 - c.x - c.width / 2) < 4 && r.bottom < c.y + 60 && r.bottom > c.y - 120, fromHome: Math.round(Math.hypot(r.x + r.width / 2 - p.x - p.width / 2, r.y + r.height / 2 - p.y - p.height / 2)) }; };
    window.way = []; (function each() { if (!document.querySelector('.ld-ship[aria-label^="Harbour lead"]')) return; way.push(flown()); requestAnimationFrame(each); })(); 0`); // every picture of the page, so that no flight is missed
  const flown = () => run("flown()");
  const news = async () => { await run(`fetch("/api/crew").then(() => 0)`); tell({ type: "crew" }); };
  const flight = async (what, there) => { await until(async () => there(await flown()), what); return run("way.splice(0)"); };
  await flight("it at its card", (f) => f.out && !f.flies);
  const atCard = await flown();
  check("the ship of the one that changed its card stands over that card, and its place at the project is empty", atCard.overCard && !atCard.home, atCard);
  await shot("at-card");
  // For 2.5 s after the page first hears of the ships nobody flies: everybody is put where they are. That counts from then, however late it was, and they are there now.
  const heardOf = await run("performance.now()");
  await until(async () => (await run("performance.now()")) > heardOf + 2500, "the page to be past its opening");
  later += 130_000;
  await news();
  const back = await flight("it at home", (f) => !f.out && !f.flies);
  check("when it rests it flies home, to its picture at the project's name", back.some((f) => f.flies) && back.every((f) => f.home !== f.out) && (await flown()).home, back.slice(-3));
  check("and it arrives there, not beside it", back.filter((f) => f.flies).at(-1)?.fromHome < 60, back.filter((f) => f.flies).slice(-2));
  await Bun.sleep(1500);
  check("at home it does not move", !(await flown()).out && !(await flown()).flies);
  await project("put", { id: card.id, data: { note: "The jetty is next." } });
  const there = await flight("it at its card again", (f) => f.out && !f.flies);
  check("a change to its card brings it there again, by the same flight", there.some((f) => f.flies) && (await flown()).overCard && !(await flown()).home, there.at(-1));
  // Called in the Void chat.
  const calledNow = () => run(`Boolean(document.querySelector('.ld-ship[data-called][aria-label*="It was called in the Void chat"]') && document.querySelector('.fl-rig[data-called] .fl-ship[aria-label^="Harbour lead"]'))`);
  said.push({ id: "m1", at: new Date(Date.now() + later).toISOString(), from: "Claude", from_id: "copilot-claude", text: "@Harbour lead, come here" });
  overseers.heard({ from: "Claude", from_id: "copilot-claude", text: "@Harbour lead, come here" });
  await until(calledNow, "the call");
  await shot("called");
  check("its mark is where it is, and not at the place it left", !(await flown()).mark);
  await overseers.handleMcp(new Request("http://void/mcp", { method: "POST", body: JSON.stringify({ id: 1, method: "tools/call", params: { name: "void_talk", arguments: { action: "read" } } }) }), me);
  await until(async () => !(await calledNow()), "that it has read it");
  check("called in the chat its ship says so, until it has read it", true);
  await run(`document.querySelector('.ld-ship[aria-label^="Harbour lead"]').click()`);
  await until(() => run(`Boolean(document.querySelector(".un-lead"))`), "its tab");
  const chat = () => run(`document.querySelector(".un-lead")?.innerText ?? ""`);
  check("a press on a ship opens its tab, for words to it", (await run(`document.querySelector("#cs-input").placeholder`)) === "Talk to Harbour lead…" && (await chat()).includes("It is there for this: Boats can be booked from home. It works by itself on harmless steps, asks for the rest. Model claude-opus-5-6, effort high."), await chat());
  await click(...await middle("#cs-input"));
  await type("The blue boats first");
  await key("Enter", "Enter", "\r");
  await until(async () => (await chat()).includes("The blue boats first"), "the words");
  check("they wait, and the tab says so", (await chat()).includes("waits until it is read"), await chat());
  await shot("tab");
  await project("words");
  await until(async () => /The blue boats first\s+delivered/.test(await chat()), "that they were read");
  check("once it read them the tab says that, too", true);
  // Its day is over, and something holds it: one sees that. Then its successor, and what the one before left.
  const under = () => run(`document.querySelector('.ld-ship[aria-label^="Harbour lead"] small')?.innerText`);
  check("under its name stands how old its session is", /^\d+ min$/.test(await under()), await under());
  later += 25 * 3_600_000; await overseers.beat();
  await project("handover", { not_yet: "A release is running" });
  await news();
  await until(async () => (await under())?.startsWith("late"), "that it is late");
  check("one that cannot be renewed yet is visibly late, and its tab says why", (await chat()).includes("Its day is over, and it goes on: it says “A release is running”."), await chat());
  await shot("late");
  await project("handover", { text: "The jetty is half built. **Next:** the lamps." });
  await until(() => pretend.state().terminals.t9 && overseers.list().some((o) => /coming aboard/.test(o.renewal ?? "")), "its successor");
  await project("take_over", { text: "I take over the jetty, and begin with the lamps." });
  hc.terminals.t9 = "working"; me = overseers.verify(pass()); later += 11_000;
  await news();
  await until(async () => (await chat()).includes("Session from"), "the session before");
  await run(`document.querySelector(".ld-past summary").click()`);
  const left = await chat();
  check("its tab keeps what the session before handed over, and what its successor said", ["I take over the jetty", "The jetty is half built.", "The blue boats first"].every((t) => left.includes(t)) && !left.includes("**"), left);
  await shot("before");
  delete hc.terminals.t8;
  await Bun.sleep(5200); // Void looks at the terminals again after that long
  await run(`fetch("/api/crew")`);
  await until(async () => (await ships()).some((s) => s.mood === "gone" && /Its terminal is closed/.test(s.name)), "the closed terminal");
  check("a closed terminal shows on its ship", true);
  await shot("gone");
  await run(`document.querySelector(".un-away button").click()`);
  await until(() => run(`document.querySelectorAll(".un-away button").length === 2`), "the question");
  await run(`document.querySelector(".un-away button").click()`);
  await until(async () => (await ships()).length === 1, "one ship less");
  check("the owner sends it away in its tab: its ship leaves and its pass is dead", overseers.verify(pass()) === null);
  check("the page made no mistakes", !chrome.errors.length, chrome.errors);
} catch (err) { failed++; console.log(`FAIL ${err.message}`, await text().catch(() => "")); }
await close();
overseers.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : "overseers page: ok");
process.exit(failed ? 1 : 0);
