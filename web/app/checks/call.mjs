/**
 * Calling somebody with @ in the Void chat, and words of several lines there and in the line to Claude, on a large screen and on a phone, also with its
 * keyboard open, in a real Chrome:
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
  const phone = size !== "large", said = [], history = [];
  let n = 0, receipt = {};
  const page = await openVoid({ width, height, others: [ben, cleo], answer: async (url, req) => {
    if (url.pathname === "/api/crew") return Response.json({ ok: true, agents });
    if (url.pathname.endsWith("/log")) return Response.json({ ok: true, at: 0, waiting: [], entries: [] });
    if (url.pathname === "/api/matrix/world") return Response.json({ ok: true, actors: [me, ben, cleo], rooms: [], threads: [], messages: history });
    if (url.pathname !== "/api/matrix/say") return null;
    const { text } = await req.json();
    said.push(text);
    const message = { ...word({ id: "ada", name: "Ada" }, text), ...receipt };
    history.push(message);
    return Response.json({ ok: true, message });
  } });
  const word = (from, text) => ({ id: `w${++n}`, room: "void", thread: "room:void", sender_id: from.id, sender_name: from.name, text, ts: Date.now() + n });
  const { chrome: { run, click, shot, send, type, key }, open, until, push, me, sent, close } = page;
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
  const post = () => (phone ? press(`document.querySelector("#void-room form [aria-label=Send]")`) : key("Enter", "Enter", "\r"));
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
    await post();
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
    await post();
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

    // ---- Words of several lines ----
    receipt = {};
    const enter = async (modifiers = 0) => { for (const t of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type: t, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers, ...(t === "keyDown" && !(modifiers & 2) && { text: "\r" }) }); await rest(); };
    const CTRL = 2, SHIFT = 8, newLine = () => enter(phone ? 0 : SHIFT); // a phone's keyboard has only Enter
    const sendIt = (form) => (phone ? press(`document.querySelector('${form} [aria-label=Send]')`) : enter());
    for (const [where, form, sel, out, shown] of [
      ["the Void chat", "#void-room form", "#void-room form :is(input, textarea)", () => said, `[...document.querySelectorAll(".rm-words li .vc")].map((e) => e.innerText.trim())`],
      ["the line to Claude", "#cs-form", "#cs-input", () => sent.map((m) => m.text), `[...document.querySelectorAll(".ow-asked")].map((e) => e.innerText.trim())`],
    ]) {
      const F = `document.querySelector('${sel}')`, value = () => run(`${F}.value`), high = () => run(`Math.round(${F}.getBoundingClientRect().height)`), many = () => out().length;
      const go = async () => {
        await open();
        await until(() => run(`Boolean(window.VoidUnit && document.querySelector(".rm-handle") && document.querySelector("#cs-input"))`), "the page and its fields");
        await rest();
        if (form === "#cs-form") { await show(false); await run("window.VoidUnit.home()"); } else await show(true);
        await run(`${F}.focus()`); await rest();
      };
      await go();
      const before = many(), low = await high();
      same(`${where}: the keyboard says what its Enter does`, await run(`${F}.getAttribute("enterkeyhint")`), "enter");
      await type("Milk");
      await newLine();
      await type("Bread");
      same(`${where}: ${phone ? "a phone's Enter" : "Shift+Enter"} adds a line and sends nothing`, [await value(), many() - before], ["Milk\nBread", 0]);
      same(`${where}: the field grows with it`, (await high()) > low + 15, true);
      for (const composing of [{ isComposing: true }, { keyCode: 229 }]) await run(`${F}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...${JSON.stringify(composing)} }))`);
      await rest();
      same(`${where}: an Enter that chooses letters of an input method sends nothing`, [await value(), many() - before], ["Milk\nBread", 0]);
      for (let i = 0; i < 12; i++) await newLine();
      await type("Eggs");
      const tall = await high();
      same(`${where}: it grows only so far, and then the words move in it`, [tall <= 150, await run(`${F}.scrollHeight > ${F}.clientHeight + 40`)], [true, true]);
      await run(`(() => { const f = ${F}; f.setSelectionRange(0, f.value.length); })()`);
      await type("Milk"); await newLine(); await type("  two litres"); await newLine(); await newLine(); await type("Bread");
      await keep(`lines-${form === "#cs-form" ? "claude" : "room"}`);
      await sendIt(form);
      await until(() => many() > before, "the words of several lines");
      await rest();
      same(`${where}: ${phone ? "the send button" : "Enter"} sends them as they were written`, out().slice(before), ["Milk\n  two litres\n\nBread"]);
      same(`${where}: and the field is one line again`, [await value(), await high()], ["", low]);
      const lines = async () => (await run(shown)).at(-1)?.split("\n").map((l) => l.trim()).filter(Boolean);
      same(`${where}: they are read with their lines`, await lines(), ["Milk", "two litres", "Bread"]);
      if (form === "#cs-form") same(`${where}: and none of them is cut away`, await run(`(() => { const e = [...document.querySelectorAll(".ow-asked")].at(-1); return e.scrollHeight <= e.clientHeight + 1; })()`), true);
      await go();
      same(`${where}: and after a reload, too`, await lines(), ["Milk", "two litres", "Bread"]);
      await type("With a keyboard");
      const had = many();
      await enter(phone ? CTRL : 0);
      await rest();
      same(`${where}: ${phone ? "Ctrl+Enter, from a keyboard that is plugged in," : "Enter"} sends`, [many() - had, await value()], [1, ""]);
    }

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
