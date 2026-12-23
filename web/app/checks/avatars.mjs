/**
 * Who said what in the chats: one face or ship and one name for each run of messages, on a large screen and on a phone, in a real
 * Chrome: `bun web/app/checks/avatars.mjs`, after `bun run build`. Without Chrome on this computer it says so and checks nothing. SHOTS=<folder> keeps pictures.
 */
import { CHROME } from "./chrome.mjs";
import { openVoid } from "./void.mjs";

if (!CHROME) { console.log("skipped: there is no Chrome here"); process.exit(0); }
let failed = 0;
const same = (what, seen, wanted) => { const ok = JSON.stringify(seen) === JSON.stringify(wanted); if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(seen)}`}`); };
const now = new Date().toISOString();
const agent = (id, title, color, more) => ({ id, title, type: null, model: null, state: "working", started_at: now, ended_at: null, last_at: now, doing: "", tool_calls: 1, steps: [], preview_url: null, estimate: null, report: null, news: "1", color, now: "It is at work.", ...more });
const agents = [agent("a1", "Sign-in", "#35AEEF", { now: "I am drawing the form." }), agent("harbour", "Harbour lead", "#E9C62F", { leads: "Harbour", joined: true, mood: "works" })];
const ben = { id: "ben", name: "Ben Stone", kind: "human", color: "#C58BF2", here: true }, harbour = { id: "harbour", name: "harbour", sender_kind: "agent" } /* as Void once wrote it down */, ada = { id: "ada", name: "Ada" };
// Stands in for the 3D, which a check has not: it counts how often a ship is drawn.
const STUDIO = `window.drawings = {}; export function poses(color, turns, side) { drawings[color] = (drawings[color] ?? 0) + 1; const c = document.createElement("canvas"); c.width = side * turns.length; c.height = side * 2; const p = c.getContext("2d"); p.fillStyle = color; p.fillRect(0, 0, c.width, c.height); return c; }`;

