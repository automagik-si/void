/**
 * Who is here, at the top of the Void chat, on a large screen and on a phone, in a real Chrome: `bun web/app/checks/here.mjs`,
 * after `bun run build`. Without Chrome on this computer it says so and checks nothing. SHOTS=<folder> keeps pictures.
 */
import { CHROME } from "./chrome.mjs";
import { openVoid } from "./void.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0;
const same = (what, seen, wanted) => { const ok = JSON.stringify(seen) === JSON.stringify(wanted); if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const now = new Date().toISOString();
const agent = (id, title, color, more) => ({ id, title, type: null, model: null, state: "working", started_at: now, ended_at: null, last_at: now, doing: "", tool_calls: 1, steps: [], preview_url: null, estimate: null, report: null, news: "1", color, ...more });
const agents = [
  agent("a1", "Sign-in", "#35AEEF", { now: "I am drawing the form." }), agent("a2", "Old work", "#58B23E", { state: "done", ended_at: now }),
  agent("harbour", "Harbour lead", "#E9C62F", { leads: "Harbour", joined: true, mood: "works", state: "working" }), agent("garden", "Garden lead", "#F27DBB", { leads: "Garden", joined: true, mood: "gone", state: "quiet", last_at: "2020-01-01T10:00:00Z" }),
];
const ben = { id: "ben", name: "Ben Stone", kind: "human", color: "#C58BF2", here: true }, cleo = { id: "cleo", name: "Cleo", kind: "human", color: "#6AD2F8", here: false };
const word = (n, from, text) => ({ id: `w${n}`, room: "void", thread: "room:void", sender_id: from.id, sender_name: from.name, text, ts: Date.now() + n });

for (const [size, width, height] of [["large", 1400, 900], ["phone", 360, 780]]) {
  console.log(`-- ${size}`);
  const page = await openVoid({ width, height, others: [ben, cleo], answer: (url) => (url.pathname === "/api/crew" ? Response.json({ ok: true, agents }) : url.pathname.endsWith("/log") ? Response.json({ ok: true, at: 0, waiting: [], entries: [] }) : null), messages: [{ id: "b", from: "copilot", author: "Claude", text: "All is well." }] });
  const { chrome: { run, click, shot }, open, until, push, me, close } = page;
  me.here = true;
  const rest = () => Bun.sleep(500), keep = (name) => (process.env.SHOTS ? shot(`${process.env.SHOTS}/here-${size}-${name}.png`) : null);
  const press = async (js) => { await run(`(${js}).scrollIntoView({ block: "nearest", inline: "center" })`); await click(...(await run(`(() => { const r = (${js}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`))); await rest(); };
  const handle = () => run(`document.querySelector(".rm-handle").innerText.trim().split(/\\s*\\n\\s*/).filter(Boolean)`);
  const who = () => run(`[...document.querySelectorAll(".rm-who li")].map((li) => li.querySelector("span").innerText + ": " + li.querySelector("small").textContent + (li.dataset.away ? " (away)" : ""))`);
  const row = (name) => `[...document.querySelectorAll(".rm-who button")].find((b) => b.innerText.includes(${JSON.stringify(name)}))`;
  const phone = size === "phone", words = (...all) => (phone ? [] : all); // there is room only for the sign and the number of new ones
  const toRoom = `[...document.querySelectorAll("#copilot-strip [role=tab]")].find((b) => b.innerText.includes("Void chat"))`; // there it is a place of the same chat
  const label = () => run(`document.querySelector(".rm-handle").getAttribute("aria-label")`);
  const isOpen = () => run(`document.querySelector("#void-room").dataset.open !== undefined`);
  const talksTo = () => run(`document.querySelector("#cs-input").placeholder`);
  const inside = (js) => run(`(() => { const r = (${js}).getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && (${js}).contains(at); })()`);
  try {
    await open();
    await until(async () => (await label()).includes("5 here"), "who is here").catch(() => {});
    same("the handle says what it is and how many are here", [await handle(), await label()], [words("Void chat", "5 here"), "Open the Void chat, 5 here"]);
    const spills = () => run(`(() => { const h = document.querySelector(".rm-handle"), r = h.getBoundingClientRect(); return [...h.querySelectorAll("b, small, em")].filter((e) => { const q = e.getBoundingClientRect(); return q.left < r.left || q.right > r.right || q.top < r.top || q.bottom > r.bottom; }).map((e) => e.innerText); })()`);
    same("it is in view and nothing covers it", await inside(`document.querySelector(".rm-handle")`), true);
    push({ type: "message", message: word(1, ben, "Good morning") }); push({ type: "message", message: word(2, ben, "Shall we begin?") });
    await rest();
    same("and how much is new", await handle(), [...words("Void chat", "5 here"), phone ? "2" : "2 new"]);
    same("all of its words are inside it", await spills(), []);
    await keep("closed");
    await press(`document.querySelector(".rm-handle")`);
    same("one press opens it", await isOpen(), true);
    same("it begins with who is here; an overseer that is not in is the last", await who(), ["Ada: you", "Ben Stone: here", "Claude: ready", "Harbour lead: working", "Sign-in: working", "Garden lead: away (away)"]);
    same("each has a face or a ship in a color of their own, also where nothing can be drawn in 3D", await run(`[...document.querySelectorAll(".rm-who li")].map((li) => li.querySelector(".av > b")?.innerText ?? getComputedStyle(li.querySelector(".av > s")).backgroundColor)`), ["A", "BS", "rgb(255, 135, 84)", "rgb(233, 198, 47)", "rgb(53, 174, 239)", "rgb(242, 125, 187)"]);
    same("the words are below, and none is hidden", await inside(`document.querySelector(".rm-words li:last-child")`), true);
    await keep("open");
    push({ type: "presence", actors: [me, { ...ben, here: false }, { ...cleo, here: true }] });
    await rest();
    same("who leaves is gone, and who comes is there", (await who()).slice(0, 3), ["Ada: you", "Cleo: here", "Claude: ready"]);
    push({ type: "presence", actors: [me, ben, cleo] });
    await rest();
    for (const [name, says] of [["Ben Stone", "Talk to Ben Stone…"], ["Sign-in", "Talk to Sign-in…"], ["Claude", "Talk to Claude…"]]) {
      if (!(await isOpen())) await press(phone ? toRoom : `document.querySelector(".rm-handle")`);
      await press(row(name));
      same(`a press on ${name} opens the talk with them`, [await talksTo(), await inside(`document.querySelector("#cs-input")`)], [says, true]);
    }
    await rest();
    if (!(await isOpen())) await press(phone ? toRoom : `document.querySelector(".rm-handle")`);
    await press(phone ? `document.querySelector("#void-room .cs-fold")` : `document.querySelector(".rm-handle")`);
    same("one press closes it, and what was read is not new", [await isOpen(), await handle()], [false, words("Void chat", "5 here")]);
    if (phone) same("on a phone it is large enough for a finger, and covers no button", await run(`(() => { const r = document.querySelector(".rm-handle").getBoundingClientRect(); return [r.height >= 44 && r.width >= 44, [...document.querySelectorAll(".topbar button, #authorship button")].filter((b) => b.checkVisibility({ visibilityProperty: true })).filter((b) => { const q = b.getBoundingClientRect(); return q.right > r.left && q.left < r.right && q.bottom > r.top && q.top < r.bottom; }).map((b) => b.innerText)]; })()`), [true, []]);
    await run(`document.querySelector("#btn-theme").click()`); await press(`document.querySelector(".rm-handle")`);
    await keep("night");
  } finally { await close(); }
}
// ---- Coming: whoever loads the page sees who is here, however slowly its scripts come, and never themselves ----
{
  const view = { x: 100, y: 100, w: 1400 }, told = [];
  let slow = 0;
  const { open, push, me, chrome: { run }, close } = await openVoid({ others: [{ ...ben, x: 100, y: 100, pose: "look", view }], answer: async (url, req) => {
    if (url.pathname === "/matrix/together.js") await Bun.sleep(slow);
    if (url.pathname !== "/api/matrix/walk") return null;
    told.push(await req.json());
    return Response.json({ ok: true });
  } });
  Object.assign(me, { here: true, x: 5, y: 5, pose: "look", view });
  const names = () => run(`[...document.querySelectorAll(".tg-name")].map((n) => n.textContent).join()`), wrong = [];
  try {
    for (let i = 0; i < 20; i++) {
      slow = i % 2 ? 300 : 0;
      await open();
      told.length = 0;
      const came = await names();
      push({ type: "presence", actors: [me, { ...ben, x: 100, y: 100, pose: "look", view }] });
      push({ type: "presence", actors: [me, { ...ben, here: false }] });
      push({ type: "presence", actors: [me, { ...ben, x: 100, y: 100, pose: "look", view }] });
      await Bun.sleep(300);
      const later = await names();
      if (came !== "Ben Stone" || later !== "Ben Stone" || !told.some((t) => t.view)) wrong.push([i, slow, came, later, told.length]);
    }
    same("20 times in a row, who comes sees who is here, says where they are, and never sees themselves", wrong, []);
  } finally { await close(); }
}
console.log(failed ? `here: ${failed} failed` : "here: all good");
process.exit(failed ? 1 : 0);
