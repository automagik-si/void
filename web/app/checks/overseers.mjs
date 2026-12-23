/**
 * Overseers in a real Chrome: a question on a card and the owner's answer, their ships at their project, and their tab: `bun web/app/checks/overseers.mjs`, after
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
import { createThings } from "../../../bridge/things.mjs";
import { CHROME } from "./chrome.mjs";
import { openVoid } from "./void.mjs";
import { createWorld } from "./world.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0, page;
const check = (what, ok, seen) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-overseers-page-")), human = { id: "ada", role: "owner", name: "Ada", kind: "human" };
const tell = (e) => page?.push(e), heard = [], hc = { machines: {}, terminals: { t7: "blocked", t8: "working" } };
const canvas = createCanvas({ stateDir: dir, onEvent: tell, author: () => ({ id: "claude", name: "Claude" }) });
const answers = createCardAnswers({ agents: async () => [], waiting: () => null, send: () => ({ ok: false }), show: (id, a) => things.setAnswer(id, a), overseer: (...a) => overseers.answered(...a) });
const things = createThings({ kernelUrl: "http://world", fetch: createWorld(), onEvent: tell, canvas, onAnswer: answers.act });
const overseers = createOverseers({ terminals: async () => structuredClone(hc), onEvent: () => tell({ type: "crew" }), stateDir: dir, things, here: "http://void", room: { read: () => [] }, tell: (t) => heard.push(t), words: createOwnerWords({ file: path.join(dir, "words.jsonl") }),
  onRead: ({ to, at, text, card }) => card && things.setAnswer(card.id, { to: overseers.get(to).name, at, text, state: "delivered" }) });
await things.define({ kind: "task", actions: ["answer"] });
await overseers.tool({ action: "invite", name: "Harbour night", project: "Harbour", terminal: "t8" }, true);
const { invitation } = await overseers.tool({ action: "invite", name: "Harbour lead", project: "Harbour", terminal: "t7" }, true);
const at = new URL("http://void/api/overseers/join");
const pass = await (await overseers.handleHttp(new Request(at, { method: "POST", body: `code=${/code=(\w+)/.exec(invitation)[1]}` }), at)).json();
const me = overseers.verify(pass.mcpServers.void.headers.Authorization);
const project = async (op, more) => (await (await overseers.handleMcp(new Request("http://void/mcp", { method: "POST", body: JSON.stringify({ id: 1, method: "tools/call", params: { name: "void_project", arguments: { op, ...more } } }) }), me)).json()).result.structuredContent;
const { card } = await project("put", { data: { title: "Boats can be booked", problem: "People stand in line for a boat.", results: [{ text: "You can book a boat from home" }] } });
things.cards.line({ line: [card.id], projects: { [card.id]: "Harbour" } });

const words = async (url, req) => { // what the bridge does with them (void-bridge.mjs)
  if (url.pathname !== "/api/copilot/message") return url.pathname === "/api/crew" ? Response.json({ ok: true, agents: overseers.ships() }) : null;
  const { agent, text } = await req.json();
  return Response.json({ ok: Boolean(overseers.get(agent) && overseers.said(human, overseers.get(agent), { where: "tab", text })) });
};
page = await openVoid({ others: [{ id: "harbour-lead", name: "Harbour lead", kind: "agent" }], answer: async (url, req) => (await overseers.handleHttp(req, url, { human })) || (await words(url, req)) || (await canvas.handleHttp(req, url, { human })) || (await things.handleHttp(req, url, { human })) });
const { chrome, open, until, close } = page, { run, click, type, key } = chrome;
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
  await click(...await middle(`${box} .vt-answer input`)); // from there a press on a card that asks brings the person to it
  let was = "";
  await until(async () => { const at = String(await middle(`${box} .vt-answer input`)), still = at === was; was = at; return still && !(await run(`Boolean(document.querySelector(".far"))`)); }, "the card up close");
  await click(...await middle(`${box} .vt-answer input`));
  await type("Yes, at ten");
  await key("Enter", "Enter", "\r");
  await until(async () => (await text()).includes("It waits until they read it."), "that the answer waits");
  check("the question is gone, and the card says that the answer waits", !(await text()).includes("Your answer to"), await text());
  await shot("waits");
  const { words } = await project("words");
  check("the overseer reads it from the record, with the question it answers", words.length === 1 && words[0].text === "Yes, at ten" && words[0].question.id === question && words[0].question.text === "May I open it to everybody on Friday?", words);
  await until(async () => (await text()).includes("They have read it."), "that it was read");
  check("and the card says so", true);

  // Their ships, at their project, each in its own colour.
  const ships = () => run(`[...document.querySelectorAll('.vq[data-project="Harbour"] .ld-ship')].map((b) => ({ name: b.getAttribute("aria-label"), mood: b.dataset.mood, color: b.style.getPropertyValue("--light"), pixels: b.querySelector("canvas").getContext("2d").getImageData(0, 0, 144, 144).data.some(Boolean) }))`);
  await until(async () => (await ships()).length === 2 && (await ships()).some((s) => s.mood === "works"), "two ships");
  const two = await ships();
  check("each overseer has a ship at its project, in its own colour, that says how its terminal is and when it called last", two[0].color !== two[1].color && two.some((s) => /Harbour lead: Its terminal waits for somebody.* Its last call was at \d/.test(s.name) && s.mood === "rests") && two.some((s) => /Harbour night: It is at work. It has not called yet/.test(s.name)), two);
  check("and none of them is a second time in the berth", !(await run(`document.querySelectorAll(".fl-berth").length`)));
  await shot("ships");
  await run(`document.querySelector('.ld-ship[aria-label^="Harbour lead"]').click()`);
  await until(() => run(`Boolean(document.querySelector(".un-lead"))`), "its tab");
  const chat = () => run(`document.querySelector(".un-lead")?.innerText ?? ""`);
  check("a press on a ship opens its tab, for words to it", (await run(`document.querySelector("#cs-input").placeholder`)) === "Talk to Harbour lead…" && (await chat()).includes("Its last call was at "), await chat());
  await click(...await middle("#cs-input"));
  await type("The blue boats first");
  await key("Enter", "Enter", "\r");
  await until(async () => (await chat()).includes("The blue boats first"), "the words");
  check("they wait, and the tab says so", (await chat()).includes("waits until it is read"), await chat());
  await shot("tab");
  await project("words");
  await until(async () => /The blue boats first\s+delivered/.test(await chat()), "that they were read");
  check("once it read them the tab says that, too", true);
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
  check("the owner sends it away in its tab: its ship leaves and its pass is dead", overseers.verify(pass.mcpServers.void.headers.Authorization) === null);
  check("the page made no mistakes", !chrome.errors.length, chrome.errors);
} catch (err) { failed++; console.log(`FAIL ${err.message}`, await text().catch(() => "")); }
await close();
overseers.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : "overseers page: ok");
process.exit(failed ? 1 : 0);
