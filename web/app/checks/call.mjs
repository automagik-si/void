/**
 * Calling somebody with @ in the Void chat, on a large screen and on a phone, also with its keyboard open, in a real Chrome:
 * `bun web/app/checks/call.mjs`, after `bun run build`. Without Chrome on this computer it says so and checks nothing. SHOTS=<folder> keeps pictures.
 */
import { CHROME } from "./chrome.mjs";
import { openVoid } from "./void.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0;
const same = (what, seen, wanted) => { const ok = JSON.stringify(seen) === JSON.stringify(wanted); if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const now = new Date().toISOString();
const agent = (id, title, color, more) => ({ id, title, type: null, model: null, state: "working", started_at: now, ended_at: null, last_at: now, doing: "", tool_calls: 1, steps: [], preview_url: null, estimate: null, report: null, news: "1", color, ...more });
const agents = [
  agent("a1", "Sign-in", "#35AEEF"), agent("a2", "Old work", "#58B23E", { state: "done", ended_at: now }),
  agent("harbour", "Harbour lead", "#E9C62F", { leads: "Harbour", joined: true, mood: "works" }), agent("garden", "Garden lead", "#F27DBB", { leads: "Garden", joined: true, mood: "gone", state: "quiet", last_at: "2020-01-01T10:00:00Z" }),
];
const ben = { id: "ben", name: "Ben Stone", kind: "human", color: "#C58BF2", here: true }, cleo = { id: "cleo", name: "Cleo", kind: "human", color: "#6AD2F8", here: false };

for (const [size, width, height] of [["large", 1400, 900], ["phone", 360, 635], ["phone with its keyboard", 360, 330]]) {
  console.log(`-- ${size}`);
  const phone = size !== "large", said = [];
  let n = 0, receipt = {};
  const page = await openVoid({ width, height, others: [ben, cleo], answer: async (url, req) => {
    if (url.pathname === "/api/crew") return Response.json({ ok: true, agents });
    if (url.pathname.endsWith("/log")) return Response.json({ ok: true, at: 0, waiting: [], entries: [] });
    if (url.pathname !== "/api/matrix/say") return null;
    const { text } = await req.json();
    said.push(text);
    return Response.json({ ok: true, message: { ...word({ id: "ada", name: "Ada" }, text), ...receipt } });
  } });
  const word = (from, text) => ({ id: `w${++n}`, room: "void", thread: "room:void", sender_id: from.id, sender_name: from.name, text, ts: Date.now() + n });
  const { chrome: { run, click, shot, send, type, key }, open, until, push, me, close } = page;
  me.here = true;
  if (phone) await send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const rest = () => Bun.sleep(400), keep = (name) => (process.env.SHOTS ? shot(`${process.env.SHOTS}/call-${size.replaceAll(" ", "-")}-${name}.png`) : null);
  const spot = (js) => run(`(() => { const r = (${js}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const press = async (js) => {
    const [x, y] = await spot(js);
    if (phone) for (const [t, touchPoints] of [["touchStart", [{ x, y }]], ["touchEnd", []]]) await send("Input.dispatchTouchEvent", { type: t, touchPoints }); else await click(x, y);
    await rest();
  };
  const FIELD = `document.querySelector("#void-room form :is(input, textarea)")`, list = () => run(`[...document.querySelectorAll("#un-picker [role=option] span")].map((s) => s.innerText)`);
  const option = (name) => `[...document.querySelectorAll("#un-picker [role=option]")].find((o) => o.innerText.includes(${JSON.stringify(name)}))`;
  const field = () => run(`[${FIELD}.value, ${FIELD}.selectionStart, document.activeElement === ${FIELD}]`), empty = () => run(`(() => { const f = ${FIELD}; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f), "value").set.call(f, ""); f.dispatchEvent(new Event("input", { bubbles: true })); f.focus(); })()`);
  const show = async (is) => { if ((await run(`document.querySelector("#void-room").dataset.open !== undefined`)) !== is) { await run(`document.querySelector(".rm-handle").click()`); await rest(); } };
  const handle = () => run(`document.querySelector(".rm-handle").getAttribute("aria-label")`);
  try {
    await open();
    await until(async () => (await handle()).includes("5 here"), "who is here");
    await show(true);
    await empty();
    await type("@");
    await rest();
    same("@ opens the list: people, Claude, those who lead and the agents at work, and away ones last", await list(), ["Ben Stone", "Claude", "Harbour lead", "Sign-in", "Garden lead", "Cleo"]);
    same("it is in view, above the field, and covers none of it", await run(`(() => { const l = document.querySelector("#un-picker").getBoundingClientRect(), f = document.querySelector("#void-room form").getBoundingClientRect(), at = document.elementFromPoint(l.x + l.width / 2, l.y + 20); return [l.top >= 0, l.height >= 80, l.bottom <= f.top, f.bottom <= innerHeight, Boolean(at.closest("#un-picker"))]; })()`), [true, true, true, true, true]);
    await keep("list");
    await type("ben");
    await rest();
    same("small letters find a person", await list(), ["Ben Stone"]);
    await key("Enter", "Enter", "\r");
    await rest();
    same("Enter takes the one, sends nothing, and the keyboard stays", [await field(), said, await list()], [["@Ben Stone ", 11, true], [], []]);
    await type("and @");
    await key("ArrowDown"); await key("ArrowDown"); await key("Enter", "Enter", "\r");
    await rest();
    same("the arrows go down it, and one message calls several", await field(), ["@Ben Stone and @Harbour lead ", 29, true]);
    await empty();
    await type("ask  about it");
    await run(`${FIELD}.setSelectionRange(4, 4)`);
    await type("@gard");
    await rest();
    await press(option("Garden lead"));
    same(`a press ${phone ? "of a finger" : "of the mouse"} puts the name where the @ stood, in the middle too`, await field(), ["ask @Garden lead about it", 17, true]);
    await empty();
    await send("Input.imeSetComposition", { text: "@sig", selectionStart: 4, selectionEnd: 4 });
    await rest();
    same("letters that a phone's keyboard still holds narrow it down as well", await list(), ["Sign-in"]);
    await press(option("Sign-in"));
    same("and give way to the name", await field(), ["@Sign-in ", 9, true]);
    await empty();
    await type("me@ben");
    await rest();
    same("an address is no call", await list(), []);
    await empty();
    await type("@");
    await rest();
    await key("Escape");
    await rest();
    same("Escape closes the list and not the chat", [await list(), await run(`document.querySelector("#void-room").dataset.open !== undefined`)], [[], true]);
    await empty();
    if (height > 400) { // over the keyboard the words have the room of the list of who is here
      await type("Hello");
      await run(`[...document.querySelectorAll(".rm-at")].find((b) => b.title.includes("Sign-in")).scrollIntoView({ block: "center" })`);
      await press(`[...document.querySelectorAll(".rm-at")].find((b) => b.title.includes("Sign-in"))`);
      same("the @ beside somebody who is here calls them", await field(), ["Hello @Sign-in ", 15, true]);
    }

    receipt = { away: ["cleo"] };
    await empty();
    await type("@Cleo and @sign-in, see `@Cleo` <b>x</b>");
    await key("Enter", "Enter", "\r");
    await until(() => said.length, "the words");
    await rest();
    same("the words go out as they are written", said, ["@Cleo and @sign-in, see `@Cleo` <b>x</b>"]);
    const last = `document.querySelector(".rm-words li:last-child")`;
    same("called names stand out, each a button in a color of its own; code and HTML stay as they are", await run(`[[...${last}.querySelectorAll(".rm-call")].map((c) => [c.tagName, c.innerText]), new Set([...${last}.querySelectorAll(".rm-call")].map((c) => getComputedStyle(c).color)).size, ${last}.innerText.includes("<b>x</b>")]`), [[["BUTTON", "@Cleo"], ["BUTTON", "@sign-in"]], 2, true]);
    same("who is away reads it when back", await run(`${last}.querySelector("small").innerText`), "Cleo reads it when back");
    await keep("said");
    push({ type: "presence", actors: [me, ben, { ...cleo, here: true }] });
    push({ type: "delivery", id: `w${n}`, thread: "room:void", away: [] });
    push({ type: "presence", actors: [me, ben, cleo] });
    await rest();
    same("once they were back it is not said any more", await run(`Boolean(${last}.querySelector("small"))`), false);
    receipt = { delivery: "waiting" };
    await type("@Garden lead when can we open?");
    await key("Enter", "Enter", "\r");
    await until(() => said.length === 2, "the words");
    await rest();
    same("an overseer that is away, too", await run(`${last}.querySelector("small").innerText`), "Garden lead reads it when back");
    await run(`${last}.querySelector(".rm-call").click()`);
    await rest();
    same("a press on a name opens the talk with them", await run(`document.querySelector("#cs-input").placeholder`), "Talk to Garden lead…");

    await show(false);
    push({ type: "message", message: word(ben, "Good morning") });
    await rest();
    same("what calls nobody is only new", await handle(), "Open the Void chat, 5 here, 1 new");
    push({ type: "message", message: word(ben, "@ada, have a look") }); push({ type: "message", message: word(ben, "It is ready") });
    await rest();
    same("who is called sees it with the chat shut", [await handle(), await run(`document.querySelector(".rm-handle strong").innerText`)], ["Open the Void chat, 5 here, 3 new, Ben Stone called you", phone ? "@" : "called you"]);
    await keep("called");
    await show(true);
    same("and the message stands out for them, no other does", await run(`[...document.querySelectorAll(".rm-words li")].slice(-3).map((li) => getComputedStyle(li.querySelector(".vc")).backgroundColor !== "rgba(0, 0, 0, 0)")`), [false, true, false]);
    await keep("log");
    await show(false);
    same("read, it is over", await handle(), "Open the Void chat, 5 here");

    me.role = "admin";
    await open();
    await until(async () => (await handle()).includes("5 here"), "who is here");
    await show(true);
    await empty();
    await type("@");
    await rest();
    same("somebody else calls only those who hear them", await list(), ["Ben Stone", "Harbour lead", "Garden lead", "Cleo"]);
  } finally { await close(); }
}
console.log(failed ? `call: ${failed} failed` : "call: all good");
process.exit(failed ? 1 : 0);