for (const [size, width, height] of [["large", 1400, 900], ["phone", 360, 635]]) {
  console.log(`-- ${size}`);
  let n = 0, at = Date.now() - 3_600_000;
  const told = [], word = (from, text, more) => ({ id: `w${++n}`, room: "void", thread: "room:void", sender_id: from.id, sender_name: from.name, sender_kind: from.sender_kind ?? "human", text, ts: (at += 1000), ...more });
  const page = await openVoid({ width, height, others: [ben], answer: async (url, req) => {
    if (url.pathname === "/api/crew") return Response.json({ ok: true, agents });
    if (url.pathname === "/api/crew/a1/log") return Response.json({ ok: true, at: 2, waiting: [], entries: [{ n: 1, at: now, kind: "heard", from: "you", by: { id: "ben", name: "Ben Stone" }, text: "Is it blue?" }, { n: 2, at: now, kind: "say", text: "Yes, it is." }, { n: 3, at: now, kind: "heard", from: "you", by: { id: "ada", name: "Ada" }, text: "Make it green." }] });
    if (url.pathname.endsWith("/log")) return Response.json({ ok: true, at: 0, waiting: [], entries: [] });
    if (url.pathname === "/matrix/portrait.js") return new Response(STUDIO, { headers: { "Content-Type": "text/javascript" } });
    if (url.pathname === "/api/matrix/walk") { const body = await req.json(); if (body.writes) told.push(body); return Response.json({ ok: true }); }
    return null;
  }, messages: [
    { id: "c1", from: "human", author: "Ada", author_id: "ada", text: "Where do we stand?" }, { id: "c2", from: "copilot", author: "Claude", text: "Two things are ready:\n\n- the page\n- the form" }, { id: "c3", from: "copilot", author: "Claude", text: "The third comes today." },
    { id: "c4", from: "human", author: "Ben Stone", author_id: "ben", text: "Which one is first?" }, { id: "c5", from: "human", author: "Ben Stone", author_id: "ben", text: "And when?" },
  ] });
  const { chrome: { run, shot, send, type }, open, until, push, say, me, close } = page;
  me.here = true;
  const rest = () => Bun.sleep(400), keep = (name) => (process.env.SHOTS ? shot(`${process.env.SHOTS}/avatars-${size}-${name}.png`) : null);
  /** For each line: the name over it, whether it has a face or a ship, and on which side it stands. */
  const lines = (which) => run(`[...document.querySelectorAll(${JSON.stringify(which)})].map((l) => { const box = l.closest("ol, .vc-chat").getBoundingClientRect(), own = (l.querySelector(".vc, p:not(.rm-by)") ?? l).getBoundingClientRect(); return [l.querySelector("b.vc-who, b.vc-author, .rm-by b")?.innerText ?? "", l.querySelector(".av > b") ? "face" : l.querySelector(".av > :is(img, s)") ? "ship" : "", Math.abs(own.left - box.left - 38) < 2 ? "left" : Math.abs(box.right - own.right) < 2 ? "right" : "astray"].join(" ").trim(); })`);
  const busy = (which) => run(`[...document.querySelectorAll(${JSON.stringify(`${which} .av-busy`)})].map((b) => [b.lastChild.textContent.trim(), b.querySelector(".av").dataset.works !== undefined])`);
  const moves = () => run(`document.getAnimations().filter((a) => a.effect?.target?.closest?.(".av")).length`);
  const clear = (which) => run(`(() => { const all = [...document.querySelectorAll(${JSON.stringify(which)})]; return all.every((l) => { const a = l.querySelector(":scope > .av")?.getBoundingClientRect(); if (!a) return true; const words = [...l.children].filter((c) => !c.matches(".av")).map((c) => c.getBoundingClientRect()); return a.left >= 0 && words.every((w) => w.left >= a.right - 1 && w.right <= innerWidth); }); })()`);
  const ROOM = ".rm-words > li";
  try {
    await open();
    push({ type: "message", message: word(ben, "Good morning") }); push({ type: "message", message: word(ben, "Shall we begin?") });
    push({ type: "message", message: word(ada, "Yes. @Harbour lead what is new?") }); push({ type: "message", message: word(ada, "Take your time") });
    push({ type: "message", message: word(harbour, "The pier has light:\n\n- the lamps are in\n- the cable follows") }); push({ type: "message", message: word(harbour, "More tomorrow") });
    at += 11 * 60_000;
    push({ type: "message", message: word(harbour, "It is tomorrow") });
    await run(`document.querySelector(".rm-handle").click()`);
    await rest();
    same("each run has one face or ship and one name; one's own stands at the right without; a long pause begins anew", await lines(ROOM), ["Ben Stone face left", "left", "right", "right", "Harbour lead ship left", "left", "Harbour lead ship left"]);
    same("the time stands once for each run", await run(`document.querySelectorAll(".rm-words time").length`), 4);
    same("faces and ships stand beside the words, never on them", await clear(ROOM), true);
    same("nothing moves while nobody works or writes", [await busy("#void-room"), await moves()], [[], 0]);
    await keep("room");
    push({ type: "writes", id: "ben" });
    await rest();
    same("who writes is seen at their own face", [await busy("#void-room"), (await moves()) > 0], [[["Ben Stone is writing", true]], true]);
    await keep("writing");
    push({ type: "message", message: word(ben, "Good") });
    await rest();
    same("until it is sent", await busy("#void-room"), []);
    push({ type: "writes", id: "ben" });
    await Bun.sleep(5200);
    same("or they stop", await busy("#void-room"), []);
    at = Date.now();
    push({ type: "message", message: word(ada, "@Harbour lead and now?") });
    await rest();
    same("an overseer that was called and is at work", await busy("#void-room"), [["Harbour lead is working", true]]);
    push({ type: "message", message: word(harbour, "All is well") });
    await rest();
    same("until it answers", await busy("#void-room"), []);
    await run(`document.querySelector("#void-room form :is(input, textarea)").focus()`);
    for (const c of "Hello there") await type(c);
    await rest();
    same("the others hear that one writes: once in a while, and nothing of what", [told.length, Object.keys(told[0] ?? {}).sort()], [1, ["client_id", "writes"]]);
    for (let i = 0; i < 200; i++) push({ type: "message", message: word(i % 2 ? harbour : ben, `Line ${i}`) });
    await until(() => run(`document.querySelector(".rm-words li:last-child").innerText.includes("Line 199")`), "200 lines");
    await rest();
    same("a log of 200 lines draws no ship twice", await run(`[document.querySelectorAll(".rm-words .av > img").length, Math.max(...Object.values(drawings))]`), [100, 1]);
    same("and stays at its end", await run(`(() => { const l = document.querySelector(".rm-log"); return l.scrollHeight - l.scrollTop - l.clientHeight < 2; })()`), true);
    await run(`document.querySelector(".rm-handle").click()`);

    // Claude's own words stand on the canvas, on a phone in the page of the chat: its ship is there, so no face stands beside them.
    await run(`document.querySelector(".cs-line")?.click()`); await rest();
    await run(`document.querySelector(".ow-tools button[aria-expanded]").click()`); await rest();
    const claude = () => run(`({ faces: document.querySelectorAll(":is(.ow, .ow-page) .av").length, asked: [...document.querySelectorAll(".ow-turn .ow-asked")].map((p) => [p.querySelector(".vc-who")?.innerText ?? "", p.lastChild.textContent]), works: [...document.querySelectorAll(".ow-work span, .cw-label")].filter((e) => e.checkVisibility()).map((e) => e.innerText.slice(0, 7)), last: [...document.querySelectorAll(".ow-body")].at(-1)?.innerText.trim() })`);
    let words = await claude();
    same("Claude's words have no face, and a question by somebody else keeps their name, once for each run", [words.faces, words.asked], [0, [["", "Where do we stand?"], ["Ben Stone", "Which one is first?"], ["", "And when?"]]]);
    same("no name in the letters of a machine, and no line around anything", await run(`[...document.querySelectorAll(".ow-turns *, .rm-words li, .rm-words li *, .rm-who *")].filter((e) => { const s = getComputedStyle(e); return (e.matches("b") && /mono/i.test(s.fontFamily)) || (parseFloat(s.borderTopWidth) && !e.closest("code, table")); }).length`), 0);
    await keep("claude");
    say("human", "And the form?", { author_id: "ada" });
    push({ type: "copilot_activity", activity: { state: "working", label: "Running x", steps: [], started_at: Date.now(), streaming_text: "" } });
    await rest();
    words = await claude();
    same("that Claude works is said in words, and no face moves", [words.works, words.faces, await moves()], [["Working"], 0, 0]);
    await keep("claude-works");
    push({ type: "copilot_activity", activity: { state: "working", label: "x", steps: [], started_at: Date.now(), streaming_text: "The page is first." } });
    await rest();
    words = await claude();
    same("and the words it is writing have none, too", [words.last, words.faces], ["The page is first.", 0]);
    push({ type: "copilot_activity", activity: { state: "idle", steps: [] } });
    await run(`VoidUnit.go({ to: "agent", id: "a1", title: "Sign-in" })`);
    await until(() => run(`document.querySelectorAll(".un-talk li").length === 3`), "its tab");
    await rest();
    same("the same in an agent's tab, where each person has a face of their own", [await lines(".un-talk li"), await busy(".un-talk")], [["Ben Stone face left", "Sign-in ship left", "right"], [["I am drawing the form.", true]]]);
    same("beside the words there, too", [await clear(".un-talk li"), await run(`(() => { const a = document.querySelector(".un-talk .av-busy .av").getBoundingClientRect(), box = document.querySelector(".un-talk").getBoundingClientRect(); return a.left >= box.left; })()`)], [true, true]);
    await keep("agent");
    same("the one at work moves", (await moves()) > 0, true);
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await rest();
    same("who asked for less motion sees none", await moves(), 0);
    await send("Emulation.setEmulatedMedia", { features: [] });
    await run(`document.querySelector("#btn-theme").click()`);
    if (size === "large") await run(`document.querySelector(".rm-handle").click()`);
    await rest();
    await keep("night");
  } finally { await close(); }
}
console.log(failed ? `avatars: ${failed} failed` : "avatars: all good");
process.exit(failed ? 1 : 0);
